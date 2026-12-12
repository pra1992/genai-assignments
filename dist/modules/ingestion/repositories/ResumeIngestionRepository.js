"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ResumeIngestionRepository = void 0;
const mongodb_1 = require("mongodb");
const env_1 = require("../../../config/env");
const database_1 = require("../../../config/database");
const AppError_1 = require("../../../middleware/AppError");
const requireResumeName_1 = require("../utils/requireResumeName");
class ResumeIngestionRepository {
    async insertResume(input) {
        const name = (0, requireResumeName_1.requireResumeName)(input.resume.name);
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "INGESTION_FAILED", "Resume ingestion failed");
        }
        const collection = database.collection(env_1.env.mongodbCollectionName);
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
            embeddingModel: env_1.env.openAiEmbedModel,
            embeddingDimension: env_1.env.embeddingDimension,
            createdAt: now,
            updatedAt: now
        };
        const result = await collection.insertOne(document);
        return {
            resumeId: new mongodb_1.ObjectId(result.insertedId).toString(),
            duplicate: false
        };
    }
}
exports.ResumeIngestionRepository = ResumeIngestionRepository;
