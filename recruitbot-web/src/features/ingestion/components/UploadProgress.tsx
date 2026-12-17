interface UploadProgressProps {
  selectedFile: File | null;
  status: "idle" | "ready" | "uploading" | "success" | "error" | "invalid";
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

const STAGE_LABEL: Record<StageState, string> = {
  pending: "Not confirmed",
  active: "In progress",
  done: "Complete",
  error: "Failed"
};

export function UploadProgress({
  selectedFile,
  status,
  errorMessage,
  errorTitle,
  failedStageIndex
}: UploadProgressProps) {
  return (
    <section className="progress-area" aria-label="Ingestion progress">
      <div className="progress-heading">
        <h2>Ingestion status</h2>
        <p>Stages are confirmed when the server responds.</p>
      </div>
      <ol className="progress-stages" aria-label="Ingestion stages">
        {INGESTION_STAGES.map((label, index) => {
          const state = getStageState(index, status, failedStageIndex);
          return (
            <li key={label} className={`progress-stage stage-${state}`}>
              <span className="stage-icon" aria-hidden="true">{STAGE_ICON[state]}</span>
              <span>{label}</span>
              <span className="stage-label">{STAGE_LABEL[state]}</span>
            </li>
          );
        })}
      </ol>
      <div className="progress-message">
        {!selectedFile && status !== "invalid" && <span>No file selected</span>}
        {status === "ready" && (
          <span className="ready-status" role="status">
            <span aria-hidden="true">●</span> Ready to upload
          </span>
        )}
        {status === "uploading" && (
          <span className="uploading-status" role="status">Uploading / Processing...</span>
        )}
        {status === "error" && (
          <span className="error-status" role="alert">
            <strong>Upload failed</strong>
            <br />
            {errorTitle && errorTitle !== "Upload failed" ? `${errorTitle}: ` : ""}
            {errorMessage}
          </span>
        )}
      </div>
    </section>
  );
}
