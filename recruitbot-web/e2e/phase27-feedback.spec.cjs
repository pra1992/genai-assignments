const { test, expect } = require("@playwright/test");

const requestId = "synthetic-bm25-request";
const resumeId = "111111111111111111111111";

test("standard search failure announces a request ID and retries the same search manually", async ({ page }) => {
  const requests = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:4179") return route.continue();
    if (url.origin !== "http://127.0.0.1:4178") return route.abort();
    if (url.pathname === "/v1/search/readiness") {
      return route.fulfill({ json: { ready: true, collection: "synthetic", resumeCount: 1, resumesWithEmbedding: 1, embeddingModel: "synthetic", embeddingDimension: 3 } });
    }
    if (url.pathname === "/v1/search/bm25") {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) return route.fulfill({ status: 503, json: { message: "Synthetic failure", requestId } });
      return route.fulfill({ json: { mode: "bm25", count: 1, results: [{ resumeId, name: "Synthetic candidate", role: "Engineer", score: 2, matchedSkills: ["Python"] }] } });
    }
    return route.abort();
  });

  await page.goto("/");
  await page.getByRole("button", { name: /BM25 Keyword/ }).click();
  const input = page.getByRole("textbox", { name: "Search candidates" });
  await input.fill("Python developer");
  await input.press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("BM25 keyword search failed");
  await expect(alert).toContainText(`Request ID: ${requestId}`);
  await expect(alert.getByRole("button", { name: "Retry search" })).toBeVisible();
  expect(requests).toHaveLength(1);

  await alert.getByRole("button", { name: "Retry search" }).click();
  await expect(page.locator(".results-list > p[role='status']")).toContainText("Found 1 candidate");
  await expect(page.getByRole("button", { name: /Synthetic candidate/ })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0].query).toBe("Python developer");
});

test("degraded pipeline results warn once and empty success is announced distinctly", async ({ page }) => {
  let pipelineResponse = {
    requestId: "synthetic-pipeline-request",
    query: "Selenium",
    results: [{
      rank: 1, resumeId, name: "Synthetic candidate", role: "Engineer", company: "Example",
      totalExperience: 3, skills: ["Selenium"], sources: ["bm25"], summary: "",
      skillMentions: { requested: ["Selenium"], found: ["Selenium"], textAvailable: true }
    }],
    degraded: true, vectorFallback: true, bm25Fallback: false,
    warnings: ["LLM_RERANK_FAILED", "SUMMARIZATION_FAILED", "INTERNAL_TEST_CODE"],
    timings: { bm25Ms: 1, embeddingMs: 1, vectorMs: 1, rerankMs: 1, summarizeMs: 1, totalMs: 5 }
  };
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:4179") return route.continue();
    if (url.origin !== "http://127.0.0.1:4178") return route.abort();
    if (url.pathname === "/v1/search/readiness") {
      return route.fulfill({ json: { ready: true, collection: "synthetic", resumeCount: 1, resumesWithEmbedding: 1, embeddingModel: "synthetic", embeddingDimension: 3 } });
    }
    if (url.pathname === "/v1/search") return route.fulfill({ json: pipelineResponse });
    return route.abort();
  });

  await page.goto("/");
  await page.getByRole("button", { name: /Candidate pipeline/ }).click();
  const input = page.getByRole("textbox", { name: "Search candidates" });
  await input.fill("Selenium");
  await input.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Returned 1 resume record" })).toBeVisible();
  const warning = page.getByRole("status").filter({ hasText: "Search returned degraded results." });
  await expect(warning).toContainText("Vector retrieval failed");
  await expect(warning).toContainText("AI re-ranking failed");
  await expect(warning).not.toContainText("INTERNAL_TEST_CODE");
  await expect(page.getByText("Summary unavailable.")).toBeVisible();

  pipelineResponse = { ...pipelineResponse, results: [], degraded: false, vectorFallback: false, warnings: [] };
  await input.fill("No match query");
  await input.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "No candidates found." })).toBeVisible();
});
