import { env } from "../../../config/env";
import { AppError } from "../../../middleware/AppError";
import { LLMResumeParser } from "../../ingestion/services/LLMResumeParser";
import { ParsedResume } from "../../ingestion/types/ingestion.types";
import { SearchCandidate } from "../types/retrieval.types";
import { findSkillMentions } from "../utils/skillMentions";

export const DEFAULT_RERANK_LIMIT = 10;
const MAX_RERANK_LIMIT = 20;
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const RERANK_TIMEOUT_MS = 15_000;
const SUMMARY_TIMEOUT_MS = 10_000;

export interface RankedCandidate {
  resumeId: string;
  rank: number;
  reason: string;
}

export interface SummaryOptions {
  style?: "short" | "detailed";
  maxTokens?: number;
}

interface ChatMessage {
  role: "system" | "user";
  content: string;
}

export class LLMService {
  /**
   * Re-ranks the supplied candidates with the LLM. Only IDs present in the input can be returned;
   * unknown or repeated IDs are discarded and any candidate the model omitted is appended in input order.
   */
  async rerankCandidates(
    query: string,
    candidates: SearchCandidate[],
    topK: number = DEFAULT_RERANK_LIMIT
  ): Promise<RankedCandidate[]> {
    const limit = Math.min(Math.max(Math.trunc(topK) || DEFAULT_RERANK_LIMIT, 1), MAX_RERANK_LIMIT);
    const pool = candidates.slice(0, limit);
    if (pool.length === 0) return [];

    const content = await this.chat([
      {
        role: "system",
        content:
          "You re-rank resumes for a recruiter query. Use only the supplied candidates and their text; never invent a candidate or an ID. " +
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
    const ranking = (parsed as { ranking?: unknown }).ranking;
    if (!Array.isArray(ranking)) {
      throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an invalid ranking");
    }

    const allowed = new Set(pool.map((candidate) => candidate.resumeId));
    const seen = new Set<string>();
    const ordered: RankedCandidate[] = [];
    for (const entry of ranking) {
      const resumeId = (entry as { resumeId?: unknown } | null)?.resumeId;
      if (typeof resumeId !== "string" || !allowed.has(resumeId) || seen.has(resumeId)) continue;
      seen.add(resumeId);
      const reason = (entry as { reason?: unknown }).reason;
      ordered.push({ resumeId, rank: ordered.length + 1, reason: typeof reason === "string" ? reason.trim() : "" });
    }
    if (ordered.length === 0) {
      throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM ranking contained no valid candidates");
    }

    for (const candidate of pool) {
      if (!seen.has(candidate.resumeId)) {
        ordered.push({ resumeId: candidate.resumeId, rank: ordered.length + 1, reason: "" });
      }
    }
    return ordered;
  }

  async summarizeCandidateFit(
    query: string,
    candidate: SearchCandidate,
    options: SummaryOptions = {}
  ): Promise<string> {
    const style = options.style === "detailed" ? "detailed" : "short";
    const maxTokens = Number.isInteger(options.maxTokens) && (options.maxTokens as number) > 0
      ? Math.min(options.maxTokens as number, 1000)
      : style === "detailed" ? 300 : 120;

    const content = await this.chat([
      {
        role: "system",
        content:
          `Explain in a ${style === "detailed" ? "detailed paragraph" : "1-2 sentence summary"} how well the candidate fits the query. ` +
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
    if (!summary) throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an empty summary");
    const conflicting = summary.split(/[.!?;]+/).some((sentence) =>
      /\b(?:no\s+(?:mention|evidence|experience|skills?|knowledge)|not\s+(?:mentioned|listed|found|included)|does\s+not\s+(?:mention|list|include)|doesn't\s+(?:mention|list|include)|lacks?)\b/i.test(sentence) &&
      findSkillMentions(sentence, candidate.resumeSkillMentions ?? []).length > 0
    );
    if (conflicting) {
      throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM summary conflicts with resume skill mentions");
    }
    const notListed = (candidate.resumeSkillMentions ?? []).filter((skill) =>
      findSkillMentions((candidate.skills ?? []).join(" "), [skill]).length === 0);
    const unsupportedLocation = summary.split(/[.!?;]+/).some((sentence) =>
      /\b(?:in|on|within)\s+(?:(?:their|the|his|her|a)\s+)?(?:skills?(?:\s+(?:list|section|set))?|list(?:ed)?\s+skills?)\b/i.test(sentence) &&
      findSkillMentions(sentence, notListed).length > 0
    );
    if (unsupportedLocation) {
      throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM summary claims unsupported skill-list placement");
    }
    return summary;
  }

  extractMetadata(rawText: string): Promise<ParsedResume> {
    return new LLMResumeParser().parseResume(rawText);
  }

  private async chat(
    messages: ChatMessage[],
    options: { json?: boolean; maxTokens?: number; timeoutMs: number }
  ): Promise<string> {
    if (!env.openAiApiKey) {
      throw new AppError(503, "LLM_NOT_CONFIGURED", "Configure openAI_API_KEY to use LLM features");
    }

    const signal = AbortSignal.timeout(options.timeoutMs);
    let body: { choices?: Array<{ message?: { content?: string } }> } | null;
    try {
      const response = await fetch(OPENAI_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.openAiApiKey}`, "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          model: env.openAiChatModel,
          temperature: 0,
          ...(options.maxTokens ? { max_completion_tokens: options.maxTokens } : {}),
          ...(options.json ? { response_format: { type: "json_object" } } : {}),
          messages
        })
      });
      if (!response.ok) {
        throw new AppError(502, "LLM_PROVIDER_ERROR", `LLM provider returned ${response.status}`);
      }
      body = await response.json().catch((error: unknown) => {
        if (signal.aborted) throw error;
        return null;
      }) as { choices?: Array<{ message?: { content?: string } }> } | null;
    } catch (error) {
      if (signal.aborted) {
        throw new AppError(504, "LLM_TIMEOUT", "AI provider request timed out");
      }
      if (error instanceof AppError) throw error;
      throw new AppError(502, "LLM_PROVIDER_ERROR", "LLM provider request failed");
    }

    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an empty response");
    }
    return content;
  }

  private parseJson(content: string): object {
    try {
      const value = JSON.parse(content);
      if (typeof value === "object" && value !== null && !Array.isArray(value)) return value;
    } catch {
      // handled below
    }
    throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM returned invalid JSON");
  }
}
