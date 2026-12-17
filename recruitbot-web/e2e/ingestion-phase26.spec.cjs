const { test, expect } = require("@playwright/test");

for (const width of [1280, 320]) {
  test(`ingestion validation and synthetic retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let uploads = 0;
    let releaseUpload;
    const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://127.0.0.1:4179") return route.continue();
      if (url.origin !== "http://127.0.0.1:4178" || url.pathname !== "/v1/resume/inject") return route.abort();
      uploads += 1;
      if (uploads === 1) return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" }, json: { success: false, message: "Synthetic failure" } });
      await uploadGate;
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: { success: true, message: "Synthetic success", requestId: "test", resumeId: "test", data: {} } });
    });

    await page.goto("/ingestion");
    const input = page.locator('input[type="file"]');
    const upload = page.getByRole("button", { name: "Upload Resume" });
    const dropzone = page.getByRole("button", { name: "Select a PDF resume, maximum 5 MB" });
    await expect(dropzone).toHaveAccessibleDescription("PDF only · maximum 5 MB · one resume");
    await dropzone.focus();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await chooser;

    await upload.click();
    await expect(page.getByText("Please select a file")).toBeVisible();
    await input.setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("test") });
    await expect(page.getByText("Only PDF allowed")).toBeVisible();
    await input.setInputFiles({ name: "large.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
    await expect(page.getByText("Maximum 5MB allowed")).toBeVisible();
    expect(uploads).toBe(0);

    const file = { name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-synthetic") };
    await input.setInputFiles(file);
    await expect(page.getByText("PDF only · maximum 5 MB · one resume")).toBeVisible();
    await expect(dropzone).toHaveAccessibleDescription("PDF only · maximum 5 MB · one resume");
    await upload.click();
    await expect(page.getByText("Synthetic failure")).toBeVisible();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText("Uploading / Processing...")).toBeVisible();
    await expect(page.locator(".stage-active")).toHaveCount(1);
    await expect(page.locator(".stage-done")).toHaveCount(0);
    releaseUpload();
    await expect(page.getByRole("heading", { name: "Resume ingestion completed" })).toBeVisible();
    await expect(page.locator(".stage-done")).toHaveCount(6);
    await page.getByRole("button", { name: "Upload Another Resume" }).click();
    await input.setInputFiles(file);
    await expect(page.getByText("This resume has already been ingested")).toBeVisible();
    await expect(upload).toBeDisabled();
    expect(uploads).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
