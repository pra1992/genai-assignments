"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ResumeRepository = void 0;
const mongodb_1 = require("mongodb");
const database_1 = require("../../../config/database");
const AppError_1 = require("../../../middleware/AppError");
const env_1 = require("../../../config/env");
const queryCorrection_1 = require("../utils/queryCorrection");
const CANDIDATE_PROJECTION = {
    name: 1,
    role: 1,
    fileName: 1,
    email: 1,
    jobTitles: 1,
    headText: { $substrCP: [{ $ifNull: ["$rawText", ""] }, 0, 3000] }
};
class ResumeRepository {
    async findById(resumeId) {
        if (!/^[0-9a-fA-F]{24}$/.test(resumeId)) {
            throw new AppError_1.AppError(400, "INVALID_RESUME_ID", "Resume ID must be a valid ObjectId");
        }
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        return database.collection(env_1.env.mongodbCollectionName).findOne({ _id: new mongodb_1.ObjectId(resumeId) }, { projection: { embedding: 0 } });
    }
    async searchBm25(query, topK, minYearsExperience) {
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        const collection = database.collection(env_1.env.mongodbCollectionName);
        const index = await collection.listSearchIndexes(env_1.env.bm25SearchIndex).next();
        if (!index || !("queryable" in index) || index.queryable !== true ||
            !("type" in index) || index.type !== "search") {
            throw new AppError_1.AppError(503, "BM25_INDEX_NOT_READY", "BM25 search index is not ready");
        }
        const searchTerms = (0, queryCorrection_1.correctQuery)(query);
        const compound = {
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
        return collection.aggregate([
            { $search: { index: env_1.env.bm25SearchIndex, compound } },
            ...(minYearsExperience === undefined ? [] : [
                { $match: { $or: [{ totalExperience: null }, { totalExperience: { $gte: minYearsExperience } }] } }
            ]),
            { $project: { ...CANDIDATE_PROJECTION, skills: 1, score: { $meta: "searchScore" } } },
            { $sort: { score: -1, _id: 1 } },
            { $limit: topK }
        ]).toArray();
    }
    async findEmbeddings(ids) {
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        const objectIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)).map((id) => new mongodb_1.ObjectId(id));
        if (objectIds.length === 0)
            return new Map();
        const documents = await database.collection(env_1.env.mongodbCollectionName)
            .find({ _id: { $in: objectIds } }, { projection: { embedding: 1 } })
            .toArray();
        return new Map(documents
            .filter((document) => Array.isArray(document.embedding))
            .map((document) => [document._id.toString(), document.embedding]));
    }
    async findResumeTexts(ids) {
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        const objectIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)).map((id) => new mongodb_1.ObjectId(id));
        if (objectIds.length === 0)
            return new Map();
        const documents = await database.collection(env_1.env.mongodbCollectionName)
            .find({ _id: { $in: objectIds } }, { projection: { rawText: 1 } })
            .toArray();
        return new Map(documents
            .filter((document) => typeof document.rawText === "string" && document.rawText.trim().length > 0)
            .map((document) => [document._id.toString(), document.rawText]));
    }
    async findProfiles(ids) {
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        const objectIds = ids.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)).map((id) => new mongodb_1.ObjectId(id));
        if (objectIds.length === 0)
            return new Map();
        const documents = await database.collection(env_1.env.mongodbCollectionName)
            .aggregate([
            { $match: { _id: { $in: objectIds } } },
            { $project: { ...CANDIDATE_PROJECTION, company: 1, totalExperience: 1, skills: 1, experienceSummary: 1 } }
        ])
            .toArray();
        return new Map(documents.map((document) => [document._id.toString(), document]));
    }
    async searchVector(embedding, topK) {
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        try {
            const collection = database.collection(env_1.env.mongodbCollectionName);
            const index = await collection.listSearchIndexes(env_1.env.vectorSearchIndex).next();
            if (!index || !("queryable" in index) || index.queryable !== true ||
                !("type" in index) || index.type !== "vectorSearch") {
                throw new AppError_1.AppError(503, "VECTOR_INDEX_NOT_READY", "Vector search index is not ready");
            }
            return await collection.aggregate([
                {
                    $vectorSearch: {
                        index: env_1.env.vectorSearchIndex,
                        path: "embedding",
                        queryVector: embedding,
                        numCandidates: Math.min(Math.max(topK * 20, 200), 1000),
                        limit: topK,
                        filter: {
                            $and: [
                                { embeddingModel: { $eq: env_1.env.openAiEmbedModel } },
                                { embeddingDimension: { $eq: env_1.env.embeddingDimension } }
                            ]
                        }
                    }
                },
                { $match: { embeddingModel: env_1.env.openAiEmbedModel, embeddingDimension: env_1.env.embeddingDimension } },
                { $project: { ...CANDIDATE_PROJECTION, vectorScore: { $meta: "vectorSearchScore" } } },
                { $sort: { vectorScore: -1, _id: 1 } }
            ]).toArray();
        }
        catch (error) {
            if (error instanceof AppError_1.AppError)
                throw error;
            throw new AppError_1.AppError(502, "VECTOR_SEARCH_FAILED", "Vector search failed");
        }
    }
}
exports.ResumeRepository = ResumeRepository;
