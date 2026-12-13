const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ingestionRoot = path.resolve(__dirname, "..", "src", "features", "ingestion");
const read = (...parts) => fs.readFileSync(path.join(ingestionRoot, ...parts), "utf8");

test("Phase 6 result panel lists the completed ingestion items and reset action", () => {
  const result = read("components", "UploadResult.tsx");
  for (const text of [
    "Resume ingestion completed",
    "Resume uploaded successfully",
    "Embedding generated successfully",
    "MongoDB ingestion completed",
    "Vector search ready",
    "Upload Another Resume"
  ]) {
    assert.ok(result.includes(text), `${text} should be shown`);
  }
});

test("Phase 6 card shows result only on success and reset clears ingestion state only", () => {
  const card = read("components", "ResumeUploadCard.tsx");
  const store = read("stores", "ingestion.store.ts");

  assert.match(card, /successResult \? \(\s*<UploadResult/);
  assert.match(card, /onUploadAnother=\{resetIngestion\}/);

  const reset = store.slice(store.lastIndexOf("resetIngestion: () =>"));
  assert.doesNotMatch(reset, /ingestedFingerprints/);
  assert.doesNotMatch(store, /retrieval|searchStore|chatStore/i);
});
