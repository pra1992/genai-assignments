import { NextFunction, Request, Response } from "express";
import { env } from "../../../config/env";
import { AppError } from "../../../middleware/AppError";
import { EmbeddingService } from "../../ingestion/services/EmbeddingService";
import { RetrievalValidationService } from "../services/RetrievalValidationService";
import { LLMService } from "../services/LLMService";
import { SearchService } from "../services/SearchService";
import { ResumeRepository } from "../repositories/ResumeRepository";
import { EndToEndOptions, SearchCandidate, SearchFilters } from "../types/retrieval.types";

const llmService = new LLMService();
const retrievalValidationService = new RetrievalValidationService();
const embeddingService = new EmbeddingService();
const searchService = new SearchService(undefined, embeddingService);

export const retrievalController = {
  async candidateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id;
      if (typeof id !== "string") {
        throw new AppError(400, "INVALID_RESUME_ID", "Resume ID must be a valid ObjectId");
      }
      const resume = await new ResumeRepository().findById(id);
      if (!resume) {
        throw new AppError(404, "CANDIDATE_NOT_FOUND", "Candidate not found");
      }
      res.set("Cache-Control", "no-store");
      res.status(200).json({
        resumeId: resume._id.toString(),
        name: resume.name ?? null,
        role: resume.role ?? null,
        company: resume.company ?? null,
        email: resume.email ?? null,
        phone: resume.phone ?? null,
        location: resume.location ?? null,
        education: resume.education ?? null,
        totalExperience: resume.totalExperience ?? null,
        relevantExperience: resume.relevantExperience ?? null,
        skills: resume.skills ?? [],
        jobTitles: resume.jobTitles ?? [],
        experienceSummary: resume.experienceSummary ?? null
      });
    } catch (error) {
      next(error);
    }
  },

  async readiness(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await retrievalValidationService.checkReadiness();
      res.status(result.ready ? 200 : 503).json(result);
    } catch (error) {
      next(error);
    }
  },

  async embedQuery(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (typeof req.body?.input !== "string" || !req.body.input.trim()) {
        throw new AppError(400, "EMBEDDING_INPUT_REQUIRED", "input must be a non-empty string");
      }
      if (
        !env.openAiEmbedModel.trim() ||
        !Number.isSafeInteger(env.embeddingDimension) ||
        env.embeddingDimension <= 0
      ) {
        throw new AppError(503, "INVALID_EMBEDDING_CONFIG", "Embedding configuration is invalid");
      }
      if (req.body.model !== undefined && req.body.model !== env.openAiEmbedModel) {
        throw new AppError(
          400,
          "EMBEDDING_MODEL_MISMATCH",
          "model must match the configured embedding model"
        );
      }

      const result = await embeddingService.generateEmbedding({ rawText: req.body.input });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  },

  async bm25(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query: searchQuery, topK, filters } = parseSearchRequest(req.body);
      const candidates = await searchService.bm25Search(searchQuery, filters, topK);
      const results = candidates.map((candidate) => ({
        resumeId: candidate.resumeId,
        name: candidate.name,
        role: candidate.role,
        score: candidate.bm25Score,
        matchedSkills: candidate.matchedSkills
      }));
      res.status(200).json({ mode: "bm25", query: searchQuery, count: results.length, results });
    } catch (error) {
      next(error);
    }
  },

  async vector(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query, topK = 20 } = req.body ?? {};
      if (req.body && Object.keys(req.body).some((key) => key !== "query" && key !== "topK")) {
        throw new AppError(400, "INVALID_VECTOR_REQUEST", "Only query and topK are supported");
      }
      validateQuery(query);
      if (!Number.isInteger(topK) || topK < 1 || topK > 100) {
        throw new AppError(400, "INVALID_TOP_K", "topK must be an integer between 1 and 100");
      }
      assertEmbeddingConfig();
      const candidates = await searchService.vectorSearch(query.trim(), undefined, topK);
      const results = candidates.map((candidate) => ({
        resumeId: candidate.resumeId,
        name: candidate.name,
        role: candidate.role,
        vectorScore: candidate.vectorScore
      }));
      res.status(200).json({ mode: "vector", count: results.length, results });
    } catch (error) {
      next(error);
    }
  },

  async candidates(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query, topK, filters } = parseSearchRequest(req.body);
      assertEmbeddingConfig();

      const { candidates, timings } = await searchService.candidatePool(query, filters, topK);
      res.locals.componentTimings = timings;
      res.status(200).json({
        mode: "candidate-pool",
        count: candidates.length,
        candidates: candidates.map((candidate) => ({
          resumeId: candidate.resumeId,
          name: candidate.name,
          role: candidate.role,
          sources: candidate.sources,
          bm25Score: candidate.bm25Score ?? 0,
          vectorScore: candidate.vectorScore ?? 0,
          matchedSkills: candidate.matchedSkills ?? [],
          snippet: candidate.snippet ?? ""
        })),
        timings
      });
    } catch (error) {
      next(error);
    }
  },

  async rerank(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query, candidates, topK = 10 } = (req.body ?? {}) as Record<string, unknown>;
      validateQuery(query);
      if (!Array.isArray(candidates) || candidates.length === 0) {
        throw new AppError(400, "INVALID_CANDIDATES", "candidates must be a non-empty array");
      }
      if (candidates.length > MAX_RERANK_CANDIDATES) {
        throw new AppError(400, "INVALID_CANDIDATES", `candidates must contain at most ${MAX_RERANK_CANDIDATES} items`);
      }
      if (typeof topK !== "number" || !Number.isInteger(topK) || topK < 1 || topK > 20) {
        throw new AppError(400, "INVALID_TOP_K", "topK must be an integer between 1 and 20");
      }

      const unique = new Map<string, SearchCandidate>();
      for (const item of candidates) {
        const entry = (item ?? {}) as Record<string, unknown>;
        if (typeof entry.resumeId !== "string" || !OBJECT_ID_PATTERN.test(entry.resumeId.trim())) {
          throw new AppError(400, "INVALID_CANDIDATE_ID", "each candidate resumeId must be a valid 24-character resume ID");
        }
        if (entry.snippet !== undefined && typeof entry.snippet !== "string") {
          throw new AppError(400, "INVALID_CANDIDATES", "snippet must be a string");
        }
        if (typeof entry.snippet === "string" && entry.snippet.length > MAX_SNIPPET_INPUT_LENGTH) {
          throw new AppError(400, "INVALID_CANDIDATES", `snippet must be at most ${MAX_SNIPPET_INPUT_LENGTH} characters`);
        }
        const resumeId = entry.resumeId.trim();
        if (!unique.has(resumeId)) {
          unique.set(resumeId, {
            resumeId,
            name: typeof entry.name === "string" ? entry.name : null,
            role: typeof entry.role === "string" ? entry.role : null,
            matchedSkills: Array.isArray(entry.matchedSkills)
              ? entry.matchedSkills.filter((s): s is string => typeof s === "string")
              : [],
            snippet: (entry.snippet as string | undefined) ?? "",
            sources: []
          });
        }
      }

      const ranked = await llmService.rerankCandidates(query.trim(), [...unique.values()], topK);
      const total = ranked.length;
      res.status(200).json({
        results: ranked.map((item) => ({
          resumeId: item.resumeId,
          rank: item.rank,
          relevanceScore: Math.round((1 - (item.rank - 1) / total) * 100) / 100,
          reason: item.reason || "Ranked by the model without a stated reason."
        })),
        model: env.openAiChatModel
      });
    } catch (error) {
      next(error);
    }
  },

  async summarize(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query, candidate, style = "short", maxTokens } = (req.body ?? {}) as Record<string, unknown>;
      validateQuery(query);
      if (style !== "short" && style !== "detailed") {
        throw new AppError(400, "INVALID_STYLE", 'style must be "short" or "detailed"');
      }
      if (maxTokens !== undefined &&
          (typeof maxTokens !== "number" || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 1000)) {
        throw new AppError(400, "INVALID_MAX_TOKENS", "maxTokens must be an integer between 1 and 1000");
      }
      if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
        throw new AppError(400, "INVALID_CANDIDATE", "candidate must be an object");
      }
      const entry = candidate as Record<string, unknown>;
      if (typeof entry.resumeId !== "string" || !entry.resumeId.trim()) {
        throw new AppError(400, "INVALID_CANDIDATE", "candidate.resumeId must be a non-empty string");
      }
      if (typeof entry.snippet !== "string" || !entry.snippet.trim()) {
        throw new AppError(400, "INVALID_CANDIDATE", "candidate.snippet must be a non-empty string");
      }

      const resumeId = entry.resumeId.trim();
      const summary = await llmService.summarizeCandidateFit(
        query.trim(),
        {
          resumeId,
          name: typeof entry.name === "string" ? entry.name : null,
          role: typeof entry.role === "string" ? entry.role : null,
          matchedSkills: Array.isArray(entry.matchedSkills)
            ? entry.matchedSkills.filter((s): s is string => typeof s === "string")
            : [],
          snippet: entry.snippet,
          sources: []
        },
        { style, maxTokens: maxTokens as number | undefined }
      );
      res.status(200).json({ resumeId, summary });
    } catch (error) {
      next(error);
    }
  },

  async search(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query, filters, options } = (req.body ?? {}) as Record<string, unknown>;
      validateQuery(query);
      if (options !== undefined && (typeof options !== "object" || options === null || Array.isArray(options))) {
        throw new AppError(400, "INVALID_OPTIONS", "options must be an object");
      }
      const allowed = ["bm25TopK", "vectorTopK", "rerankTopN", "finalTopK", "summarize", "summaryStyle"];
      if (options && Object.keys(options).some((key) => !allowed.includes(key))) {
        throw new AppError(400, "INVALID_OPTIONS", "Unsupported option");
      }
      const parsedFilters = parseFilters(filters);
      assertEmbeddingConfig();

      const result = await searchService.endToEndSearch(query, parsedFilters, options as EndToEndOptions | undefined);
      const { totalMs: _totalMs, ...componentTimings } = result.timings;
      res.locals.componentTimings = componentTimings;
      for (const warning of result.warnings) {
        console.warn(JSON.stringify({
          requestId: res.locals.requestId,
          endpoint: req.originalUrl.split("?")[0],
          event: "SEARCH_FALLBACK",
          fallback: warning
        }));
      }
      res.status(200).json({ requestId: res.locals.requestId, ...result });
    } catch (error) {
      next(error);
    }
  },

  async hybrid(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { query, topK, filters } = parseSearchRequest(req.body);
      assertEmbeddingConfig();

      const result = await searchService.hybridSearch(query, filters, topK);
      res.locals.componentTimings = result.timings;
      res.status(200).json({
        mode: "hybrid-debug",
        bm25: result.bm25.map((candidate) => ({
          resumeId: candidate.resumeId,
          name: candidate.name,
          role: candidate.role,
          score: candidate.bm25Score,
          matchedSkills: candidate.matchedSkills
        })),
        vector: result.vector.map((candidate) => ({
          resumeId: candidate.resumeId,
          name: candidate.name,
          role: candidate.role,
          score: candidate.vectorScore
        })),
        timings: result.timings
      });
    } catch (error) {
      next(error);
    }
  }
};

function assertEmbeddingConfig(): void {
  if (!env.openAiEmbedModel.trim() ||
      !Number.isSafeInteger(env.embeddingDimension) || env.embeddingDimension <= 0) {
    throw new AppError(503, "INVALID_EMBEDDING_CONFIG", "Embedding configuration is invalid");
  }
}

function parseSearchRequest(body: unknown): { query: string; topK: number; filters?: SearchFilters } {
  const { query, topK = 20, filters } = (body ?? {}) as Record<string, unknown>;
  validateQuery(query);
  if (typeof topK !== "number" || !Number.isInteger(topK) || topK < 1 || topK > 100) {
    throw new AppError(400, "INVALID_TOP_K", "topK must be an integer between 1 and 100");
  }
  return { query: (query as string).trim(), topK, filters: parseFilters(filters) };
}

const MAX_RERANK_CANDIDATES = 50;
const MAX_SNIPPET_INPUT_LENGTH = 5000;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

function validateQuery(query: unknown): asserts query is string {
  if (typeof query !== "string" || !query.trim()) {
    throw new AppError(400, "INVALID_SEARCH_QUERY", "Search query is required");
  }
  if (query.trim().length > env.maxSearchQueryLength) {
    throw new AppError(
      400,
      "INVALID_SEARCH_QUERY",
      `Search query must be at most ${env.maxSearchQueryLength} characters`
    );
  }
}

function parseFilters(filters: unknown): SearchFilters | undefined {
  if (filters !== undefined && (typeof filters !== "object" || filters === null || Array.isArray(filters))) {
    throw new AppError(400, "INVALID_FILTERS", "filters must be an object");
  }
  if (filters && Object.keys(filters).some((key) => key !== "minYearsExperience")) {
    throw new AppError(400, "INVALID_FILTERS", "Unsupported filter");
  }
  const minYearsExperience = (filters as SearchFilters | undefined)?.minYearsExperience;
  if (minYearsExperience !== undefined &&
      (typeof minYearsExperience !== "number" || !Number.isFinite(minYearsExperience) || minYearsExperience < 0)) {
    throw new AppError(400, "INVALID_FILTERS", "minYearsExperience must be a non-negative number");
  }
  return filters as SearchFilters | undefined;
}
