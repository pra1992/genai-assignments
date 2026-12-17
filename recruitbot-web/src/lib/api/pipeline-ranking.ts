import { rerankCandidates } from "./search.api";
import type { CandidatePoolResponse } from "./pipeline.contracts";

type PoolCandidate = CandidatePoolResponse["candidates"][number];
export type RankedPoolCandidate = PoolCandidate & { rank: number; reason: string };

export async function rankCandidatePool(query: string, candidates: PoolCandidate[], limit: number): Promise<RankedPoolCandidate[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new Error("Re-ranking limit must be between 1 and 20.");
  }
  const selected = candidates.slice(0, limit);
  if (selected.length === 0) return [];
  const byId = new Map(selected.map((candidate) => [candidate.resumeId, candidate]));
  if (byId.size !== selected.length) throw new Error("Candidate pool contains repeated resume IDs.");

  const response = await rerankCandidates({ query, candidates: selected, topK: selected.length });
  const seenIds = new Set<string>();
  const seenRanks = new Set<number>();
  const ranked = response.results.map((item) => {
    const candidate = byId.get(item.resumeId);
    if (!candidate || seenIds.has(item.resumeId) || seenRanks.has(item.rank) ||
        item.rank < 1 || item.rank > selected.length) {
      throw new Error("Re-ranking returned an invalid candidate or rank.");
    }
    seenIds.add(item.resumeId);
    seenRanks.add(item.rank);
    return { ...candidate, rank: item.rank, reason: item.reason };
  });
  if (ranked.length !== selected.length) throw new Error("Re-ranking returned incomplete results.");
  return ranked.sort((a, b) => a.rank - b.rank);
}
