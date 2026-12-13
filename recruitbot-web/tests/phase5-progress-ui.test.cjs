const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ingestionRoot = path.resolve(__dirname, "..", "src", "features", "ingestion");
const progress = fs.readFileSync(
  path.join(ingestionRoot, "components", "UploadProgress.tsx"),
  "utf8"
);

test("Phase 5 shows all six stages in order", () => {
  const labels = [
    "Resume Upload",
    "PDF Processing",
    "Resume Parsing",
    "Embedding Generation",
    "MongoDB ingestion",
    "Completed"
  ];
  let last = -1;
  for (const label of labels) {
    const position = progress.indexOf(`"${label}"`);
    assert.ok(position > last, `${label} should appear in order`);
    last = position;
  }
});

test("Phase 5 only completes stages on real success and stops on error", () => {
  assert.match(progress, /status === "success"\) \{\s*return "done"/);
  assert.match(progress, /status === "uploading"\) \{\s*return index === 0 \? "active" : "pending"/);
  assert.match(progress, /status === "error"\) \{\s*return index === failedStageIndex \? "error" : "pending"/);
});

test("Phase 5 extends the existing upload screen without changing the API call", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );
  const service = fs.readFileSync(
    path.join(ingestionRoot, "services", "ingestion.api.ts"),
    "utf8"
  );
  assert.match(card, /<UploadProgress/);
  assert.match(card, /<UploadDropzone/);
  assert.match(service, /\/resume\/inject/);
});
