"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.env = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
exports.env = {
    port: Number(process.env.PORT ?? "3000"),
    nodeEnv: process.env.NODE_ENV ?? "development",
    mongodbUri: process.env.MONGODB_URI ?? "",
    mongodbDbName: process.env.MONGODB_DB_NAME ?? "resume_rag",
    openAiApiKey: process.env.openAI_API_KEY ?? "",
    openAiEmbedModel: process.env.openAI_EMBED_MODEL ?? "text-embedding-3-small",
    embeddingDimension: Number(process.env.EMBEDDING_DIMENSION ?? "1536"),
    useLlmParser: process.env.USE_LLM_PARSER === "true",
    groqApiKey: process.env.GROQ_API_KEY ?? "",
    groqModel: process.env.GROQ_MODEL ?? "meta-llama/llama-4-scout-17b-16e-instruct",
    maxUploadSizeMb: Number(process.env.MAX_UPLOAD_SIZE_MB ?? "5")
};
