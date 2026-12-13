const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const componentsRoot = path.join(
  projectRoot,
  "src",
  "features",
  "ingestion",
  "components"
);

test("Phase 2 upload components exist", () => {
  for (const fileName of [
    "ResumeUploadCard.tsx",
    "UploadDropzone.tsx",
    "UploadButton.tsx",
    "UploadProgress.tsx"
  ]) {
    assert.equal(fs.existsSync(path.join(componentsRoot, fileName)), true);
  }
});

test("Phase 2 UI shell has upload states and no simulated API success", () => {
  const page = fs.readFileSync(
    path.join(projectRoot, "src", "features", "ingestion", "pages", "IngestionPage.tsx"),
    "utf8"
  );
  const card = fs.readFileSync(
    path.join(componentsRoot, "ResumeUploadCard.tsx"),
    "utf8"
  );
  const dropzone = fs.readFileSync(
    path.join(componentsRoot, "UploadDropzone.tsx"),
    "utf8"
  );
  const uploadButton = fs.readFileSync(
    path.join(componentsRoot, "UploadButton.tsx"),
    "utf8"
  );

  assert.match(page, /ResumeUploadCard/);
  assert.match(card, /Resume ingestion/);
  assert.match(card, /<UploadButton/);
  assert.match(card, /disabled=\{/);
  assert.match(uploadButton, /Upload Resume/);
  assert.match(dropzone, /accept="application\/pdf,.pdf"/);
  assert.doesNotMatch(card, /fetch\(|axios|successfully uploaded/i);
});
