"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ResumeIngestionService = void 0;
const fs_1 = __importDefault(require("fs"));
const env_1 = require("../../../config/env");
const textCleaner_1 = require("../utils/textCleaner");
const ResumeParserService_1 = require("./ResumeParserService");
const AlgorithmResumeParser_1 = require("./AlgorithmResumeParser");
const LLMResumeParser_1 = require("./LLMResumeParser");
const EmbeddingService_1 = require("./EmbeddingService");
const ResumeIngestionRepository_1 = require("../repositories/ResumeIngestionRepository");
const AppError_1 = require("../../../middleware/AppError");
const requireResumeName_1 = require("../utils/requireResumeName");
const resumeNameFromFileName_1 = require("../utils/resumeNameFromFileName");
const resumeName_1 = require("../utils/resumeName");
class ResumeIngestionService {
    async injectResume(file, progress = {}) {
        const startedAt = process.hrtime.bigint();
        let extractMs = 0;
        let cleanMs = 0;
        let parseMs = 0;
        let embeddingMs = 0;
        let mongoInsertMs = 0;
        try {
            let phaseStartedAt = process.hrtime.bigint();
            let rawText;
            try {
                rawText = await new ResumeParserService_1.ResumeParserService().extractTextFromPdf(file.path);
            }
            catch {
                throw new AppError_1.AppError(422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
            }
            extractMs = this.elapsedMs(phaseStartedAt);
            progress.extractMs = extractMs;
            if (!rawText.trim()) {
                throw new AppError_1.AppError(422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
            }
            phaseStartedAt = process.hrtime.bigint();
            const cleanText = (0, textCleaner_1.cleanResumeText)(rawText);
            cleanMs = this.elapsedMs(phaseStartedAt);
            progress.cleanMs = cleanMs;
            if (!cleanText.trim()) {
                throw new AppError_1.AppError(422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
            }
            phaseStartedAt = process.hrtime.bigint();
            let resume;
            try {
                if (env_1.env.useLlmParser) {
                    try {
                        resume = await new LLMResumeParser_1.LLMResumeParser().parseResume(cleanText);
                    }
                    catch {
                        console.warn("LLM resume parsing failed; using algorithm parser");
                        resume = new AlgorithmResumeParser_1.AlgorithmResumeParser().parseResume(cleanText);
                    }
                }
                else {
                    resume = new AlgorithmResumeParser_1.AlgorithmResumeParser().parseResume(cleanText);
                }
            }
            catch {
                throw new AppError_1.AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed");
            }
            parseMs = this.elapsedMs(phaseStartedAt);
            progress.parseMs = parseMs;
            if (!resume || !Array.isArray(resume.skills)) {
                throw new AppError_1.AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed");
            }
            const parsedName = typeof resume.name === "string" && resume.name.trim()
                ? resume.name
                : (0, resumeNameFromFileName_1.resumeNameFromFileName)(file.originalname) ??
                    (0, resumeName_1.resumeNameFromEmail)(resume.email);
            resume.name = (0, requireResumeName_1.requireResumeName)(parsedName);
            phaseStartedAt = process.hrtime.bigint();
            const embeddingResult = await new EmbeddingService_1.EmbeddingService().generateEmbedding({
                name: resume.name,
                role: resume.role,
                skills: resume.skills,
                company: resume.company,
                experienceSummary: resume.experienceSummary,
                rawText: cleanText
            });
            embeddingMs = this.elapsedMs(phaseStartedAt);
            progress.embeddingMs = embeddingMs;
            phaseStartedAt = process.hrtime.bigint();
            let repositoryResult;
            try {
                repositoryResult = await new ResumeIngestionRepository_1.ResumeIngestionRepository().insertResume({
                    fileName: file.originalname,
                    rawText: cleanText,
                    resume,
                    embedding: embeddingResult.embedding
                });
            }
            catch (error) {
                if (error instanceof AppError_1.AppError)
                    throw error;
                throw new AppError_1.AppError(500, "INGESTION_FAILED", "Resume ingestion failed");
            }
            mongoInsertMs = this.elapsedMs(phaseStartedAt);
            progress.mongoInsertMs = mongoInsertMs;
            const timings = {
                extractMs,
                cleanMs,
                parseMs,
                embeddingMs,
                mongoInsertMs,
                totalMs: this.elapsedMs(startedAt)
            };
            Object.assign(progress, timings);
            return {
                resumeId: repositoryResult.resumeId,
                duplicate: repositoryResult.duplicate,
                data: {
                    name: resume.name ?? null,
                    role: resume.role ?? null,
                    company: resume.company ?? null,
                    totalExperience: resume.totalExperience ?? null,
                    skillsCount: resume.skills.length,
                    embeddingModel: embeddingResult.model,
                    embeddingDimension: embeddingResult.dimension
                },
                timings
            };
        }
        finally {
            if (progress.totalMs === undefined) {
                progress.totalMs = this.elapsedMs(startedAt);
            }
            try {
                await fs_1.default.promises.unlink(file.path);
            }
            catch {
                console.error("Failed to remove temporary resume upload");
            }
        }
    }
    elapsedMs(startedAt) {
        return Number(process.hrtime.bigint() - startedAt) / 1000000;
    }
}
exports.ResumeIngestionService = ResumeIngestionService;
