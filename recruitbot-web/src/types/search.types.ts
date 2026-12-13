export type SearchMode = "vector" | "bm25" | "hybrid";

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
