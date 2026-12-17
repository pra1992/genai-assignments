import { ObjectId } from "mongodb";

export interface RetrievedResume {
  _id: ObjectId;
  fileName?: string;
  rawText?: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  company?: string | null;
  role?: string | null;
  education?: string | null;
  totalExperience?: number | null;
  relevantExperience?: number | null;
  skills?: string[];
  jobTitles?: string[];
  experienceSummary?: string | null;
  embedding?: number[];
  embeddingModel?: string;
  embeddingDimension?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface SearchFilters {
  minYearsExperience?: number;
}

export interface SearchCandidate {
  resumeId: string;
  name: string | null;
  role: string | null;
  skills?: string[];
  matchedSkills?: string[];
  resumeSkillMentions?: string[];
  snippet?: string;
  bm25Score?: number;
  vectorScore?: number;
  sources: ("bm25" | "vector")[];
}

export interface HybridSearchResult {
  bm25: SearchCandidate[];
  vector: SearchCandidate[];
  queryEmbedding: number[];
  timings: { bm25Ms: number; embeddingMs: number; vectorMs: number };
  bm25Failed?: boolean;
  vectorFailed?: boolean;
}

export interface CandidatePoolResult {
  candidates: SearchCandidate[];
  timings: HybridSearchResult["timings"];
  bm25Failed?: boolean;
  vectorFailed?: boolean;
}

export interface EndToEndOptions {
  bm25TopK?: number;
  vectorTopK?: number;
  rerankTopN?: number;
  finalTopK?: number;
  summarize?: boolean;
  summaryStyle?: "short" | "detailed";
}

export interface FinalSearchResult {
  rank: number;
  resumeId: string;
  name: string;
  role: string;
  company: string;
  totalExperience: number;
  skills: string[];
  sources: ("bm25" | "vector")[];
  summary: string;
  skillMentions?: {
    requested: string[];
    found: string[];
    textAvailable: boolean;
  };
}

export interface EndToEndResult {
  query: string;
  results: FinalSearchResult[];
  degraded: boolean;
  vectorFallback: boolean;
  bm25Fallback: boolean;
  warnings: string[];
  timings: {
    embeddingMs: number;
    bm25Ms: number;
    vectorMs: number;
    rerankMs: number;
    summarizeMs: number;
    totalMs: number;
  };
}

export interface Bm25Result {
  resumeId: string;
  name: string | null;
  role: string | null;
  score: number;
  matchedSkills: string[];
}
