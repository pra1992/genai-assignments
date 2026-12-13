export const apiConfig = {
  baseURL: (import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/v1").replace(/\/$/, ""),
  timeout: 30000
};
