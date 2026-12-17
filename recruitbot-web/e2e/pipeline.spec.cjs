const { test, expect } = require("@playwright/test");

const firstId = "111111111111111111111111";
const secondId = "222222222222222222222222";
const query = "Find Automation Engineers with Selenium and API Testing experience";
const candidate = (resumeId, rank, name) => ({
  resumeId, rank, name, role: "Automation Engineer", company: "Example Company",
  totalExperience: 5, skills: ["Selenium", "API Testing"], sources: ["bm25", "vector"],
  summary: `Synthetic fit summary for ${name}.`
});
const response = (overrides = {}) => ({
  requestId: "synthetic-request", query,
  results: [candidate(firstId, 1, "Candidate One"), candidate(secondId, 2, "Candidate Two")],
  degraded: false, vectorFallback: false, bm25Fallback: false, warnings: [],
  timings: { bm25Ms: 1, embeddingMs: 1, vectorMs: 1, rerankMs: 1, summarizeMs: 1, totalMs: 5 },
  ...overrides
});
const readiness = { ready: true, collection: "synthetic", resumeCount: 2, resumesWithEmbedding: 2, embeddingModel: "synthetic", embeddingDimension: 3 };
const profile = {
  resumeId: firstId, name: "Candidate One", role: "Automation Engineer", company: "Example Company",
  email: null, phone: null, location: null, education: null, totalExperience: 5,
  relevantExperience: null, skills: ["Selenium"], jobTitles: [], experienceSummary: null
};

async function initialize(page, searchHandler) {
  const calls = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:4179") return route.continue();
    if (url.origin !== "http://127.0.0.1:4178") return route.abort();
    calls.push({ path: url.pathname, method: route.request().method(), body: route.request().postDataJSON() });
    if (url.pathname === "/v1/search/readiness") return route.fulfill({ json: readiness });
    if (url.pathname === "/v1/search") return searchHandler(route, calls.filter((call) => call.path === "/v1/search").length);
    if (url.pathname === `/v1/candidate/${firstId}`) return route.fulfill({ json: profile });
    return route.fulfill({ status: 500, json: { message: "Unexpected test request" } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Candidate pipeline/ }).click();
  await expect(page.getByText(/Retrieval readiness check passed/)).toBeVisible();
  return calls;
}

async function search(page, text = query) {
  const input = page.getByRole("textbox", { name: "Search candidates" });
  await input.fill(text);
  await input.press("Enter");
}

test("single pipeline request displays ordered unique results, summaries and profile", async ({ page }) => {
  const calls = await initialize(page, (route) => route.fulfill({
    json: response({ results: [candidate(firstId, 1, "Candidate One"), candidate(firstId, 2, "Duplicate"), candidate(secondId, 3, "Candidate Two")] })
  }));
  await search(page);
  const results = page.getByRole("region", { name: "Candidate results" });
  await expect(results.locator("article")).toHaveCount(2);
  await expect(results.locator("article").nth(0)).toContainText("Candidate One");
  await expect(results.locator("article").nth(1)).toContainText("Candidate Two");
  await expect(results).toContainText("Synthetic fit summary for Candidate One.");
  await expect(page.getByText(/Unexpected repeated resume IDs/)).toBeVisible();
  await expect(page.getByText("Request ID: synthetic-request")).toBeVisible();
  const profileButton = results.getByRole("button", { name: /Candidate One/ });
  await profileButton.click();
  await expect(page.getByRole("dialog")).toContainText("Candidate One");
  await page.keyboard.press("Escape");
  await expect(profileButton).toBeFocused();
  const searches = calls.filter((call) => call.path === "/v1/search");
  expect(searches).toHaveLength(1);
  expect(searches[0].body.query).toBe(query);
  expect(searches[0].body.options.summarize).toBe(true);
  expect(calls.filter((call) => call.path !== "/v1/search/readiness").map((call) => call.path))
    .toEqual(["/v1/search", `/v1/candidate/${firstId}`]);
});

test("degraded search makes fallback and summary warnings visible", async ({ page }) => {
  await initialize(page, (route) => route.fulfill({ json: response({
    degraded: true, vectorFallback: true, warnings: ["LLM_RERANK_FAILED", "SUMMARIZATION_FAILED"]
  }) }));
  await search(page);
  await expect(page.getByText("Search returned degraded results.")).toBeVisible();
  await expect(page.getByText(/Vector retrieval failed/)).toBeVisible();
  await expect(page.getByText(/AI re-ranking failed/)).toBeVisible();
  await expect(page.getByText(/Some summaries could not be generated/)).toBeVisible();
});

test("invalid response shows an error and retry sends a new request", async ({ page }) => {
  const calls = await initialize(page, (route, count) => route.fulfill({ json: count === 1 ? { results: [] } : response({ results: [] }) }));
  await search(page);
  await expect(page.getByRole("alert")).toContainText("invalid data");
  await page.getByRole("button", { name: "Retry search" }).click();
  await expect(page.getByText("No candidates found. Try a broader role or different skills.")).toBeVisible();
  expect(calls.filter((call) => call.path === "/v1/search")).toHaveLength(2);
});

test("backend failure exposes its request ID and retry can recover", async ({ page }) => {
  await initialize(page, (route, count) => count === 1
    ? route.fulfill({ status: 503, json: { message: "Service unavailable", requestId: "synthetic-error-id" } })
    : route.fulfill({ json: response() }));
  await search(page);
  await expect(page.getByRole("alert")).toContainText("Request ID: synthetic-error-id");
  await page.getByRole("button", { name: "Retry search" }).click();
  await expect(page.getByText("Candidate One", { exact: true })).toBeVisible();
});

test("a network timeout offers retry", async ({ page }) => {
  await initialize(page, (route, count) => count === 1
    ? route.abort("timedout")
    : route.fulfill({ json: response() }));
  await search(page);
  await expect(page.getByRole("alert")).toContainText("timed out");
  await page.getByRole("button", { name: "Retry search" }).click();
  await expect(page.getByText("Candidate One", { exact: true })).toBeVisible();
});

test("a later search cancels a pending search without showing stale results", async ({ page }) => {
  let releaseFirst;
  const firstReceived = new Promise((resolve) => { releaseFirst = resolve; });
  let releaseResponse;
  const responseGate = new Promise((resolve) => { releaseResponse = resolve; });
  let markFinished;
  const firstFinished = new Promise((resolve) => { markFinished = resolve; });
  await initialize(page, async (route, count) => {
    if (count === 1) {
      releaseFirst();
      await responseGate;
      try {
        await route.fulfill({ json: response({ results: [candidate(firstId, 1, "Stale Candidate")] }) });
      } finally {
        markFinished();
      }
      return;
    }
    return route.fulfill({ json: response({ results: [candidate(secondId, 1, "Current Candidate")] }) });
  });
  await search(page, "First search");
  await firstReceived;
  await search(page, "Second search");
  await expect(page.getByText("Current Candidate", { exact: true })).toBeVisible();
  releaseResponse();
  await firstFinished;
  await expect(page.getByText("Stale Candidate", { exact: true })).toHaveCount(0);
});

test("clearing chat cancels a pending search and keeps late results hidden", async ({ page }) => {
  let markReceived;
  const received = new Promise((resolve) => { markReceived = resolve; });
  let releaseResponse;
  const responseGate = new Promise((resolve) => { releaseResponse = resolve; });
  let markFinished;
  const finished = new Promise((resolve) => { markFinished = resolve; });
  await initialize(page, async (route) => {
    markReceived();
    await responseGate;
    try {
      await route.fulfill({ json: response({ results: [candidate(firstId, 1, "Stale Candidate")] }) });
    } finally {
      markFinished();
    }
  });
  await search(page);
  await received;
  await page.getByRole("button", { name: /Clear chat/ }).click();
  releaseResponse();
  await finished;
  await expect(page.getByText("Stale Candidate", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Search candidates" })).toBeEnabled();
});
