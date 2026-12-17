"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ingestionController = void 0;
const fs_1 = __importDefault(require("fs"));
const ResumeParserService_1 = require("../services/ResumeParserService");
const textCleaner_1 = require("../utils/textCleaner");
const skills_1 = require("../../../config/skills");
const AlgorithmResumeParser_1 = require("../services/AlgorithmResumeParser");
const LLMResumeParser_1 = require("../services/LLMResumeParser");
const env_1 = require("../../../config/env");
const EmbeddingService_1 = require("../services/EmbeddingService");
const ResumeIngestionRepository_1 = require("../repositories/ResumeIngestionRepository");
const ResumeIngestionService_1 = require("../services/ResumeIngestionService");
const AppError_1 = require("../../../middleware/AppError");
function sendError(res, error) {
    if (error.statusCode >= 500) {
        console.error(JSON.stringify({
            requestId: res.locals.requestId,
            errorCode: error.errorCode
        }));
    }
    res.status(error.statusCode).json({
        success: false,
        requestId: res.locals.requestId,
        errorCode: error.errorCode,
        message: error.message
    });
}
exports.ingestionController = {
    health(_req, res) {
        res.status(200).json({
            status: "ok",
            module: "resume-ingestion"
        });
    },
    upload(req, res) {
        if (!req.file) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "FILE_REQUIRED",
                message: "Resume PDF is required"
            });
            return;
        }
        res.status(200).json({
            success: true,
            message: "Resume uploaded successfully",
            file: {
                originalName: req.file.originalname,
                mimeType: req.file.mimetype,
                size: req.file.size
            }
        });
    },
    async extract(req, res) {
        if (!req.file) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "FILE_REQUIRED",
                message: "Resume PDF is required"
            });
            return;
        }
        try {
            const parser = new ResumeParserService_1.ResumeParserService();
            const rawText = await parser.extractTextFromPdf(req.file.path);
            if (!rawText) {
                res.status(422).json({
                    success: false,
                    requestId: res.locals.requestId,
                    errorCode: "RESUME_EXTRACTION_FAILED",
                    message: "Resume extraction failed"
                });
                return;
            }
            res.status(200).json({
                success: true,
                rawText,
                characters: rawText.length
            });
        }
        catch {
            res.status(422).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "RESUME_EXTRACTION_FAILED",
                message: "Resume extraction failed"
            });
        }
        finally {
            try {
                await fs_1.default.promises.unlink(req.file.path);
            }
            catch {
                console.error("Failed to remove temporary resume upload");
            }
        }
    },
    clean(req, res) {
        const rawText = typeof req.body?.rawText === "string" ? req.body.rawText : "";
        if (!rawText.trim()) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "RAW_TEXT_REQUIRED",
                message: "rawText is required"
            });
            return;
        }
        res.status(200).json({
            success: true,
            cleanText: (0, textCleaner_1.cleanResumeText)(rawText)
        });
    },
    detectSkills(req, res) {
        const rawText = typeof req.body?.rawText === "string" ? req.body.rawText : "";
        if (!rawText.trim()) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "RAW_TEXT_REQUIRED",
                message: "rawText is required"
            });
            return;
        }
        const normalizedText = rawText.toLowerCase();
        const matchedSkills = skills_1.SKILLS.filter((skill) => normalizedText.includes(skill.toLowerCase()));
        const skills = matchedSkills.filter((skill) => !matchedSkills.some((other) => other !== skill &&
            other.length > skill.length &&
            other.toLowerCase().includes(skill.toLowerCase())));
        res.status(200).json({
            success: true,
            skills
        });
    },
    parse(req, res) {
        const rawText = typeof req.body?.rawText === "string" ? req.body.rawText : "";
        if (!rawText.trim()) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "RAW_TEXT_REQUIRED",
                message: "rawText is required"
            });
            return;
        }
        try {
            const resume = new AlgorithmResumeParser_1.AlgorithmResumeParser().parseResume(rawText);
            res.status(200).json({ success: true, resume });
        }
        catch {
            sendError(res, new AppError_1.AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed"));
        }
    },
    async llmParse(req, res) {
        const rawText = typeof req.body?.rawText === "string" ? req.body.rawText : "";
        if (!rawText.trim()) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "RAW_TEXT_REQUIRED",
                message: "rawText is required"
            });
            return;
        }
        try {
            const resume = env_1.env.useLlmParser
                ? await new LLMResumeParser_1.LLMResumeParser().parseResume(rawText)
                : new AlgorithmResumeParser_1.AlgorithmResumeParser().parseResume(rawText);
            res.status(200).json({ success: true, resume });
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "LLM parser failed";
            const notConfigured = message === "LLM_PARSER_NOT_CONFIGURED";
            sendError(res, notConfigured
                ? new AppError_1.AppError(503, "LLM_PARSER_NOT_CONFIGURED", "Configure GROQ_API_KEY before enabling the LLM parser")
                : new AppError_1.AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed"));
        }
    },
    async embed(req, res) {
        const rawText = typeof req.body?.rawText === "string" ? req.body.rawText : "";
        if (!rawText.trim()) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "RAW_TEXT_REQUIRED",
                message: "rawText is required"
            });
            return;
        }
        try {
            const result = await new EmbeddingService_1.EmbeddingService().generateEmbedding({
                name: typeof req.body?.name === "string" ? req.body.name : null,
                role: typeof req.body?.role === "string" ? req.body.role : null,
                skills: Array.isArray(req.body?.skills)
                    ? req.body.skills.filter((skill) => typeof skill === "string")
                    : [],
                company: typeof req.body?.company === "string" ? req.body.company : null,
                experienceSummary: typeof req.body?.experienceSummary === "string"
                    ? req.body.experienceSummary
                    : null,
                rawText
            });
            res.status(200).json({
                success: true,
                model: result.model,
                dimension: result.dimension,
                embedding: result.embedding
            });
        }
        catch (error) {
            sendError(res, error instanceof AppError_1.AppError
                ? error
                : new AppError_1.AppError(502, "EMBEDDING_FAILED", "openAI embedding failed"));
        }
    },
    async store(req, res) {
        const fileName = typeof req.body?.fileName === "string" ? req.body.fileName.trim() : "";
        const rawText = typeof req.body?.rawText === "string" ? req.body.rawText : "";
        const resume = typeof req.body?.resume === "object" && req.body.resume !== null
            ? req.body.resume
            : null;
        const embedding = req.body?.embedding;
        if (!fileName) {
            res.status(400).json({
                success: false,
                errorCode: "FILE_NAME_REQUIRED",
                message: "fileName is required",
                requestId: res.locals.requestId
            });
            return;
        }
        if (!rawText.trim()) {
            res.status(400).json({
                success: false,
                errorCode: "RAW_TEXT_REQUIRED",
                message: "rawText is required",
                requestId: res.locals.requestId
            });
            return;
        }
        if (!resume) {
            res.status(400).json({
                success: false,
                errorCode: "RESUME_REQUIRED",
                message: "resume metadata is required",
                requestId: res.locals.requestId
            });
            return;
        }
        if (!Array.isArray(embedding) ||
            embedding.length !== env_1.env.embeddingDimension ||
            !embedding.every((value) => typeof value === "number" && Number.isFinite(value))) {
            res.status(422).json({
                success: false,
                errorCode: "INVALID_EMBEDDING",
                message: `embedding must contain ${env_1.env.embeddingDimension} finite numbers`,
                requestId: res.locals.requestId
            });
            return;
        }
        try {
            const result = await new ResumeIngestionRepository_1.ResumeIngestionRepository().insertResume({
                fileName,
                rawText,
                resume,
                embedding
            });
            res.status(200).json({
                success: true,
                message: "Resume stored successfully",
                resumeId: result.resumeId,
                duplicate: result.duplicate
            });
        }
        catch (error) {
            sendError(res, error instanceof AppError_1.AppError
                ? error
                : new AppError_1.AppError(500, "INGESTION_FAILED", "Resume ingestion failed"));
        }
    },
    async injectResume(req, res) {
        if (!req.file) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "FILE_REQUIRED",
                message: "Resume PDF is required"
            });
            return;
        }
        const timings = {};
        res.locals.ingestionTimings = timings;
        try {
            const result = await new ResumeIngestionService_1.ResumeIngestionService().injectResume(req.file, timings);
            if (result.duplicate) {
                sendError(res, new AppError_1.AppError(409, "DUPLICATE_RESUME", "This resume has already been ingested"));
                return;
            }
            res.status(200).json({
                success: true,
                message: "Resume ingestion completed",
                requestId: res.locals.requestId,
                resumeId: result.resumeId,
                data: result.data,
                timings: result.timings
            });
        }
        catch (error) {
            sendError(res, error instanceof AppError_1.AppError
                ? error
                : new AppError_1.AppError(500, "INGESTION_FAILED", "Resume ingestion failed"));
        }
    },
    async injectResumeBatch(req, res) {
        const files = Array.isArray(req.files) ? req.files : [];
        if (files.length === 0) {
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "FILE_REQUIRED",
                message: "At least one PDF file is required"
            });
            return;
        }
        const results = [];
        const ingestionService = new ResumeIngestionService_1.ResumeIngestionService();
        for (const file of files) {
            try {
                const result = await ingestionService.injectResume(file);
                results.push({
                    success: true,
                    fileName: file.originalname,
                    resumeId: result.resumeId,
                    duplicate: result.duplicate,
                    data: result.data
                });
            }
            catch (error) {
                const ingestionError = error instanceof AppError_1.AppError
                    ? error
                    : new AppError_1.AppError(500, "INGESTION_FAILED", "Resume ingestion failed");
                if (ingestionError.statusCode >= 500) {
                    console.error(JSON.stringify({
                        requestId: res.locals.requestId,
                        errorCode: ingestionError.errorCode
                    }));
                }
                results.push({
                    success: false,
                    fileName: file.originalname,
                    errorCode: ingestionError.errorCode,
                    message: ingestionError.message
                });
            }
        }
        const succeeded = results.filter((result) => result.success).length;
        const failed = results.length - succeeded;
        res.status(200).json({
            success: failed === 0,
            message: failed === 0
                ? "Resume batch ingestion completed"
                : "Resume batch ingestion completed with failures",
            requestId: res.locals.requestId,
            counts: {
                submitted: files.length,
                succeeded,
                failed
            },
            results
        });
    }
};
