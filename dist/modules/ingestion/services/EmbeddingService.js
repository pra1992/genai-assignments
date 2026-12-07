"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EmbeddingService = void 0;
const env_1 = require("../../../config/env");
const AppError_1 = require("../../../middleware/AppError");
class EmbeddingService {
    async generateEmbedding(input) {
        if (!env_1.env.openAiApiKey) {
            throw new AppError_1.AppError(503, "OPENAI_API_KEY_NOT_CONFIGURED", "openAI API key is not configured");
        }
        const embeddingText = [
            input.name,
            input.role,
            input.skills?.join(", "),
            input.company,
            input.experienceSummary,
            input.rawText
        ]
            .filter((value) => typeof value === "string" && value.trim().length > 0)
            .join("\n");
        if (!embeddingText.trim()) {
            throw new AppError_1.AppError(422, "EMBEDDING_INPUT_REQUIRED", "Resume text is required for embedding");
        }
        let response;
        try {
            response = await fetch("https://api.openai.com/v1/embeddings", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${env_1.env.openAiApiKey}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    model: env_1.env.openAiEmbedModel,
                    input: embeddingText
                })
            });
        }
        catch {
            throw new AppError_1.AppError(502, "EMBEDDING_FAILED", "openAI embedding failed");
        }
        if (!response.ok) {
            throw new AppError_1.AppError(502, "EMBEDDING_FAILED", "openAI embedding failed");
        }
        let payload;
        try {
            payload = await response.json();
        }
        catch {
            throw new AppError_1.AppError(502, "EMBEDDING_FAILED", "openAI embedding failed");
        }
        const data = typeof payload === "object" && payload !== null && "data" in payload
            ? payload.data
            : undefined;
        const first = Array.isArray(data) ? data[0] : undefined;
        const embedding = typeof first === "object" && first !== null && "embedding" in first
            ? first.embedding
            : undefined;
        if (!Array.isArray(embedding) ||
            embedding.length !== env_1.env.embeddingDimension ||
            !embedding.every((value) => typeof value === "number" && Number.isFinite(value))) {
            throw new AppError_1.AppError(502, "EMBEDDING_FAILED", "openAI embedding failed");
        }
        return {
            model: env_1.env.openAiEmbedModel,
            dimension: embedding.length,
            embedding
        };
    }
}
exports.EmbeddingService = EmbeddingService;
