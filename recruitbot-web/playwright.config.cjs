const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://127.0.0.1:4179", browserName: "chromium" },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4179 --strictPort",
    url: "http://127.0.0.1:4179",
    reuseExistingServer: false,
    env: { ...process.env, VITE_API_BASE_URL: "http://127.0.0.1:4178/v1" }
  }
});
