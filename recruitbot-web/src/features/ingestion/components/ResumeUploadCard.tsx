import { UploadDropzone } from "./UploadDropzone";
import { UploadButton } from "./UploadButton";
import { UploadProgress } from "./UploadProgress";
import { UploadResult } from "./UploadResult";
import { ingestResume } from "../services/ingestion.api";
import { validateResumeFile, VALIDATION_MESSAGES } from "../services/fileValidation";
import { describeIngestionError } from "../services/ingestionErrors";
import type { ResumeIngestionError } from "../types/ingestion.types";
import { useIngestionStore } from "../stores/ingestion.store";

export function ResumeUploadCard() {
  const {
    selectedFile,
    isUploading,
    successResult,
    error,
    setSelectedFile,
    startUpload,
    setUploadSuccess,
    setUploadError,
    resetIngestion
  } = useIngestionStore();

  const validationError = (message: string): ResumeIngestionError => ({
    success: false,
    errorCode: "VALIDATION_ERROR",
    message
  });

  const handleFileSelected = (file: File | null) => {
    setSelectedFile(file);
    if (!file) {
      return;
    }
    const message = validateResumeFile(file);
    if (message) {
      setSelectedFile(null);
      setUploadError(validationError(message));
      return;
    }
  };

  const handleUpload = async () => {
    const current = useIngestionStore.getState();
    if (current.isUploading || current.successResult) {
      return;
    }
    const file = current.selectedFile;
    const message = validateResumeFile(file);
    if (!file || message) {
      setUploadError(validationError(message ?? VALIDATION_MESSAGES.noFile));
      return;
    }
    startUpload();

    try {
      const result = await ingestResume(file);
      setUploadSuccess(result);
    } catch (error) {
      const apiError = error as ResumeIngestionError;
      setUploadError(apiError);
    }
  };

  const status = isUploading
    ? "uploading"
    : successResult
      ? "success"
      : error?.errorCode === "VALIDATION_ERROR" || error?.errorCode === "DUPLICATE_RESUME"
        ? "invalid"
        : error
          ? "error"
          : selectedFile
            ? "ready"
            : "idle";

  const describedError = error ? describeIngestionError(error) : null;

  return (
    <section className="resume-upload-card" aria-labelledby="resume-ingestion-heading">
      <header className="card-header">
        <div>
          <p className="eyebrow">RecruitBot</p>
          <h1 id="resume-ingestion-heading">Resume ingestion</h1>
          <p className="ingestion-intro">Add one resume to your candidate workspace.</p>
        </div>
        <span className="step-badge">1 of 1</span>
      </header>

      {successResult ? (
        <UploadResult fileName={selectedFile?.name} onUploadAnother={resetIngestion} />
      ) : (
        <>
          <UploadDropzone
            selectedFile={selectedFile}
            disabled={isUploading}
            validationMessage={status === "invalid" ? describedError?.detail : undefined}
            onFileSelected={handleFileSelected}
          />

          <div className="browse-row">
            <span id="pdf-upload-limits">PDF only · maximum 5 MB · one resume</span>
            <button
              className="browse-button"
              type="button"
              disabled={isUploading}
              onClick={() => document.querySelector<HTMLInputElement>(".file-input")?.click()}
            >
              Browse / Select PDF
            </button>
          </div>

          <UploadButton
            disabled={isUploading}
            isUploading={isUploading}
            onClick={handleUpload}
          />

          {status === "error" && (
            <div className="error-actions">
              <button className="browse-button" type="button" onClick={handleUpload}>
                Retry
              </button>
              <button
                className="browse-button"
                type="button"
                onClick={() => {
                  setSelectedFile(null);
                  document.querySelector<HTMLInputElement>(".file-input")?.click();
                }}
              >
                Choose Another File
              </button>
            </div>
          )}
        </>
      )}
      <UploadProgress
        selectedFile={selectedFile}
        status={status}
        errorMessage={describedError?.detail}
        errorTitle={describedError?.title}
        failedStageIndex={describedError?.stageIndex}
      />
    </section>
  );
}
