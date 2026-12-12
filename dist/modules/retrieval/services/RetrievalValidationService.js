"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RetrievalValidationService = void 0;
const database_1 = require("../../../config/database");
const env_1 = require("../../../config/env");
const AppError_1 = require("../../../middleware/AppError");
class RetrievalValidationService {
    async checkReadiness() {
        const database = (0, database_1.getDatabase)();
        if (!database) {
            throw new AppError_1.AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
        }
        if (!env_1.env.openAiEmbedModel.trim() ||
            !Number.isSafeInteger(env_1.env.embeddingDimension) ||
            env_1.env.embeddingDimension <= 0) {
            throw new AppError_1.AppError(503, "INVALID_EMBEDDING_CONFIG", "Embedding configuration is invalid");
        }
        const collection = database.collection(env_1.env.mongodbCollectionName);
        const [resumeCount, resumesWithEmbedding] = await Promise.all([
            collection.countDocuments({}),
            collection.countDocuments({
                embedding: { $type: "array" },
                "embedding.0": { $exists: true }
            })
        ]);
        if (resumesWithEmbedding === 0) {
            return { ready: false, reason: "No ingested resume embeddings are available" };
        }
        const compatibleResume = await collection.findOne({
            embeddingModel: env_1.env.openAiEmbedModel,
            embeddingDimension: env_1.env.embeddingDimension,
            $expr: {
                $cond: [
                    { $isArray: "$embedding" },
                    {
                        $and: [
                            { $eq: [{ $size: "$embedding" }, env_1.env.embeddingDimension] },
                            {
                                $allElementsTrue: {
                                    $map: {
                                        input: "$embedding",
                                        as: "value",
                                        in: {
                                            $cond: [
                                                { $isNumber: "$$value" },
                                                {
                                                    $and: [
                                                        { $gte: ["$$value", -Number.MAX_VALUE] },
                                                        { $lte: ["$$value", Number.MAX_VALUE] }
                                                    ]
                                                },
                                                false
                                            ]
                                        }
                                    }
                                }
                            }
                        ]
                    },
                    false
                ]
            }
        }, { projection: { _id: 1 } });
        if (!compatibleResume) {
            return {
                ready: false,
                reason: "No resume embeddings match the configured model and dimension"
            };
        }
        return {
            ready: true,
            collection: env_1.env.mongodbCollectionName,
            resumeCount,
            resumesWithEmbedding,
            embeddingModel: env_1.env.openAiEmbedModel,
            embeddingDimension: env_1.env.embeddingDimension
        };
    }
}
exports.RetrievalValidationService = RetrievalValidationService;
