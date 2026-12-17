import { useEffect, useState } from "react";
import { checkSearchReadiness } from "../../../lib/api/search.api";

type ReadinessState = "checking" | "ready" | "unavailable";

export function PipelineReadiness() {
  const [state, setState] = useState<ReadinessState>("checking");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    checkSearchReadiness().then(
      (result) => { if (active) setState(result.ready ? "ready" : "unavailable"); },
      () => { if (active) setState("unavailable"); }
    );
    return () => { active = false; };
  }, [attempt]);

  return (
    <div className="pipeline-readiness" role="status" aria-live="polite">
      <p>Search runs the backend pipeline and returns ranked results with individual fit summaries.</p>
      <details>
        <summary>Pipeline limits</summary>
        <p>Candidate pool: 1–100 per search. Re-ranking: up to 50 candidates, top 1–20.</p>
        <p>Pipeline keyword/vector limits: 1–100 each; re-rank/final limits: 1–20 each. Final cannot exceed re-rank.</p>
        <p>Defaults: 20 keyword, 20 vector, 10 re-rank, 5 final. Hybrid weights do not apply.</p>
      </details>
      {state === "checking" && <p>Checking retrieval readiness...</p>}
      {state === "ready" && <p>Retrieval readiness check passed. AI provider and search execution are not verified.</p>}
      {state === "unavailable" && (
        <>
          <p>Retrieval is unavailable. Check backend access, configuration and resume embeddings, then retry.</p>
          <button type="button" onClick={() => { setState("checking"); setAttempt((value) => value + 1); }}>
            Retry readiness check
          </button>
        </>
      )}
    </div>
  );
}
