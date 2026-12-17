const { test, expect } = require("@playwright/test");

function contrast(color, surface) {
  const luminance = (value) => {
    const components = value.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number);
    const linear = components.map((component) => {
      const channel = component / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const values = [luminance(color), luminance(surface)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

async function expectReadable(locator, background, minimum = 4.5) {
  const color = await locator.evaluate((element) => getComputedStyle(element).color);
  const surface = await background.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(contrast(color, surface)).toBeGreaterThanOrEqual(minimum);
}

for (const width of [1280, 320]) {
  test(`Expleo branding and navigation remain usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const route of ["/", "/ingestion"]) {
      await page.goto(route);
      const logo = page.getByRole("img", { name: "Expleo", exact: true });
      await expect(logo).toBeVisible();
      expect(await logo.evaluate((image) => {
        const bounds = image.getBoundingClientRect();
        return image.complete && image.naturalWidth > 0 &&
          Math.abs(bounds.width / bounds.height - image.naturalWidth / image.naturalHeight) < 0.01;
      })).toBe(true);
      const productName = page.getByText("RecruitBot", { exact: true });
      let productNameVisible = false;
      for (let index = 0; index < await productName.count(); index += 1) {
        if (await productName.nth(index).isVisible()) productNameVisible = true;
      }
      expect(productNameVisible).toBe(true);
      await expect(page.getByText("Online", { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (route === "/") {
        const selected = page.locator(".search-mode.is-active");
        const input = page.getByRole("textbox", { name: "Search candidates" });
        await expectReadable(selected, selected);
        await expectReadable(page.locator(".search-mode.is-active small"), selected);
        await expectReadable(input, input);
        await expectReadable(page.locator(".chat-topbar small"), page.locator(".chat-topbar"));
        for (const control of [selected, input]) {
          const colors = await control.evaluate((element) => ({
            border: getComputedStyle(element).borderColor,
            surface: getComputedStyle(element).backgroundColor
          }));
          expect(contrast(colors.border, colors.surface)).toBeGreaterThanOrEqual(3);
        }
      }
    }
    await page.getByRole("link", { name: "Candidate search" }).click();
    await expect(page.getByRole("textbox", { name: "Search candidates" })).toBeVisible();
  });
}

test("light theme keeps upload validation, loading, error and success readable", async ({ page }) => {
  let releaseUpload;
  const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
  let uploadCount = 0;
  await page.route("**/v1/resume/inject", async (route) => {
    uploadCount += 1;
    if (uploadCount === 1) {
      return route.fulfill({ status: 503, json: { success: false, message: "Synthetic service error" } });
    }
    await uploadGate;
    return route.fulfill({ json: { success: true, message: "Synthetic upload complete", requestId: "test", resumeId: "test", data: {} } });
  });
  await page.goto("/ingestion");
  const card = page.locator(".resume-upload-card");
  await expectReadable(page.getByRole("heading", { name: "Resume ingestion", exact: true }), card);
  await expectReadable(page.locator(".progress-stage").first(), card);
  const dropzone = page.getByRole("button", { name: "Select a PDF resume, maximum 5 MB" });
  for (let index = 0; index < 8 && !(await dropzone.evaluate((element) => document.activeElement === element)); index += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(dropzone).toBeFocused();
  const focus = await dropzone.evaluate((element) => ({
    style: getComputedStyle(element).outlineStyle,
    width: parseFloat(getComputedStyle(element).outlineWidth),
    color: getComputedStyle(element).outlineColor,
    surface: getComputedStyle(element).backgroundColor
  }));
  expect(focus.style).not.toBe("none");
  expect(focus.width).toBeGreaterThanOrEqual(2);
  expect(contrast(focus.color, focus.surface)).toBeGreaterThanOrEqual(3);
  await page.locator('input[type="file"]').setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("test") });
  await expect(page.getByText("Only PDF allowed")).toBeVisible();
  await expectReadable(page.locator(".upload-validation-error"), card);
  await page.locator('input[type="file"]').setInputFiles({ name: "test.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-test") });
  await page.getByRole("button", { name: "Upload Resume" }).click();
  await expect(page.getByText("Upload failed", { exact: true })).toBeVisible();
  await expectReadable(page.locator(".stage-error"), card);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Uploading / Processing...")).toBeVisible();
  await expectReadable(page.locator(".uploading-status"), card);
  releaseUpload();
  await expect(page.getByRole("heading", { name: "Resume ingestion completed" })).toBeVisible();
  await expectReadable(page.locator(".result-list"), card);
  await expectReadable(page.locator(".upload-button"), page.locator(".upload-button"));
});
