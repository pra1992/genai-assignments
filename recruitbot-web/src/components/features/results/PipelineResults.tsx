import { useRef, useState } from "react";
import { CandidateModal } from "../candidate/CandidateModal";
import { deduplicateResumes } from "../../../lib/api/deduplicate-resumes";
import type { PipelineResponse } from "../../../lib/api/pipeline.contracts";

const warningMessages = new Map([
  ["BM25_SEARCH_FAILED", "Keyword retrieval failed; results may be incomplete."],
  ["VECTOR_SEARCH_FAILED", "Vector retrieval failed; results may be incomplete."],
  ["LLM_RERANK_FAILED", "AI re-ranking failed. Results use fallback ranking and may be less relevant."],
  ["SUMMARIZATION_FAILED", "Some summaries could not be generated."]
]);

function displayField(value: string, label: string) {
  const text = value.trim();
  return !text || ["unknown", "not specified"].includes(text.toLowerCase()) ? `${label} unavailable` : text;
}

export function PipelineResults({ response, query }: { response: PipelineResponse; query: string }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const unique = deduplicateResumes(response.results);
  const warnings = new Set(response.warnings);
  if (response.bm25Fallback) warnings.add("BM25_SEARCH_FAILED");
  if (response.vectorFallback) warnings.add("VECTOR_SEARCH_FAILED");
  const degraded = response.degraded || warnings.size > 0;

  return (
    <div className="results-list">
      <p><strong>Candidate pipeline</strong> · Query: {query}</p>
      <p role={unique.records.length > 0 ? "status" : undefined}>{unique.removed > 0
        ? `Returned ${response.results.length} entries: ${unique.records.length} unique resume records`
        : `Returned ${unique.records.length} resume ${unique.records.length === 1 ? "record" : "records"}`} · {response.timings.totalMs} ms</p>
      {unique.removed > 0 && <p className="feedback-error" role="alert">Unexpected repeated resume IDs were removed from the displayed results.</p>}
      {degraded && (
        <div className="feedback-warning" role="status">
          <strong>Search returned degraded results.</strong>
          {warnings.size === 0 && <p>Some search capabilities may be unavailable.</p>}
          {[...warnings].map((warning) => (
            <p key={warning}>{warningMessages.get(warning) ?? "An additional issue may affect these results. Use the request ID below if you need support."}</p>
          ))}
        </div>
      )}
      {unique.records.length === 0 && <p className="feedback-empty" role="status">No candidates found. Try a broader role or different skills.</p>}
      <section aria-label="Candidate results">
        {unique.records.map((candidate) => (
          <article key={candidate.resumeId} className="pipeline-candidate">
            <button type="button" className="candidate-result" onClick={(event) => {
              returnFocus.current = event.currentTarget;
              setSelectedId(candidate.resumeId);
            }}>
              <span className="candidate-rank">#{candidate.rank}</span>
              <span className="candidate-details">
                <strong>{displayField(candidate.name, "Name")}</strong>
                <small>Role: {displayField(candidate.role, "Role")}</small>
                <small>Company: {displayField(candidate.company, "Company")}</small>
                <small>{candidate.totalExperience === 0
                  ? "Experience not specified or zero"
                  : candidate.totalExperience > 0
                    ? `Experience: ${candidate.totalExperience} years`
                    : "Experience unavailable"}</small>
                <small>Listed skills: {candidate.skills.filter((skill) => skill.trim()).join(", ") || "Unavailable"}</small>
                {candidate.skillMentions && <small>{candidate.skillMentions.textAvailable
                  ? `Requested skill mentions in resume: ${candidate.skillMentions.found.join(", ") || "None found"} (requested: ${candidate.skillMentions.requested.join(", ")}). Mentions do not verify proficiency.`
                  : "Requested skill mentions unavailable: resume text is missing."}</small>}
                <small>Retrieval sources: {candidate.sources.length
                  ? candidate.sources.map((source) => source === "bm25" ? "BM25" : "Vector").join(", ")
                  : "Unavailable"}</small>
              </span>
            </button>
            <div className="pipeline-summary">
              <strong>AI-generated fit summary — verify against the resume</strong>
              <p>{candidate.summary.trim() || "Summary unavailable."}</p>
            </div>
          </article>
        ))}
      </section>
      <p>Request ID: {response.requestId}</p>
      {selectedId && <CandidateModal key={selectedId} id={selectedId} returnFocus={returnFocus.current} onClose={() => setSelectedId(null)} />}
    </div>
  );
}
