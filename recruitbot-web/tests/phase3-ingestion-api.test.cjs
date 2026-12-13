const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const ingestionRoot = path.join(projectRoot, "src", "features", "ingestion");

test("Phase 3 ingestion service uses the real endpoint and field contract", () => {
  const service = fs.readFileSync(
    path.join(ingestionRoot, "services", "ingestion.api.ts"),
    "utf8"
  );

  assert.match(service, /\/resume\/inject/);
  assert.match(service, /formData\.append\("file", file\)/);
  assert.match(service, /axios\.post/);
  assert.match(service, /multipart\/form-data/);
});

test("Phase 3 card prevents double submit and renders real result states", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );

  assert.match(card, /isUploading/);
  assert.match(card, /current\.isUploading/);
  assert.match(card, /await ingestResume\(file\)/);
  assert.match(card, /setUploadSuccess\(result\)/);
  assert.match(card, /setUploadError\(apiError\)/);
});
