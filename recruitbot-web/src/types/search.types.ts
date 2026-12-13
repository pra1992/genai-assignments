export type SearchMode = "vector" | "bm25" | "hybrid";

export interface SearchResult {
  rank: number;
  resumeId: string;
  name: string;
  role: string;
  company: string;
  totalExperience: number;
  skills: string[];
  sources: ("bm25" | "vector")[];
  summary: string;
}
