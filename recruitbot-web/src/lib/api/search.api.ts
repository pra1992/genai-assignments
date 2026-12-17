import { apiClient } from "./client";
import type { RetrievalMode, SearchGroup, SearchResult } from "../../types/search.types";
import {
  candidatePoolRequestSchema, candidatePoolSchema, pipelineOptionsSchema, pipelineSchema,
  readinessSchema, rerankRequestSchema, rerankSchema, summaryRequestSchema, summarySchema
} from "./pipeline.contracts";
import type { CandidatePoolRequest, PipelineOptions, RerankRequest, SummaryRequest } from "./pipeline.contracts";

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

export async function searchResumes(query: string, mode: RetrievalMode, topK: number, signal?: AbortSignal): Promise<SearchGroup[]> {
  const body = { query, topK };
  if (mode === "hybrid") {
    const { data } = await apiClient.post<HybridResponse>("/search/hybrid", body, { signal });
    return [{ mode: "bm25", results: data.bm25 }, { mode: "vector", results: data.vector }];
  }

  if (mode === "bm25") {
    const { data } = await apiClient.post<SingleResponse>("/search/bm25", body, { signal });
    return [{ mode, results: data.results }];
  }
  const { data } = await apiClient.post<VectorResponse>("/search/vector", body, { signal });
  const results: SearchResult[] = data.results.map(({ vectorScore, ...candidate }) => ({
    ...candidate,
    score: vectorScore
  }));
  return [{ mode, results }];
}

export async function checkSearchReadiness() {
  const { data } = await apiClient.get<unknown>("/search/readiness");
  return readinessSchema.parse(data);
}

export async function getCandidatePool(request: CandidatePoolRequest) {
  const { data } = await apiClient.post<unknown>("/search/candidates", candidatePoolRequestSchema.parse(request));
  return candidatePoolSchema.parse(data);
}

export async function rerankCandidates(request: RerankRequest) {
  const { data } = await apiClient.post<unknown>("/search/rerank", rerankRequestSchema.parse(request));
  return rerankSchema.parse(data);
}

export async function summarizeCandidate(request: SummaryRequest, signal?: AbortSignal) {
  const { data } = await apiClient.post<unknown>("/search/summarize", summaryRequestSchema.parse(request), { signal });
  return summarySchema.parse(data);
}

export async function searchPipeline(query: string, options: PipelineOptions, signal?: AbortSignal) {
  const validQuery = candidatePoolRequestSchema.shape.query.parse(query);
  const { data } = await apiClient.post<unknown>("/search", {
    query: validQuery,
    options: pipelineOptionsSchema.parse(options)
  }, { signal });
  const response = pipelineSchema.parse(data);
  if (response.bm25Fallback && response.vectorFallback) {
    throw new Error("Both retrieval strategies are unavailable.");
  }
  return response;
}
