import { summarizeCandidate } from "./search.api";
import type { CandidatePoolResponse } from "./pipeline.contracts";

type Candidate = CandidatePoolResponse["candidates"][number];
export type SummaryState =
  | { status: "queued" | "loading" | "unavailable" | "error" }
  | { status: "success"; text: string };

export function createSummaryQueue(query: string, update: (id: string, state: SummaryState) => void) {
  const controller = new AbortController();
  const pending: Candidate[] = [];
  const activeIds = new Set<string>();
  let running = 0;
  let stopped = false;

  function pump() {
    while (!stopped && running < 2 && pending.length > 0) {
      const candidate = pending.shift();
      if (!candidate) break;
      running += 1;
      update(candidate.resumeId, { status: "loading" });
      void summarizeCandidate({ query, candidate, style: "short" }, controller.signal)
        .then((response) => {
          if (response.resumeId !== candidate.resumeId || !response.summary.trim()) {
            throw new Error("Summary response is empty or has a different resume ID.");
          }
          if (!stopped) update(candidate.resumeId, { status: "success", text: response.summary.trim() });
        })
        .catch(() => {
          if (!stopped) update(candidate.resumeId, { status: "error" });
        })
        .finally(() => {
          running -= 1;
          activeIds.delete(candidate.resumeId);
          pump();
        });
    }
  }

  return {
    enqueue(candidate: Candidate) {
      if (stopped || activeIds.has(candidate.resumeId)) return;
      if (!candidate.snippet.trim()) {
        update(candidate.resumeId, { status: "unavailable" });
        return;
      }
      activeIds.add(candidate.resumeId);
      pending.push(candidate);
      update(candidate.resumeId, { status: "queued" });
      pump();
    },
    stop() {
      stopped = true;
      pending.length = 0;
      controller.abort();
    }
  };
}
