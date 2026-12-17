"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LLMService = exports.DEFAULT_RERANK_LIMIT = void 0;
const env_1 = require("../../../config/env");
const AppError_1 = require("../../../middleware/AppError");
const LLMResumeParser_1 = require("../../ingestion/services/LLMResumeParser");
const skillMentions_1 = require("../utils/skillMentions");
exports.DEFAULT_RERANK_LIMIT = 10;
const MAX_RERANK_LIMIT = 20;
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const RERANK_TIMEOUT_MS = 15000;
const SUMMARY_TIMEOUT_MS = 10000;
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
        ], { json: true, timeoutMs: RERANK_TIMEOUT_MS });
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
                    "Use only the supplied candidate data; do not invent facts. The snippet and skills list may be incomplete. " +
                    "Resume skill mentions are literal term matches anywhere in the resume, not proof of proficiency or placement in the skills list. " +
                    "Only describe a skill as listed in the skills list if it appears in the supplied skills array. Do not claim a skill is absent " +
                    "from the resume or experience merely because it is not shown in the supplied data. Plain text only."
            },
            {
                role: "user",
                content: JSON.stringify({
                    query,
                    candidate: {
                        name: candidate.name,
                        role: candidate.role,
                        skills: candidate.skills ?? candidate.matchedSkills ?? [],
                        snippet: candidate.snippet ?? "",
                        ...(candidate.resumeSkillMentions ? { resumeSkillMentions: candidate.resumeSkillMentions } : {})
                    }
                })
            }
        ], { maxTokens, timeoutMs: SUMMARY_TIMEOUT_MS });
        const summary = content.trim();
        if (!summary)
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an empty summary");
        const conflicting = summary.split(/[.!?;]+/).some((sentence) => /\b(?:no\s+(?:mention|evidence|experience|skills?|knowledge)|not\s+(?:mentioned|listed|found|included)|does\s+not\s+(?:mention|list|include)|doesn't\s+(?:mention|list|include)|lacks?)\b/i.test(sentence) &&
            (0, skillMentions_1.findSkillMentions)(sentence, candidate.resumeSkillMentions ?? []).length > 0);
        if (conflicting) {
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM summary conflicts with resume skill mentions");
        }
        const notListed = (candidate.resumeSkillMentions ?? []).filter((skill) => (0, skillMentions_1.findSkillMentions)((candidate.skills ?? []).join(" "), [skill]).length === 0);
        const unsupportedLocation = summary.split(/[.!?;]+/).some((sentence) => /\b(?:in|on|within)\s+(?:(?:their|the|his|her|a)\s+)?(?:skills?(?:\s+(?:list|section|set))?|list(?:ed)?\s+skills?)\b/i.test(sentence) &&
            (0, skillMentions_1.findSkillMentions)(sentence, notListed).length > 0);
        if (unsupportedLocation) {
            throw new AppError_1.AppError(502, "LLM_INVALID_RESPONSE", "LLM summary claims unsupported skill-list placement");
        }
        return summary;
    }
    extractMetadata(rawText) {
        return new LLMResumeParser_1.LLMResumeParser().parseResume(rawText);
    }
    async chat(messages, options) {
        if (!env_1.env.openAiApiKey) {
            throw new AppError_1.AppError(503, "LLM_NOT_CONFIGURED", "Configure openAI_API_KEY to use LLM features");
        }
        const signal = AbortSignal.timeout(options.timeoutMs);
        let body;
        try {
            const response = await fetch(OPENAI_URL, {
                method: "POST",
                headers: { Authorization: `Bearer ${env_1.env.openAiApiKey}`, "Content-Type": "application/json" },
                signal,
                body: JSON.stringify({
                    model: env_1.env.openAiChatModel,
                    temperature: 0,
                    ...(options.maxTokens ? { max_completion_tokens: options.maxTokens } : {}),
                    ...(options.json ? { response_format: { type: "json_object" } } : {}),
                    messages
                })
            });
            if (!response.ok) {
                throw new AppError_1.AppError(502, "LLM_PROVIDER_ERROR", `LLM provider returned ${response.status}`);
            }
            body = await response.json().catch((error) => {
                if (signal.aborted)
                    throw error;
                return null;
            });
        }
        catch (error) {
            if (signal.aborted) {
                throw new AppError_1.AppError(504, "LLM_TIMEOUT", "AI provider request timed out");
            }
            if (error instanceof AppError_1.AppError)
                throw error;
            throw new AppError_1.AppError(502, "LLM_PROVIDER_ERROR", "LLM provider request failed");
        }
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
