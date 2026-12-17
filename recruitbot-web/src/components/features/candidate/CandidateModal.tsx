import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../ui/dialog";
import { getCandidate } from "../../../lib/api/candidate.api";
import type { CandidateProfile } from "../../../types/candidate.types";

type ProfileState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "success"; profile: CandidateProfile };

export function CandidateModal({ id, onClose, returnFocus }: {
  id: string | null;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
}) {
  const [state, setState] = useState<ProfileState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    getCandidate(id, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setState({ status: "success", profile });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    );
    return () => controller.abort();
  }, [id, attempt]);

  const profile = state.status === "success" ? state.profile : null;
  return (
    <Dialog open={id !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="candidate-modal" onCloseAutoFocus={(event) => {
        if (returnFocus?.isConnected) {
          event.preventDefault();
          returnFocus.focus();
        }
      }}>
        <DialogHeader>
          <DialogTitle>{profile?.name || "Candidate profile"}</DialogTitle>
          <DialogDescription>
            {profile ? [profile.role, profile.company].filter(Boolean).join(" · ") || "Stored candidate details" : state.status === "error" ? "Candidate details unavailable" : "Loading candidate details"}
          </DialogDescription>
        </DialogHeader>
        {state.status === "loading" && <p className="feedback-loading" role="status">Loading candidate profile...</p>}
        {state.status === "error" && (
          <div className="feedback-error" role="alert">
            <p>Failed to load candidate profile.</p>
            <button type="button" className="candidate-retry" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
          </div>
        )}
        {profile && (
          <div className="candidate-profile">
            {(profile.email || profile.phone || profile.location) && (
              <section>
                <h3>Contact</h3>
                {profile.email && <p>{profile.email}</p>}
                {profile.phone && <p>{profile.phone}</p>}
                {profile.location && <p>{profile.location}</p>}
              </section>
            )}
            {profile.skills.length > 0 && (
              <section>
                <h3>Listed skills</h3>
                <div className="candidate-skills">{profile.skills.map((skill, index) => <span key={`${skill}-${index}`}>{skill}</span>)}</div>
                <small className="candidate-skill-warning">Listed skills indicate mentions in the resume. They do not verify proficiency or experience level.</small>
              </section>
            )}
            {(profile.totalExperience !== null || profile.relevantExperience !== null || profile.experienceSummary || profile.jobTitles.length > 0) && (
              <section>
                <h3>Experience</h3>
                {profile.totalExperience !== null && <p>Total: {profile.totalExperience} years</p>}
                {profile.relevantExperience !== null && <p>Relevant: {profile.relevantExperience} years</p>}
                {profile.jobTitles.length > 0 && <p>{profile.jobTitles.join(" · ")}</p>}
                {profile.experienceSummary && <p className="candidate-summary">{profile.experienceSummary}</p>}
              </section>
            )}
            {profile.education && <section><h3>Education</h3><p className="candidate-summary">{profile.education}</p></section>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
