import axios from "axios";
import toast from "react-hot-toast";
import { apiConfig } from "../../config/api.config";

export const apiClient = axios.create(apiConfig);

apiClient.interceptors.request.use((config) => {
  if (globalThis.crypto?.randomUUID) {
    config.headers.set("X-Request-ID", globalThis.crypto.randomUUID());
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isCancel(error)) {
      return Promise.reject(error);
    }
    let message = "An unexpected error occurred.";
    if (axios.isAxiosError(error)) {
      if (error.response) {
        const data: unknown = error.response.data;
        if (typeof data === "object" && data !== null && "message" in data && typeof data.message === "string") {
          message = data.message;
        } else {
          message = `Server responded with status ${error.response.status}.`;
        }
      } else if (error.request) {
        message = "Network error. Check your connection.";
      } else {
        message = error.message;
      }
    }
    toast.error(message);
    return Promise.reject(error);
  }
);
