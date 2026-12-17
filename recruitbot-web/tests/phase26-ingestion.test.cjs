const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const Module = require("node:module");
const ts = require("typescript");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

test("Phase 26 keeps visible PDF and 5 MB limits in the upload UI", () => {
  const card = read("src/features/ingestion/components/ResumeUploadCard.tsx");
  const dropzone = read("src/features/ingestion/components/UploadDropzone.tsx");
  assert.match(card, /PDF only · maximum 5 MB · one resume/);
  assert.match(dropzone, /maximum 5 MB/);
  assert.match(dropzone, /accept="application\/pdf,.pdf"/);
  assert.match(dropzone, /aria-describedby=\{describedBy\}/);
  assert.match(card, /id="pdf-upload-limits"/);
});

test("Phase 26 keeps keyboard file selection and accessible progress status", () => {
  const dropzone = read("src/features/ingestion/components/UploadDropzone.tsx");
  const progress = read("src/features/ingestion/components/UploadProgress.tsx");
  assert.match(dropzone, /role="button"/);
  assert.match(dropzone, /event\.key === "Enter" \|\| event\.key === " "/);
  assert.match(dropzone, /aria-label="Select a PDF resume, maximum 5 MB"/);
  assert.match(progress, /role="status"/);
  assert.match(progress, /role="alert"/);
});

test("Phase 26 preserves real-stage behavior and duplicate/retry controls", () => {
  const card = read("src/features/ingestion/components/ResumeUploadCard.tsx");
  const progress = read("src/features/ingestion/components/UploadProgress.tsx");
  assert.match(card, /DUPLICATE_RESUME/);
  assert.match(card, /Retry/);
  assert.match(card, /Choose Another File/);
  assert.match(progress, /endpoint returns only a final response/);
  assert.match(progress, /status === "uploading"/);
  assert.doesNotMatch(progress, /setInterval|fake|mock/);
});

test("progress only confirms stages on success and attributes a known failure", () => {
  const filename = path.resolve(__dirname, "..", "src", "features", "ingestion", "components", "UploadProgress.tsx");
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(compiled, filename);
  const { getStageState, INGESTION_STAGES } = loaded.exports;
  const states = (status, failedStage) => INGESTION_STAGES.map((_, index) => getStageState(index, status, failedStage));
  assert.deepEqual(states("uploading"), ["active", "pending", "pending", "pending", "pending", "pending"]);
  assert.deepEqual(states("error", 2), ["pending", "pending", "error", "pending", "pending", "pending"]);
  assert.deepEqual(states("success"), Array(6).fill("done"));
});
