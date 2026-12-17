"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SearchService = void 0;
const AppError_1 = require("../../../middleware/AppError");
const AlgorithmResumeParser_1 = require("../../ingestion/services/AlgorithmResumeParser");
const EmbeddingService_1 = require("../../ingestion/services/EmbeddingService");
const ResumeRepository_1 = require("../repositories/ResumeRepository");
const candidateMapper_1 = require("../utils/candidateMapper");
const deduplicate_1 = require("../utils/deduplicate");
const queryCorrection_1 = require("../utils/queryCorrection");
const LLMService_1 = require("./LLMService");
const skillMentions_1 = require("../utils/skillMentions");
const MAX_SCORE_LOOKUP = 1000;
const RRF_K = 60;
const DEFAULTS = { bm25TopK: 20, vectorTopK: 20, rerankTopN: 10, finalTopK: 5 };
const validCompany = (value) => {
    if (typeof value !== "string")
        return null;
    const text = value.trim();
    return text && text.length <= 100 && /^[\p{L}\p{N}]/u.test(text) ? text : null;
};
function intOption(value, fallback, name, max) {
    if (value === undefined)
        return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
        throw new AppError_1.AppError(400, "INVALID_OPTIONS", `${name} must be an integer between 1 and ${max}`);
    }
    return value;
}
/** Atlas cosine vector score: (1 + cosine similarity) / 2. */
function cosineScore(a, b) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    if (normA === 0 || normB === 0)
        return 0;
    return (1 + dot / Math.sqrt(normA * normB)) / 2;
}
class SearchService {
    constructor(repository = new ResumeRepository_1.ResumeRepository(), embeddingService = new EmbeddingService_1.EmbeddingService(), llmService = new LLMService_1.LLMService()) {
        this.repository = repository;
        this.embeddingService = embeddingService;
        this.llmService = llmService;
    }
    async bm25Search(query, filters, topK) {
        const documents = await this.repository.searchBm25(query, topK, filters?.minYearsExperience);
        const queryTokens = new Set([...(0, queryCorrection_1.queryTokens)(query), ...(0, queryCorrection_1.queryTokens)((0, queryCorrection_1.correctQuery)(query))]);
        return documents.map((document) => {
            const skills = Array.isArray(document.skills) ? document.skills : [];
            const matchedSkills = skills.filter((skill) => typeof skill === "string" &&
                (0, queryCorrection_1.queryTokens)(skill).some((token) => [...queryTokens].some((queryToken) => (0, queryCorrection_1.tokensMatch)(token, queryToken))));
            return {
                resumeId: document._id.toString(),
                ...(0, candidateMapper_1.resolveCandidate)(document),
                skills,
                matchedSkills,
                snippet: (0, deduplicate_1.toSnippet)(document.headText),
                bm25Score: document.score,
                sources: ["bm25"]
            };
        });
    }
    async vectorSearch(query, _filters, topK) {
        const { embedding } = await this.embeddingService.generateEmbedding({ rawText: (0, queryCorrection_1.correctQuery)(query) });
        return this.vectorCandidates(embedding, topK);
    }
    /** Runs BM25 and vector retrieval independently; scores are never merged. */
    async hybridSearch(query, filters, topK, vectorTopK = topK, tolerant = false) {
        const timed = async (task) => {
            const start = performance.now();
            const value = await task();
            return { value, ms: Math.round(performance.now() - start) };
        };
        const bm25Branch = timed(() => this.bm25Search(query, filters, topK))
            .then((result) => ({ ...result, failed: false }))
            .catch((error) => {
            if (!tolerant)
                throw error;
            return { value: [], ms: 0, failed: true };
        });
        const vectorBranch = (async () => {
            const embedding = await timed(() => this.embeddingService.generateEmbedding({ rawText: (0, queryCorrection_1.correctQuery)(query) }));
            const vector = await timed(() => this.vectorCandidates(embedding.value.embedding, vectorTopK));
            return { embeddingMs: embedding.ms, vector, embedding: embedding.value.embedding, failed: false };
        })().catch((error) => {
            if (!tolerant)
                throw error;
            return {
                embeddingMs: 0, vector: { value: [], ms: 0 }, embedding: [], failed: true
            };
        });
        const [bm25, vector] = await Promise.all([bm25Branch, vectorBranch]);
        return {
            bm25: bm25.value,
            vector: vector.vector.value,
            queryEmbedding: vector.embedding,
            bm25Failed: bm25.failed,
            vectorFailed: vector.failed,
            timings: { bm25Ms: bm25.ms, embeddingMs: vector.embeddingMs, vectorMs: vector.vector.ms }
        };
    }
    /**
     * Hybrid retrieval merged into one deduplicated pool for re-ranking.
     * A candidate found by only one retriever gets the other score computed directly,
     * so no score in the pool is null.
     */
    async candidatePool(query, filters, topK, vectorTopK = topK, tolerant = false) {
        const { bm25, vector, timings, queryEmbedding, bm25Failed, vectorFailed } = await this.hybridSearch(query, filters, topK, vectorTopK, tolerant);
        if (tolerant && bm25Failed && vectorFailed) {
            throw new AppError_1.AppError(503, "SEARCH_UNAVAILABLE", "No retrieval strategy is currently available");
        }
        const candidates = (0, deduplicate_1.mergeCandidates)(bm25, vector);
        const missingBm25 = candidates.filter((candidate) => candidate.bm25Score === undefined);
        if (missingBm25.length > 0) {
            let scores = new Map();
            if (!bm25Failed) {
                const documents = await this.repository.searchBm25(query, MAX_SCORE_LOOKUP, filters?.minYearsExperience);
                scores = new Map(documents.map((document) => [document._id.toString(), document.score]));
            }
            for (const candidate of missingBm25) {
                candidate.bm25Score = scores.get(candidate.resumeId) ?? 0;
            }
        }
        const missingVector = candidates.filter((candidate) => candidate.vectorScore === undefined);
        if (missingVector.length > 0) {
            const embeddings = vectorFailed
                ? new Map()
                : await this.repository.findEmbeddings(missingVector.map((candidate) => candidate.resumeId));
            for (const candidate of missingVector) {
                const stored = embeddings.get(candidate.resumeId);
                candidate.vectorScore = stored ? cosineScore(queryEmbedding, stored) : 0;
            }
        }
        return { candidates, timings, bm25Failed, vectorFailed };
    }
    /**
     * Full pipeline: validate -> (BM25 || embedding -> vector) -> merge/dedupe -> fuse -> LLM re-rank
     * -> profile load -> optional summaries. Every returned field is non-null.
     */
    async endToEndSearch(query, filters, options = {}) {
        const startedAt = performance.now();
        if (typeof query !== "string" || !query.trim()) {
            throw new AppError_1.AppError(400, "INVALID_SEARCH_QUERY", "Search query is required");
        }
        if (options.summarize !== undefined && typeof options.summarize !== "boolean") {
            throw new AppError_1.AppError(400, "INVALID_OPTIONS", "summarize must be a boolean");
        }
        if (options.summaryStyle !== undefined && options.summaryStyle !== "short" && options.summaryStyle !== "detailed") {
            throw new AppError_1.AppError(400, "INVALID_OPTIONS", 'summaryStyle must be "short" or "detailed"');
        }
        const bm25TopK = intOption(options.bm25TopK, DEFAULTS.bm25TopK, "bm25TopK", 100);
        const vectorTopK = intOption(options.vectorTopK, DEFAULTS.vectorTopK, "vectorTopK", 100);
        const rerankTopN = intOption(options.rerankTopN, DEFAULTS.rerankTopN, "rerankTopN", 20);
        const finalTopK = intOption(options.finalTopK, DEFAULTS.finalTopK, "finalTopK", 20);
        const warnings = [];
        const text = query.trim();
        const pool = await this.candidatePool(text, filters, bm25TopK, vectorTopK, true);
        if (pool.bm25Failed)
            warnings.push("BM25_SEARCH_FAILED");
        if (pool.vectorFailed)
            warnings.push("VECTOR_SEARCH_FAILED");
        const requestedSkills = (0, skillMentions_1.requestedSkillMentions)(text);
        const resumeTexts = requestedSkills.length
            ? await this.repository.findResumeTexts(pool.candidates.map((candidate) => candidate.resumeId))
            : new Map();
        const mentions = new Map(pool.candidates.map((candidate) => [
            candidate.resumeId,
            (0, skillMentions_1.findSkillMentions)(resumeTexts.get(candidate.resumeId) ?? "", requestedSkills)
        ]));
        // Reciprocal-rank fusion over the two independent score orderings picks the re-rank pool.
        const fused = new Map();
        for (const key of ["bm25Score", "vectorScore"]) {
            [...pool.candidates]
                .sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0))
                .forEach((candidate, index) => {
                fused.set(candidate.resumeId, (fused.get(candidate.resumeId) ?? 0) + 1 / (RRF_K + index + 1));
            });
        }
        const selected = [...pool.candidates]
            .sort((a, b) => (mentions.get(b.resumeId)?.length ?? 0) - (mentions.get(a.resumeId)?.length ?? 0) ||
            (fused.get(b.resumeId) ?? 0) - (fused.get(a.resumeId) ?? 0))
            .slice(0, rerankTopN);
        const rerankStart = performance.now();
        let ranked = [];
        if (selected.length > 0) {
            try {
                ranked = await this.llmService.rerankCandidates(text, selected, rerankTopN);
            }
            catch {
                warnings.push("LLM_RERANK_FAILED");
                // BM25 hits first (by BM25 score), then vector-only hits (by vector score).
                const bm25First = (candidate) => (candidate.sources.includes("bm25") ? 0 : 1);
                ranked = [...selected]
                    .sort((a, b) => bm25First(a) - bm25First(b) ||
                    (bm25First(a) === 0 ? (b.bm25Score ?? 0) - (a.bm25Score ?? 0) : (b.vectorScore ?? 0) - (a.vectorScore ?? 0)))
                    .map((candidate, index) => ({ resumeId: candidate.resumeId, rank: index + 1 }));
            }
        }
        const rerankMs = Math.round(performance.now() - rerankStart);
        ranked.sort((a, b) => (mentions.get(b.resumeId)?.length ?? 0) - (mentions.get(a.resumeId)?.length ?? 0));
        const finalRanked = ranked.slice(0, finalTopK);
        const byId = new Map(selected.map((candidate) => [candidate.resumeId, candidate]));
        const profiles = await this.repository.findProfiles(finalRanked.map((item) => item.resumeId));
        const parser = new AlgorithmResumeParser_1.AlgorithmResumeParser();
        const results = finalRanked.map((item, index) => {
            const candidate = byId.get(item.resumeId);
            const profile = profiles.get(item.resumeId);
            const parsed = profile?.headText ? parser.parseResume(profile.headText) : null;
            const identity = profile ? (0, candidateMapper_1.resolveCandidate)(profile) : { name: candidate.name, role: candidate.role };
            const stored = profile?.skills;
            const skills = Array.isArray(stored) && stored.length > 0
                ? stored.filter((skill) => typeof skill === "string")
                : parsed?.skills ?? [];
            const experience = [profile?.totalExperience, parsed?.totalExperience]
                .find((value) => typeof value === "number" && Number.isFinite(value));
            return {
                rank: index + 1,
                resumeId: item.resumeId,
                name: identity.name ?? candidate.name ?? "Unknown",
                role: identity.role ?? candidate.role ?? "Not specified",
                company: validCompany(profile?.company) ?? validCompany(parsed?.company) ?? "Not specified",
                totalExperience: experience ?? 0,
                skills,
                sources: candidate.sources,
                summary: "",
                ...(requestedSkills.length ? {
                    skillMentions: {
                        requested: requestedSkills,
                        found: mentions.get(candidate.resumeId) ?? [],
                        textAvailable: resumeTexts.has(candidate.resumeId)
                    }
                } : {})
            };
        });
        let summarizeMs = 0;
        let summaryFailed = false;
        if (options.summarize && results.length > 0) {
            const summarizeStart = performance.now();
            await Promise.all(results.map(async (result) => {
                const candidate = byId.get(result.resumeId);
                try {
                    result.summary = await this.llmService.summarizeCandidateFit(text, {
                        ...candidate, name: result.name, role: result.role, skills: result.skills,
                        ...(result.skillMentions?.textAvailable
                            ? { resumeSkillMentions: result.skillMentions.found }
                            : {})
                    }, { style: options.summaryStyle ?? "short" });
                }
                catch {
                    summaryFailed = true;
                }
            }));
            if (summaryFailed)
                warnings.push("SUMMARIZATION_FAILED");
            summarizeMs = Math.round(performance.now() - summarizeStart);
        }
        return {
            query: text,
            results,
            degraded: warnings.length > 0,
            vectorFallback: pool.vectorFailed === true,
            bm25Fallback: pool.bm25Failed === true,
            warnings,
            timings: {
                embeddingMs: pool.timings.embeddingMs,
                bm25Ms: pool.timings.bm25Ms,
                vectorMs: pool.timings.vectorMs,
                rerankMs,
                summarizeMs,
                totalMs: Math.round(performance.now() - startedAt)
            }
        };
    }
    async vectorCandidates(embedding, topK) {
        const documents = await this.repository.searchVector(embedding, topK);
        return documents.map((document) => ({
            resumeId: document._id.toString(),
            ...(0, candidateMapper_1.resolveCandidate)(document),
            vectorScore: document.vectorScore,
            snippet: (0, deduplicate_1.toSnippet)(document.headText),
            sources: ["vector"]
        }));
    }
}
exports.SearchService = SearchService;
