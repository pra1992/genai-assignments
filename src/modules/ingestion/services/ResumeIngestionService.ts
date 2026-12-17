import fs from "fs";
import { env } from "../../../config/env";
import { cleanResumeText } from "../utils/textCleaner";
import { ResumeParserService } from "./ResumeParserService";
import { AlgorithmResumeParser } from "./AlgorithmResumeParser";
import { LLMResumeParser } from "./LLMResumeParser";
import { EmbeddingService } from "./EmbeddingService";
import { ResumeIngestionRepository } from "../repositories/ResumeIngestionRepository";
import { ParsedResume } from "../types/ingestion.types";
import { AppError } from "../../../middleware/AppError";
import { requireResumeName } from "../utils/requireResumeName";
import { resumeNameFromFileName } from "../utils/resumeNameFromFileName";
import { resumeNameFromEmail } from "../utils/resumeName";

export interface IngestionTimings {
  extractMs: number;
  cleanMs: number;
  parseMs: number;
  embeddingMs: number;
  mongoInsertMs: number;
  totalMs: number;
}

export interface ResumeIngestionResult {
  resumeId: string;
  duplicate: boolean;
  data: {
    name: string | null;
    role: string | null;
    company: string | null;
    totalExperience: number | null;
    skillsCount: number;
    embeddingModel: string;
    embeddingDimension: number;
  };
  timings: IngestionTimings;
}

export class ResumeIngestionService {
  async injectResume(
    file: Express.Multer.File,
    progress: Partial<IngestionTimings> = {}
  ): Promise<ResumeIngestionResult> {
    const startedAt = process.hrtime.bigint();
    let extractMs = 0;
    let cleanMs = 0;
    let parseMs = 0;
    let embeddingMs = 0;
    let mongoInsertMs = 0;

    try {
      let phaseStartedAt = process.hrtime.bigint();
      let rawText: string;
      try {
        rawText = await new ResumeParserService().extractTextFromPdf(file.path);
      } catch {
        throw new AppError(422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
      }
      extractMs = this.elapsedMs(phaseStartedAt);
      progress.extractMs = extractMs;

      if (!rawText.trim()) {
        throw new AppError(
          422,
          "RESUME_EXTRACTION_FAILED",
          "Resume extraction failed"
        );
      }

      phaseStartedAt = process.hrtime.bigint();
      const cleanText = cleanResumeText(rawText);
      cleanMs = this.elapsedMs(phaseStartedAt);
      progress.cleanMs = cleanMs;

      if (!cleanText.trim()) {
        throw new AppError(
          422,
          "RESUME_EXTRACTION_FAILED",
          "Resume extraction failed"
        );
      }

      phaseStartedAt = process.hrtime.bigint();
      let resume: ParsedResume;
      try {
        if (env.useLlmParser) {
          try {
            resume = await new LLMResumeParser().parseResume(cleanText);
          } catch {
            console.warn("LLM resume parsing failed; using algorithm parser");
            resume = new AlgorithmResumeParser().parseResume(cleanText);
          }
        } else {
          resume = new AlgorithmResumeParser().parseResume(cleanText);
        }
      } catch {
        throw new AppError(422, "RESUME_PARSE_FAILED", "Resume parsing failed");
      }
      parseMs = this.elapsedMs(phaseStartedAt);
      progress.parseMs = parseMs;

      if (!resume || !Array.isArray(resume.skills)) {
        throw new AppError(
          422,
          "RESUME_PARSE_FAILED",
          "Resume parsing failed"
        );
      }

      const parsedName =
        typeof resume.name === "string" && resume.name.trim()
          ? resume.name
          : resumeNameFromFileName(file.originalname) ??
            resumeNameFromEmail(resume.email);
      resume.name = requireResumeName(parsedName);
      phaseStartedAt = process.hrtime.bigint();
      const embeddingResult =
        await new EmbeddingService().generateEmbedding({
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
      let repositoryResult: Awaited<ReturnType<ResumeIngestionRepository["insertResume"]>>;
      try {
        repositoryResult = await new ResumeIngestionRepository().insertResume({
          fileName: file.originalname,
          rawText: cleanText,
          resume,
          embedding: embeddingResult.embedding
        });
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(500, "INGESTION_FAILED", "Resume ingestion failed");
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
    } finally {
      if (progress.totalMs === undefined) {
        progress.totalMs = this.elapsedMs(startedAt);
      }
      try {
        await fs.promises.unlink(file.path);
      } catch {
        console.error("Failed to remove temporary resume upload");
      }
    }
  }

  private elapsedMs(startedAt: bigint): number {
    return Number(process.hrtime.bigint() - startedAt) / 1_000_000;
  }

}
