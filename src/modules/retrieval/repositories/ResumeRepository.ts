import { ObjectId } from "mongodb";
import { getDatabase } from "../../../config/database";
import { AppError } from "../../../middleware/AppError";
import { RetrievedResume } from "../types/retrieval.types";
import { env } from "../../../config/env";
import { correctQuery } from "../utils/queryCorrection";

interface CandidateFields {
  fileName?: string | null;
  email?: string | null;
  jobTitles?: string[];
  headText?: string | null;
}

interface Bm25Document extends CandidateFields {
  _id: ObjectId;
  name?: string | null;
  role?: string | null;
  skills?: string[];
  score: number;
}

interface VectorDocument extends CandidateFields {
  _id: ObjectId;
  name?: string | null;
  role?: string | null;
  vectorScore: number;
}

const CANDIDATE_PROJECTION = {
  name: 1,
  role: 1,
  fileName: 1,
  email: 1,
  jobTitles: 1,
  headText: { $substrCP: [{ $ifNull: ["$rawText", ""] }, 0, 3000] }
};

export class ResumeRepository {
  async findById(resumeId: string): Promise<RetrievedResume | null> {
    if (!/^[0-9a-fA-F]{24}$/.test(resumeId)) {
      throw new AppError(400, "INVALID_RESUME_ID", "Resume ID must be a valid ObjectId");
    }

    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }

    return database.collection<RetrievedResume>(env.mongodbCollectionName).findOne(
      { _id: new ObjectId(resumeId) },
      { projection: { embedding: 0 } }
    );
  }

  async searchBm25(query: string, topK: number, minYearsExperience?: number): Promise<Bm25Document[]> {
    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }

    const collection = database.collection<RetrievedResume>(env.mongodbCollectionName);
    const index = await collection.listSearchIndexes(env.bm25SearchIndex).next();
    if (!index || !("queryable" in index) || index.queryable !== true ||
        !("type" in index) || index.type !== "search") {
      throw new AppError(503, "BM25_INDEX_NOT_READY", "BM25 search index is not ready");
    }

    const searchTerms = correctQuery(query);
    const compound: Record<string, unknown> = {
      must: [{
        text: {
          query: searchTerms === query ? query : [query, searchTerms],
          path: ["rawText", "skills", "jobTitles", "experienceSummary", "role", "company"],
          fuzzy: { maxEdits: 2, prefixLength: 1 }
        }
      }],
      should: [{
        text: {
          query: searchTerms,
          path: ["skills", "jobTitles", "role"],
          score: { boost: { value: 3 } }
        }
      }]
    };
    // Resumes with unknown experience (null/missing) are kept rather than silently dropped.
    if (minYearsExperience !== undefined) {
      compound.mustNot = [{ range: { path: "totalExperience", lt: minYearsExperience } }];
    }

    return collection.aggregate<Bm25Document>([
      { $search: { index: env.bm25SearchIndex, compound } },
      ...(minYearsExperience === undefined ? [] : [
        { $match: { $or: [{ totalExperience: null }, { totalExperience: { $gte: minYearsExperience } }] } }
      ]),
      { $project: { ...CANDIDATE_PROJECTION, skills: 1, score: { $meta: "searchScore" } } },
      { $sort: { score: -1, _id: 1 } },
      { $limit: topK }
    ]).toArray();
  }

  async findEmbeddings(ids: string[]): Promise<Map<string, number[]>> {
    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }

    const objectIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)).map((id) => new ObjectId(id));
    if (objectIds.length === 0) return new Map();

    const documents = await database.collection<RetrievedResume>(env.mongodbCollectionName)
      .find({ _id: { $in: objectIds } }, { projection: { embedding: 1 } })
      .toArray();
    return new Map(documents
      .filter((document) => Array.isArray(document.embedding))
      .map((document) => [document._id.toString(), document.embedding as number[]]));
  }

  async findResumeTexts(ids: string[]): Promise<Map<string, string>> {
    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }
    const objectIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)).map((id) => new ObjectId(id));
    if (objectIds.length === 0) return new Map();
    const documents = await database.collection<RetrievedResume>(env.mongodbCollectionName)
      .find({ _id: { $in: objectIds } }, { projection: { rawText: 1 } })
      .toArray();
    return new Map(documents
      .filter((document): document is RetrievedResume & { rawText: string } =>
        typeof document.rawText === "string" && document.rawText.trim().length > 0)
      .map((document) => [document._id.toString(), document.rawText]));
  }

  async findProfiles(ids: string[]): Promise<Map<string, RetrievedResume & { headText?: string }>> {
    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }

    const objectIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)).map((id) => new ObjectId(id));
    if (objectIds.length === 0) return new Map();

    const documents = await database.collection<RetrievedResume>(env.mongodbCollectionName)
      .aggregate<RetrievedResume & { headText?: string }>([
        { $match: { _id: { $in: objectIds } } },
        { $project: { ...CANDIDATE_PROJECTION, company: 1, totalExperience: 1, skills: 1, experienceSummary: 1 } }
      ])
      .toArray();
    return new Map(documents.map((document) => [document._id.toString(), document]));
  }

  async searchVector(embedding: number[], topK: number): Promise<VectorDocument[]> {
    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }

    try {
      const collection = database.collection<RetrievedResume>(env.mongodbCollectionName);
      const index = await collection.listSearchIndexes(env.vectorSearchIndex).next();
      if (!index || !("queryable" in index) || index.queryable !== true ||
          !("type" in index) || index.type !== "vectorSearch") {
        throw new AppError(503, "VECTOR_INDEX_NOT_READY", "Vector search index is not ready");
      }

      return await collection.aggregate<VectorDocument>([
        {
          $vectorSearch: {
            index: env.vectorSearchIndex,
            path: "embedding",
            queryVector: embedding,
            numCandidates: Math.min(Math.max(topK * 20, 200), 1000),
            limit: topK,
            filter: {
              $and: [
                { embeddingModel: { $eq: env.openAiEmbedModel } },
                { embeddingDimension: { $eq: env.embeddingDimension } }
              ]
            }
          }
        },
        { $match: { embeddingModel: env.openAiEmbedModel, embeddingDimension: env.embeddingDimension } },
        { $project: { ...CANDIDATE_PROJECTION, vectorScore: { $meta: "vectorSearchScore" } } },
        { $sort: { vectorScore: -1, _id: 1 } }
      ]).toArray();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(502, "VECTOR_SEARCH_FAILED", "Vector search failed");
    }
  }
}
