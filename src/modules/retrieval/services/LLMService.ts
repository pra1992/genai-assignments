import { env } from "../../../config/env";
import { AppError } from "../../../middleware/AppError";
import { LLMResumeParser } from "../../ingestion/services/LLMResumeParser";
import { ParsedResume } from "../../ingestion/types/ingestion.types";
import { SearchCandidate } from "../types/retrieval.types";

export const DEFAULT_RERANK_LIMIT = 10;
const MAX_RERANK_LIMIT = 20;
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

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
    ], { json: true });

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
    if (!summary) throw new AppError(502, "LLM_INVALID_RESPONSE", "LLM returned an empty summary");
    return summary;
  }

  extractMetadata(rawText: string): Promise<ParsedResume> {
    return new LLMResumeParser().parseResume(rawText);
  }

  private async chat(
    messages: ChatMessage[],
    options: { json?: boolean; maxTokens?: number } = {}
  ): Promise<string> {
    if (!env.openAiApiKey) {
      throw new AppError(503, "LLM_NOT_CONFIGURED", "Configure openAI_API_KEY to use LLM features");
    }

    let response: Response;
    try {
      response = await fetch(OPENAI_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.openAiApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: env.openAiChatModel,
          temperature: 0,
          ...(options.maxTokens ? { max_completion_tokens: options.maxTokens } : {}),
          ...(options.json ? { response_format: { type: "json_object" } } : {}),
          messages
        })
      });
    } catch {
      throw new AppError(502, "LLM_PROVIDER_ERROR", "LLM provider request failed");
    }
    if (!response.ok) {
      throw new AppError(502, "LLM_PROVIDER_ERROR", `LLM provider returned ${response.status}`);
    }

    const body = (await response.json().catch(() => null)) as
      { choices?: Array<{ message?: { content?: string } }> } | null;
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
