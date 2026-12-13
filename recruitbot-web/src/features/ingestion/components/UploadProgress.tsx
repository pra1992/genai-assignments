interface UploadProgressProps {
  selectedFile: File | null;
  status: "idle" | "ready" | "uploading" | "success" | "error" | "invalid";
  successMessage?: string;
  errorMessage?: string;
  errorTitle?: string;
  failedStageIndex?: number;
}

type StageState = "pending" | "active" | "done" | "error";

export const INGESTION_STAGES = [
  "Resume Upload",
  "PDF Processing",
  "Resume Parsing",
  "Embedding Generation",
  "MongoDB ingestion",
  "Completed"
] as const;

// The endpoint returns only a final response, so stages are confirmed all at once on success.
export function getStageState(
  index: number,
  status: UploadProgressProps["status"],
  failedStageIndex = 0
): StageState {
  if (status === "success") {
    return "done";
  }
  if (status === "uploading") {
    return index === 0 ? "active" : "pending";
  }
  if (status === "error") {
    return index === failedStageIndex ? "error" : "pending";
  }
  return "pending";
}

const STAGE_ICON: Record<StageState, string> = {
  pending: "○",
  active: "●",
  done: "✓",
  error: "✕"
};

export function UploadProgress({
  selectedFile,
  status,
  successMessage,
  errorMessage,
  errorTitle,
  failedStageIndex
}: UploadProgressProps) {
  return (
    <section className="progress-area" aria-live="polite">
      <ol className="progress-stages">
        {INGESTION_STAGES.map((label, index) => {
          const state = getStageState(index, status, failedStageIndex);
          return (
            <li key={label} className={`progress-stage stage-${state}`}>
              <span className="stage-icon" aria-hidden="true">{STAGE_ICON[state]}</span>
              <span>{label}</span>
            </li>
          );
        })}
      </ol>
      <div className="progress-message">
        {!selectedFile && status !== "invalid" && <span>No file selected</span>}
        {status === "ready" && (
          <span className="ready-status">
            <span aria-hidden="true">●</span> Ready to upload
          </span>
        )}
        {status === "uploading" && (
          <span className="uploading-status">Uploading / Processing...</span>
        )}
        {status === "success" && <span className="success-status">{successMessage}</span>}
        {status === "error" && (
          <span className="error-status">
            <strong>Upload failed</strong>
            <br />
            {errorTitle && errorTitle !== "Upload failed" ? `${errorTitle}: ` : ""}
            {errorMessage}
          </span>
        )}
        {status === "invalid" && <span className="error-status">{errorMessage}</span>}
      </div>
    </section>
  );
}
