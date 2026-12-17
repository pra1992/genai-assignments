const { test, expect } = require("@playwright/test");

const candidateIds = Array.from({ length: 5 }, (_, index) => String(index + 1).repeat(24));
const candidates = candidateIds.map((resumeId, index) => ({
  resumeId, rank: index + 1,
  name: index === 0 ? `Candidate 1 ${"Long Name ".repeat(12)}` : `Candidate ${index + 1}`,
  role: index === 0 ? `Automation Engineer ${"with a long role title ".repeat(4)}` : "Engineer",
  company: "Example Company", totalExperience: 5,
  skills: index === 0 ? Array.from({ length: 16 }, (_, skill) => `Skill-${skill}`) : ["Selenium"],
  sources: ["bm25", "vector"], summary: `Synthetic summary ${"with a longer explanation ".repeat(12)}`
}));
const response = {
  requestId: "phase28-synthetic",
  query: "Automation Engineer",
  results: candidates,
  degraded: false,
  vectorFallback: false,
  bm25Fallback: false,
  warnings: [],
  timings: { bm25Ms: 1, embeddingMs: 1, vectorMs: 1, rerankMs: 1, summarizeMs: 1, totalMs: 5 }
};
const profile = {
  resumeId: candidateIds[0], name: candidates[0].name, role: candidates[0].role, company: "Example Company",
  email: null, phone: null, location: null, education: `Synthetic education. ${"Long detail. ".repeat(60)}`,
  totalExperience: 5, relevantExperience: null,
  skills: Array.from({ length: 48 }, (_, index) => `Listed-Skill-${index}`),
  jobTitles: Array.from({ length: 8 }, (_, index) => `Long synthetic job title ${index}`),
  experienceSummary: `Synthetic experience. ${"Long detail. ".repeat(120)}`
};

async function mockBackend(page) {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:4179") return route.continue();
    if (url.origin !== "http://127.0.0.1:4178") return route.abort();
    if (url.pathname === "/v1/search/readiness") {
      return route.fulfill({ json: { ready: true, collection: "synthetic", resumeCount: 5, resumesWithEmbedding: 5, embeddingModel: "synthetic", embeddingDimension: 3 } });
    }
    if (url.pathname === "/v1/search") return route.fulfill({ json: response });
    if (url.pathname === `/v1/candidate/${candidateIds[0]}`) return route.fulfill({ json: profile });
    return route.abort();
  });
}

for (const width of [320, 375, 768, 1024, 1440]) {
  test(`search results, profile modal and ingestion fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockBackend(page);
    await page.goto("/");

    if (width <= 600) {
      const menu = page.getByRole("button", { name: "Open search controls" });
      await expect(menu).toHaveAttribute("aria-expanded", "false");
      await menu.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("button", { name: "Close search controls" })).toHaveAttribute("aria-expanded", "true");
      const mobilePipeline = page.getByRole("button", { name: /Candidate pipeline/ });
      await mobilePipeline.focus();
      await page.keyboard.press("Enter");
      await expect(mobilePipeline).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await expect(menu).toBeFocused();
      await expect(menu).toHaveAttribute("aria-expanded", "false");
    }

    const pipelineMode = page.getByRole("button", { name: /Candidate pipeline/ });
    if (width > 600) {
      await pipelineMode.focus();
      await page.keyboard.press("Enter");
      await expect(pipelineMode).toHaveAttribute("aria-pressed", "true");
    }
    const search = page.getByRole("textbox", { name: "Search candidates" });
    await search.fill("Automation Engineer");
    await search.press("Enter");

    const results = page.getByRole("region", { name: "Candidate results" });
    await expect(results.locator("article")).toHaveCount(5);
    for (let index = 0; index < 5; index += 1) {
      await expect(results.locator("article").nth(index)).toContainText(`Candidate ${index + 1}`);
    }
    const first = results.locator(".candidate-result").first();
    await first.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Listed skills");
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await dialog.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    await page.getByText(/Synthetic education/).scrollIntoViewIfNeeded();
    await expect(page.getByText(/Synthetic education/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(first).toBeFocused();

    await page.goto("/ingestion");
    await expect(page.getByRole("button", { name: "Select a PDF resume, maximum 5 MB" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("200% zoom keeps both routes within the effective viewport", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await mockBackend(page);
  for (const route of ["/", "/ingestion"]) {
    await page.goto(route);
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await expect(page.locator("body")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const mainContent = route === "/"
      ? page.locator(".chat-topbar")
      : page.locator(".resume-upload-card");
    const bounds = await mainContent.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
  }
});

test("essential touch controls meet the 44 CSS pixel target", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Open search controls" });
  const tabs = page.getByRole("navigation", { name: "Workspace" }).getByRole("link");
  const searchSend = page.getByRole("button", { name: "Send" });
  for (const control of [menu, await tabs.nth(0), await tabs.nth(1), searchSend]) {
    const bounds = await control.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.width).toBeGreaterThanOrEqual(44);
  }

  await page.goto("/ingestion");
  const upload = page.getByRole("button", { name: "Upload Resume" });
  const dropzone = page.getByRole("button", { name: "Select a PDF resume, maximum 5 MB" });
  for (const control of [upload, dropzone, page.getByRole("button", { name: "Browse / Select PDF" })]) {
    const bounds = await control.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.width).toBeGreaterThanOrEqual(44);
  }
});

test("upload failure and retry are keyboard-operable", async ({ page }) => {
  let uploads = 0;
  await page.route("**/v1/resume/inject", async (route) => {
    uploads += 1;
    if (uploads === 1) return route.fulfill({ status: 503, json: { success: false, message: "Synthetic failure" } });
    return route.fulfill({ json: { success: true, message: "Synthetic success", requestId: "test", resumeId: "test", data: {} } });
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/ingestion");
  await page.locator('input[type="file"]').setInputFiles({
    name: "keyboard-test.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-synthetic")
  });
  const submit = page.getByRole("button", { name: "Upload Resume" });
  await submit.focus();
  await page.keyboard.press("Enter");
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Resume ingestion completed" })).toBeVisible();
  expect(uploads).toBe(2);
});

test("reduced-motion preference disables animated loading and progress indicators", async ({ page }) => {
  let releaseSearch;
  const searchGate = new Promise((resolve) => { releaseSearch = resolve; });
  let releaseUpload;
  const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === "http://127.0.0.1:4179") return route.continue();
    if (url.origin !== "http://127.0.0.1:4178") return route.abort();
    if (url.pathname === "/v1/search/readiness") {
      return route.fulfill({ json: { ready: true, collection: "synthetic", resumeCount: 0, resumesWithEmbedding: 0, embeddingModel: "synthetic", embeddingDimension: 3 } });
    }
    if (url.pathname === "/v1/search") {
      await searchGate;
      return route.fulfill({ json: { ...response, results: [] } });
    }
    if (url.pathname === "/v1/resume/inject") {
      await uploadGate;
      return route.fulfill({ json: { success: true, message: "Synthetic success", requestId: "test", resumeId: "test", data: {} } });
    }
    return route.abort();
  });

  await page.goto("/");
  await page.getByRole("button", { name: /Candidate pipeline/ }).click();
  await page.getByRole("textbox", { name: "Search candidates" }).fill("Synthetic");
  await page.getByRole("textbox", { name: "Search candidates" }).press("Enter");
  await expect(page.getByRole("status", { name: "Searching" })).toBeVisible();
  expect(await page.locator(".loading-dots span").first().evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
  releaseSearch();
  await expect(page.getByText("No candidates found.")).toBeVisible();

  await page.goto("/ingestion");
  await page.locator('input[type="file"]').setInputFiles({
    name: "reduced-motion.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-synthetic")
  });
  await page.getByRole("button", { name: "Upload Resume" }).click();
  await expect(page.getByText("Uploading / Processing...")).toBeVisible();
  expect(await page.locator(".stage-active .stage-icon").evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
  releaseUpload();
  await expect(page.getByRole("heading", { name: "Resume ingestion completed" })).toBeVisible();
});
