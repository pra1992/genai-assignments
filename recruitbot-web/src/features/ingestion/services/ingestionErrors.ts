import type { ResumeIngestionError } from "../types/ingestion.types";

export interface DescribedIngestionError {
  title: string;
  detail: string;
  // Index into the progress stages where the failure maps; 0 = request never completed.
  stageIndex: number;
}

const CODE_MAP: Record<string, { title: string; stageIndex: number }> = {
  RESUME_EXTRACTION_FAILED: { title: "PDF extraction failed", stageIndex: 1 },
  RESUME_PARSE_FAILED: { title: "Resume parsing failed", stageIndex: 2 },
  EMBEDDING_FAILED: { title: "Embedding generation failed", stageIndex: 3 },
  OPENAI_API_KEY_NOT_CONFIGURED: { title: "Embedding generation failed", stageIndex: 3 },
  EMBEDDING_INPUT_REQUIRED: { title: "Embedding generation failed", stageIndex: 3 },
  DB_CONNECTION_FAILED: { title: "MongoDB ingestion failed", stageIndex: 4 },
  NETWORK_ERROR: { title: "Network error", stageIndex: 0 }
};

export function describeIngestionError(error: ResumeIngestionError): DescribedIngestionError {
  const mapped = error.errorCode ? CODE_MAP[error.errorCode] : undefined;
  return {
    title: mapped?.title ?? "Upload failed",
    detail: error.message || "Resume ingestion failed",
    stageIndex: mapped?.stageIndex ?? 0
  };
}
