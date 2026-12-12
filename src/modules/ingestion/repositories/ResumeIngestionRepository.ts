import { ObjectId } from "mongodb";
import { env } from "../../../config/env";
import { getDatabase } from "../../../config/database";
import { AppError } from "../../../middleware/AppError";
import { requireResumeName } from "../utils/requireResumeName";

export interface ResumeDocumentInput {
  fileName: string;
  rawText: string;
  resume: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
    company?: string | null;
    role?: string | null;
    education?: string | null;
    totalExperience?: number | null;
    relevantExperience?: number | null;
    skills?: string[];
    jobTitles?: string[];
    experienceSummary?: string | null;
  };
  embedding: number[];
}

export class ResumeIngestionRepository {
  async insertResume(input: ResumeDocumentInput): Promise<{
    resumeId: string;
    duplicate: boolean;
  }> {
    const name = requireResumeName(input.resume.name);
    const database = getDatabase();
    if (!database) {
      throw new AppError(
        503,
        "INGESTION_FAILED",
        "Resume ingestion failed"
      );
    }

    const collection = database.collection(env.mongodbCollectionName);

    const existing = await collection.findOne({
      fileName: input.fileName,
      rawText: input.rawText
    });

    if (existing?._id) {
      return {
        resumeId: existing._id.toString(),
        duplicate: true
      };
    }

    const now = new Date();
    const document = {
      fileName: input.fileName,
      rawText: input.rawText,
      name,
      email: input.resume.email ?? null,
      phone: input.resume.phone ?? null,
      location: input.resume.location ?? null,
      company: input.resume.company ?? null,
      role: input.resume.role ?? null,
      education: input.resume.education ?? null,
      totalExperience: input.resume.totalExperience ?? null,
      relevantExperience: input.resume.relevantExperience ?? null,
      skills: Array.isArray(input.resume.skills) ? input.resume.skills : [],
      jobTitles: Array.isArray(input.resume.jobTitles)
        ? input.resume.jobTitles
        : [],
      experienceSummary: input.resume.experienceSummary ?? null,
      embedding: input.embedding,
      embeddingModel: env.openAiEmbedModel,
      embeddingDimension: env.embeddingDimension,
      createdAt: now,
      updatedAt: now
    };

    const result = await collection.insertOne(document);
    return {
      resumeId: new ObjectId(result.insertedId).toString(),
      duplicate: false
    };
  }

}
