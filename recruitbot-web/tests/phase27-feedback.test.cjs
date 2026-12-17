const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

test("Phase 27 distinguishes loading, empty, warning and error feedback", () => {
  const loading = read("src/components/common/LoadingDots.tsx");
  const results = read("src/components/features/results/ResultsList.tsx");
  const pipeline = read("src/components/features/results/PipelineResults.tsx");
  const error = read("src/components/features/results/PipelineSearchError.tsx");
  assert.match(loading, /role="status"/);
  assert.doesNotMatch(loading, /aria-live/);
  assert.doesNotMatch(read("src/components/features/chat/ChatMessages.tsx"), /aria-live/);
  assert.match(results, /feedback-empty/);
  assert.match(pipeline, /feedback-warning/);
  assert.match(pipeline, /feedback-empty/);
  assert.match(error, /feedback-error/);
  assert.match(error, /role="alert"/);
});

test("Phase 27 candidate and ingestion feedback are accessible", () => {
  const modal = read("src/components/features/candidate/CandidateModal.tsx");
  const progress = read("src/features/ingestion/components/UploadProgress.tsx");
  const uploadResult = read("src/features/ingestion/components/UploadResult.tsx");
  const searchError = read("src/components/features/results/PipelineSearchError.tsx");
  assert.match(modal, /feedback-loading/);
  assert.match(modal, /feedback-error/);
  assert.doesNotMatch(progress, /aria-live/);
  assert.match(progress, /role="alert"/);
  assert.doesNotMatch(progress, /aria-atomic="true"/);
  const dropzone = read("src/features/ingestion/components/UploadDropzone.tsx");
  assert.match(dropzone, /aria-invalid=\{Boolean\(validationMessage\)\}/);
  assert.match(dropzone, /aria-describedby=\{describedBy\}/);
  assert.match(dropzone, /role="alert"/);
  assert.match(searchError, /mode/);
  assert.match(uploadResult, /role="status"/);
  assert.match(uploadResult, /feedback-success/);
});

test("Phase 27 CSS provides distinct semantic feedback treatments", () => {
  const css = read("src/styles.css");
  assert.match(css, /\.feedback-loading\s*\{/);
  assert.match(css, /\.feedback-success\s*\{/);
  assert.match(css, /\.feedback-empty\s*\{/);
  assert.match(css, /\.feedback-warning\s*\{/);
  assert.match(css, /\.feedback-error\s*\{/);
});

test("unknown pipeline warnings are explained without exposing internal warning codes", () => {
  const pipeline = read("src/components/features/results/PipelineResults.tsx");
  assert.match(pipeline, /An additional issue may affect these results/);
  assert.doesNotMatch(pipeline, /Additional search warning: \$\{warning\}/);
});
