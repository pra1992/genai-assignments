import axios from "axios";
import type {
  ResumeIngestionError,
  ResumeIngestionSuccess
} from "../types/ingestion.types";

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/v1").replace(/\/$/, "");

export async function ingestResume(
  file: File
): Promise<ResumeIngestionSuccess> {
  const formData = new FormData();
  formData.append("file", file);

  try {
    const response = await axios.post<ResumeIngestionSuccess>(
      `${apiBaseUrl}/resume/inject`,
      formData,
      {
        headers: {
          "Content-Type": "multipart/form-data"
        }
      }
    );
    return response.data;
  } catch (error) {
    if (axios.isAxiosError<ResumeIngestionError>(error)) {
      if (error.response) {
        const data: unknown = error.response.data;
        if (data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string") {
          throw data as ResumeIngestionError;
        }
        throw {
          success: false,
          message: `Server responded with status ${error.response.status}`,
          errorCode: "HTTP_ERROR"
        } satisfies ResumeIngestionError;
      }
      throw {
        success: false,
        message: "Unable to reach the server. Check that the backend is running.",
        errorCode: "NETWORK_ERROR"
      } satisfies ResumeIngestionError;
    }
    throw {
      success: false,
      message: "Unexpected error while uploading the resume",
      errorCode: "UNEXPECTED_ERROR"
    } satisfies ResumeIngestionError;
  }
}
