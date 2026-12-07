import { env } from "../../../config/env";
import { AppError } from "../../../middleware/AppError";

export interface ResumeEmbeddingInput {
  name?: string | null;
  role?: string | null;
  skills?: string[];
  company?: string | null;
  experienceSummary?: string | null;
  rawText: string;
}

export class EmbeddingService {
  async generateEmbedding(input: ResumeEmbeddingInput): Promise<{
    model: string;
    dimension: number;
    embedding: number[];
  }> {
    if (!env.openAiApiKey) {
      throw new AppError(
        503,
        "OPENAI_API_KEY_NOT_CONFIGURED",
        "openAI API key is not configured"
      );
    }

    const embeddingText = [
      input.name,
      input.role,
      input.skills?.join(", "),
      input.company,
      input.experienceSummary,
      input.rawText
    ]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join("\n");

    if (!embeddingText.trim()) {
      throw new AppError(
        422,
        "EMBEDDING_INPUT_REQUIRED",
        "Resume text is required for embedding"
      );
    }

    let response: Response;
    try {
      response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.openAiApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: env.openAiEmbedModel,
          input: embeddingText
        })
      });
    } catch {
      throw new AppError(
        502,
        "EMBEDDING_FAILED",
        "openAI embedding failed"
      );
    }

    if (!response.ok) {
      throw new AppError(
        502,
        "EMBEDDING_FAILED",
        "openAI embedding failed"
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new AppError(502, "EMBEDDING_FAILED", "openAI embedding failed");
    }
    const data =
      typeof payload === "object" && payload !== null && "data" in payload
        ? payload.data
        : undefined;
    const first = Array.isArray(data) ? data[0] : undefined;
    const embedding: unknown =
      typeof first === "object" && first !== null && "embedding" in first
        ? first.embedding
        : undefined;

    if (
      !Array.isArray(embedding) ||
      embedding.length !== env.embeddingDimension ||
      !embedding.every((value) => typeof value === "number" && Number.isFinite(value))
    ) {
      throw new AppError(
        502,
        "EMBEDDING_FAILED",
        "openAI embedding failed"
      );
    }

    return {
      model: env.openAiEmbedModel,
      dimension: embedding.length,
      embedding
    };
  }

}
