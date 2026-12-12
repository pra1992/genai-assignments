import { getDatabase } from "../../../config/database";
import { env } from "../../../config/env";
import { AppError } from "../../../middleware/AppError";

type ReadinessResult =
  | {
      ready: true;
      collection: string;
      resumeCount: number;
      resumesWithEmbedding: number;
      embeddingModel: string;
      embeddingDimension: number;
    }
  | { ready: false; reason: string };

export class RetrievalValidationService {
  async checkReadiness(): Promise<ReadinessResult> {
    const database = getDatabase();
    if (!database) {
      throw new AppError(503, "DB_CONNECTION_FAILED", "MongoDB is not connected");
    }
    if (
      !env.openAiEmbedModel.trim() ||
      !Number.isSafeInteger(env.embeddingDimension) ||
      env.embeddingDimension <= 0
    ) {
      throw new AppError(503, "INVALID_EMBEDDING_CONFIG", "Embedding configuration is invalid");
    }

    const collection = database.collection(env.mongodbCollectionName);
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

    const compatibleResume = await collection.findOne(
      {
        embeddingModel: env.openAiEmbedModel,
        embeddingDimension: env.embeddingDimension,
        $expr: {
          $cond: [
            { $isArray: "$embedding" },
            {
              $and: [
                { $eq: [{ $size: "$embedding" }, env.embeddingDimension] },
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
      },
      { projection: { _id: 1 } }
    );

    if (!compatibleResume) {
      return {
        ready: false,
        reason: "No resume embeddings match the configured model and dimension"
      };
    }

    return {
      ready: true,
      collection: env.mongodbCollectionName,
      resumeCount,
      resumesWithEmbedding,
      embeddingModel: env.openAiEmbedModel,
      embeddingDimension: env.embeddingDimension
    };
  }
}
