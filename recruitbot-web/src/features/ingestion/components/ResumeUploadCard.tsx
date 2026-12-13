import { UploadDropzone } from "./UploadDropzone";
import { UploadButton } from "./UploadButton";
import { UploadProgress } from "./UploadProgress";
import { UploadResult } from "./UploadResult";
import { ingestResume } from "../services/ingestion.api";
import { getFileFingerprint } from "../services/fileFingerprint";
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
    markIngested,
    resetIngestion
  } = useIngestionStore();

  const duplicateError: ResumeIngestionError = {
    success: false,
    errorCode: "DUPLICATE_RESUME",
    message: "This resume has already been ingested"
  };

  const validationError = (message: string): ResumeIngestionError => ({
    success: false,
    errorCode: "VALIDATION_ERROR",
    message
  });

  const handleFileSelected = async (file: File | null) => {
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
    const fingerprint = await getFileFingerprint(file);
    const current = useIngestionStore.getState();
    if (current.selectedFile === file && current.ingestedFingerprints.includes(fingerprint)) {
      setUploadError(duplicateError);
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
    const fingerprint = await getFileFingerprint(file);
    if (useIngestionStore.getState().ingestedFingerprints.includes(fingerprint)) {
      setUploadError(duplicateError);
      return;
    }

    startUpload();

    try {
      const result = await ingestResume(file);
      markIngested(fingerprint);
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
            onFileSelected={handleFileSelected}
          />

          <div className="browse-row">
            <span>{selectedFile ? "PDF selected" : "PDF only · one resume"}</span>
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
            disabled={isUploading || error?.errorCode === "DUPLICATE_RESUME"}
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
        successMessage={successResult?.message}
        errorMessage={describedError?.detail}
        errorTitle={describedError?.title}
        failedStageIndex={describedError?.stageIndex}
      />
    </section>
  );
}
