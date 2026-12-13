import { apiClient } from "./client";
import type { SearchGroup, SearchMode, SearchResult } from "../../types/search.types";

interface BackendResult {
  resumeId: string;
  name: string | null;
  role: string | null;
  score: number;
  matchedSkills?: string[];
}

interface VectorResult {
  resumeId: string;
  name: string | null;
  role: string | null;
  vectorScore: number;
}

interface SingleResponse {
  results: BackendResult[];
}

interface VectorResponse {
  results: VectorResult[];
}

interface HybridResponse {
  bm25: BackendResult[];
  vector: BackendResult[];
}

export async function searchResumes(query: string, mode: SearchMode, topK: number): Promise<SearchGroup[]> {
  const body = { query, topK };
  if (mode === "hybrid") {
    const { data } = await apiClient.post<HybridResponse>("/search/hybrid", body);
    return [{ mode: "bm25", results: data.bm25 }, { mode: "vector", results: data.vector }];
  }
  if (mode === "bm25") {
    const { data } = await apiClient.post<SingleResponse>("/search/bm25", body);
    return [{ mode, results: data.results }];
  }
  const { data } = await apiClient.post<VectorResponse>("/search/vector", body);
  const results: SearchResult[] = data.results.map(({ vectorScore, ...candidate }) => ({
    ...candidate,
    score: vectorScore
  }));
  return [{ mode, results }];
}
