import { Request, Response } from "express";
import fs from "fs";
import { ResumeParserService } from "../services/ResumeParserService";
import { cleanResumeText } from "../utils/textCleaner";
import { SKILLS } from "../../../config/skills";
import { AlgorithmResumeParser } from "../services/AlgorithmResumeParser";
import { LLMResumeParser } from "../services/LLMResumeParser";
import { env } from "../../../config/env";
import { EmbeddingService } from "../services/EmbeddingService";
import { ResumeIngestionRepository } from "../repositories/ResumeIngestionRepository";
import {
  IngestionTimings,
  ResumeIngestionResult,
  ResumeIngestionService
} from "../services/ResumeIngestionService";
import { AppError } from "../../../middleware/AppError";

function sendError(res: Response, error: AppError): void {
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

export const ingestionController = {
  health(_req: Request, res: Response): void {
    res.status(200).json({
      status: "ok",
      module: "resume-ingestion"
    });
  },

  upload(req: Request, res: Response): void {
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

  async extract(req: Request, res: Response): Promise<void> {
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
      const parser = new ResumeParserService();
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
    } catch {
      res.status(422).json({
        success: false,
        requestId: res.locals.requestId,
        errorCode: "RESUME_EXTRACTION_FAILED",
        message: "Resume extraction failed"
      });
    } finally {
      try {
        await fs.promises.unlink(req.file.path);
      } catch {
        console.error("Failed to remove temporary resume upload");
      }
    }
  },

  clean(req: Request, res: Response): void {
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
      cleanText: cleanResumeText(rawText)
    });
  },

  detectSkills(req: Request, res: Response): void {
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
    const matchedSkills = SKILLS.filter((skill) =>
      normalizedText.includes(skill.toLowerCase())
    );
    const skills = matchedSkills.filter((skill) =>
      !matchedSkills.some(
        (other) =>
          other !== skill &&
          other.length > skill.length &&
          other.toLowerCase().includes(skill.toLowerCase())
      )
    );

    res.status(200).json({
      success: true,
      skills
    });
  },

  parse(req: Request, res: Response): void {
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
      const resume = new AlgorithmResumeParser().parseResume(rawText);
      res.status(200).json({ success: true, resume });
    } catch {
      sendError(res, new AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed"));
    }
  },

  async llmParse(req: Request, res: Response): Promise<void> {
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
      const resume = env.useLlmParser
        ? await new LLMResumeParser().parseResume(rawText)
        : new AlgorithmResumeParser().parseResume(rawText);
      res.status(200).json({ success: true, resume });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "LLM parser failed";
      const notConfigured = message === "LLM_PARSER_NOT_CONFIGURED";
      sendError(res, notConfigured
        ? new AppError(503, "LLM_PARSER_NOT_CONFIGURED", "Configure GROQ_API_KEY before enabling the LLM parser")
        : new AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed"));
    }
  },

  async embed(req: Request, res: Response): Promise<void> {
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
      const result = await new EmbeddingService().generateEmbedding({
        name: typeof req.body?.name === "string" ? req.body.name : null,
        role: typeof req.body?.role === "string" ? req.body.role : null,
        skills: Array.isArray(req.body?.skills)
          ? req.body.skills.filter((skill: unknown): skill is string =>
              typeof skill === "string"
            )
          : [],
        company: typeof req.body?.company === "string" ? req.body.company : null,
        experienceSummary:
          typeof req.body?.experienceSummary === "string"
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
    } catch (error) {
      sendError(res, error instanceof AppError
        ? error
        : new AppError(502, "EMBEDDING_FAILED", "openAI embedding failed"));
    }
  },

  async store(req: Request, res: Response): Promise<void> {
    const fileName =
      typeof req.body?.fileName === "string" ? req.body.fileName.trim() : "";
    const rawText =
      typeof req.body?.rawText === "string" ? req.body.rawText : "";
    const resume =
      typeof req.body?.resume === "object" && req.body.resume !== null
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

    if (
      !Array.isArray(embedding) ||
      embedding.length !== env.embeddingDimension ||
      !embedding.every(
        (value) => typeof value === "number" && Number.isFinite(value)
      )
    ) {
      res.status(422).json({
        success: false,
        errorCode: "INVALID_EMBEDDING",
        message: `embedding must contain ${env.embeddingDimension} finite numbers`,
        requestId: res.locals.requestId
      });
      return;
    }

    try {
      const result = await new ResumeIngestionRepository().insertResume({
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
    } catch (error) {
      sendError(res, error instanceof AppError
        ? error
        : new AppError(500, "INGESTION_FAILED", "Resume ingestion failed"));
    }
  },

  async injectResume(req: Request, res: Response): Promise<void> {
    if (!req.file) {
      res.status(400).json({
        success: false,
        requestId: res.locals.requestId,
        errorCode: "FILE_REQUIRED",
        message: "Resume PDF is required"
      });
      return;
    }

    const timings: Partial<IngestionTimings> = {};
    res.locals.ingestionTimings = timings;
    try {
      const result = await new ResumeIngestionService().injectResume(req.file, timings);
      if (result.duplicate) {
        sendError(res, new AppError(409, "DUPLICATE_RESUME", "This resume has already been ingested"));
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
    } catch (error) {
      sendError(res, error instanceof AppError
        ? error
        : new AppError(500, "INGESTION_FAILED", "Resume ingestion failed"));
    }
  },

  async injectResumeBatch(req: Request, res: Response): Promise<void> {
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

    type BatchResult =
      | {
          success: true;
          fileName: string;
          resumeId: string;
          duplicate: boolean;
          data: ResumeIngestionResult["data"];
        }
      | {
          success: false;
          fileName: string;
          errorCode: string;
          message: string;
        };

    const results: BatchResult[] = [];
    const ingestionService = new ResumeIngestionService();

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
      } catch (error) {
        const ingestionError = error instanceof AppError
          ? error
          : new AppError(500, "INGESTION_FAILED", "Resume ingestion failed");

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
