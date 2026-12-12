"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LLMService = exports.DEFAULT_RERANK_LIMIT = void 0;
const env_1 = require("../../../config/env");
const AppError_1 = require("../../../middleware/AppError");
const LLMResumeParser_1 = require("../../ingestion/services/LLMResumeParser");
exports.DEFAULT_RERANK_LIMIT = 10;
const MAX_RERANK_LIMIT = 20;
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
class LLMService {
    /**
     * Re-ranks the supplied candidates with the LLM. Only IDs present in the input can be returned;
     * unknown or repeated IDs are discarded and any candidate the model omitted is appended in input order.
     */
    async rerankCandidates(query, candidates, topK = exports.DEFAULT_RERANK_LIMIT) {
        const limit = Math.min(Math.max(Math.trunc(topK) || exports.DEFAULT_RERANK_LIMIT, 1), MAX_RERANK_LIMIT);
        const pool = candidates.slice(0, limit);
        if (pool.length === 0)
            return [];
        const content = await this.chat([
            {
                role: "system",
                content: "You re-rank resumes for a recruiter query. Use only the supplied candidates and their text; never invent a candidate or an ID. " +
                    'Return JSON: {"ranking":[{"resumeId":"<id from input>","reason":"<one short sentence>"}]} ordered best match first, ' +
                    "including every candidate exactly once."
            },
            {
                role: "user",
                content: JSON.stringify({
                    query,
                    candidates: pool.map((candidate) => ({
                        resumeId: candidate.resumeId,
                        name: candidate.name,
                        role: candidate.role,
                        matchedSkills: candidate.matchedSkills ?? [],
                        snippet: candidate.snippet ?? ""
                    }))
                })
            }
        ], { json: true });
        const parsed = this.parseJson(content);
        const ranking = parsed.ranking;
        if (!Array.isArray(ranking)) {
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an invalid ranking");
        }
        const allowed = new Set(pool.map((candidate) => candidate.resumeId));
        const seen = new Set();
        const ordered = [];
        for (const entry of ranking) {
            const resumeId = entry?.resumeId;
            if (typeof resumeId !== "string" || !allowed.has(resumeId) || seen.has(resumeId))
                continue;
            seen.add(resumeId);
            const reason = entry.reason;
            ordered.push({ resumeId, rank: ordered.length + 1, reason: typeof reason === "string" ? reason.trim() : "" });
        }
        if (ordered.length === 0) {
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM ranking contained no valid candidates");
        }
        for (const candidate of pool) {
            if (!seen.has(candidate.resumeId)) {
                ordered.push({ resumeId: candidate.resumeId, rank: ordered.length + 1, reason: "" });
            }
        }
        return ordered;
    }
    async summarizeCandidateFit(query, candidate, options = {}) {
        const style = options.style === "detailed" ? "detailed" : "short";
        const maxTokens = Number.isInteger(options.maxTokens) && options.maxTokens > 0
            ? Math.min(options.maxTokens, 1000)
            : style === "detailed" ? 300 : 120;
        const content = await this.chat([
            {
                role: "system",
                content: `Explain in a ${style === "detailed" ? "detailed paragraph" : "1-2 sentence summary"} how well the candidate fits the query. ` +
                    "Use only the supplied candidate data; do not invent facts. Plain text only."
            },
            {
                role: "user",
                content: JSON.stringify({
                    query,
                    candidate: {
                        name: candidate.name,
                        role: candidate.role,
                        skills: candidate.skills ?? candidate.matchedSkills ?? [],
                        snippet: candidate.snippet ?? ""
                    }
                })
            }
        ], { maxTokens });
        const summary = content.trim();
        if (!summary)
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an empty summary");
        return summary;
    }
    extractMetadata(rawText) {
        return new LLMResumeParser_1.LLMResumeParser().parseResume(rawText);
    }
    async chat(messages, options = {}) {
        if (!env_1.env.openAiApiKey) {
            throw new AppError_1.AppError(503, "LLM_NOT_CONFIGURED", "Configure openAI_API_KEY to use LLM features");
        }
        let response;
        try {
            response = await fetch(OPENAI_URL, {
                method: "POST",
                headers: { Authorization: `Bearer ${env_1.env.openAiApiKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: env_1.env.openAiChatModel,
                    temperature: 0,
                    ...(options.maxTokens ? { max_completion_tokens: options.maxTokens } : {}),
                    ...(options.json ? { response_format: { type: "json_object" } } : {}),
                    messages
                })
            });
        }
        catch {
            throw new AppError_1.AppError(502, "LLM_PROVIDER_ERROR", "LLM provider request failed");
        }
        if (!response.ok) {
            throw new AppError_1.AppError(502, "LLM_PROVIDER_ERROR", `LLM provider returned ${response.status}`);
        }
        const body = (await response.json().catch(() => null));
        const content = body?.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an empty response");
        }
        return content;
    }
    parseJson(content) {
        try {
            const value = JSON.parse(content);
            if (typeof value === "object" && value !== null && !Array.isArray(value))
                return value;
        }
        catch {
            // handled below
        }
        throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM returned invalid JSON");
    }
}
exports.LLMService = LLMService;
