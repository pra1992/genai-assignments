import { apiClient } from "./client";
import type { CandidateProfile } from "../../types/candidate.types";

export async function getCandidate(id: string, signal?: AbortSignal): Promise<CandidateProfile> {
  const { data } = await apiClient.get<CandidateProfile>(`/candidate/${encodeURIComponent(id)}`, { signal });
  return data;
}
