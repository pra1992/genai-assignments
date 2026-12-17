import { useRef, useState } from "react";
import { motion } from "framer-motion";
import { CandidateModal } from "../candidate/CandidateModal";
import type { RetrievalMode, SearchGroup } from "../../../types/search.types";

const labels = { vector: "Vector Search", bm25: "BM25 Keyword", hybrid: "Hybrid" } as const;

export function ResultsList({ groups, mode, duration }: { groups: SearchGroup[]; mode: RetrievalMode; duration: number }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const total = groups.reduce((count, group) => count + group.results.length, 0);

  return (
    <div className="results-list">
      <p role={total > 0 ? "status" : undefined}>
        {mode === "hybrid" ? "Separate search results" : `Found ${total} candidate${total === 1 ? "" : "s"}`} · {labels[mode]} · {Math.round(duration)} ms
      </p>
      {total === 0 && <p className="feedback-empty" role="status">No candidates found. Try another query.</p>}
      {groups.map((group) => (
        <section key={group.mode} aria-label={`${labels[group.mode]} results`}>
          {mode === "hybrid" && <h3>{labels[group.mode]} ({group.results.length})</h3>}
          {group.results.map((result, index) => (
            <motion.button
              key={result.resumeId}
              type="button"
              className="candidate-result"
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                setSelectedId(result.resumeId);
              }}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.06 }}
            >
              <span className="candidate-rank">#{index + 1}</span>
              <span className="candidate-details">
                <strong>{result.name || "Name unavailable"}</strong>
                <small>Role: {result.role?.trim() || "Unavailable"}</small>
                {result.matchedSkills && result.matchedSkills.length > 0 && (
                  <small>Matched skills: {result.matchedSkills.slice(0, 3).join(", ")}{result.matchedSkills.length > 3 ? ` +${result.matchedSkills.length - 3}` : ""}</small>
                )}
              </span>
              <span className={`chat-mode chat-mode-${group.mode}`}>{group.mode === "vector" ? "Similarity" : "BM25"}: {result.score.toFixed(3)}</span>
            </motion.button>
          ))}
        </section>
      ))}
      {selectedId && <CandidateModal key={selectedId} id={selectedId} returnFocus={returnFocus.current} onClose={() => setSelectedId(null)} />}
    </div>
  );
}
