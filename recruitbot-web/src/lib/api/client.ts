import axios from "axios";
import { apiConfig } from "../../config/api.config";

export const apiClient = axios.create(apiConfig);

apiClient.interceptors.request.use((config) => {
  if (globalThis.crypto?.randomUUID) {
    config.headers.set("X-Request-ID", globalThis.crypto.randomUUID());
  }
  return config;
});

apiClient.interceptors.response.use((response) => response);
