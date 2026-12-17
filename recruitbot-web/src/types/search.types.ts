export type SearchMode = "vector" | "bm25" | "hybrid" | "pipeline";
export type RetrievalMode = Exclude<SearchMode, "pipeline">;
export type {
  CandidatePoolResponse, RerankResponse, SummaryResponse, PipelineResponse, PipelineOptions
} from "../lib/api/pipeline.contracts";

export interface SearchResult {
  resumeId: string;
  name: string | null;
  role: string | null;
  score: number;
  matchedSkills?: string[];
}

export interface SearchGroup {
  mode: "bm25" | "vector";
  results: SearchResult[];
}
