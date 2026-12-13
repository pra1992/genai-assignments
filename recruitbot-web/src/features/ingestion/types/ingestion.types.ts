export interface ResumeIngestionSuccess {
  success: true;
  message: string;
  requestId: string;
  resumeId: string;
  data: unknown;
  timings?: unknown;
}

export interface ResumeIngestionError {
  success: false;
  requestId?: string;
  errorCode?: string;
  message: string;
}
