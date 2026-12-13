const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const ingestionRoot = path.join(projectRoot, "src", "features", "ingestion");

test("Phase 4 store owns ingestion-specific state only", () => {
  const store = fs.readFileSync(
    path.join(ingestionRoot, "stores", "ingestion.store.ts"),
    "utf8"
  );

  for (const field of [
    "selectedFile",
    "isUploading",
    "uploadProgress",
    "successResult",
    "error"
  ]) {
    assert.match(store, new RegExp(field));
  }
  assert.doesNotMatch(store, /retrieval|searchStore|chatStore/i);
});

test("Phase 4 card reads and writes the ingestion store", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );

  assert.match(card, /useIngestionStore/);
  assert.match(card, /startUpload/);
  assert.match(card, /setUploadSuccess/);
  assert.match(card, /setUploadError/);
});

test("Phase 4 blocks re-uploading the same file after success", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );

  assert.match(card, /current\.isUploading \|\| current\.successResult\) \{\s*return;/);
  assert.match(card, /successResult \? \(\s*<UploadResult/);
});

test("Phase 4 blocks re-ingesting the same resume content", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );
  const fingerprint = fs.readFileSync(
    path.join(ingestionRoot, "services", "fileFingerprint.ts"),
    "utf8"
  );

  assert.match(fingerprint, /SHA-256/);
  assert.match(card, /DUPLICATE_RESUME/);
  assert.match(card, /markIngested\(fingerprint\)/);
  assert.match(card, /ingestedFingerprints\.includes\(fingerprint\)/);
});
