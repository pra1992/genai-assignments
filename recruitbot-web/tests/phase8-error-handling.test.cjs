const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ingestionRoot = path.resolve(__dirname, "..", "src", "features", "ingestion");
const source = fs.readFileSync(path.join(ingestionRoot, "services", "ingestionErrors.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const moduleShim = { exports: {} };
new Function("module", "exports", compiled)(moduleShim, moduleShim.exports);
const { describeIngestionError } = moduleShim.exports;

const describe = (errorCode, message = "backend message") =>
  describeIngestionError({ success: false, errorCode, message });

test("maps backend error codes to documented failure states", () => {
  assert.equal(describe("RESUME_EXTRACTION_FAILED").title, "PDF extraction failed");
  assert.equal(describe("RESUME_PARSE_FAILED").title, "Resume parsing failed");
  assert.equal(describe("EMBEDDING_FAILED").title, "Embedding generation failed");
  assert.equal(describe("DB_CONNECTION_FAILED").title, "MongoDB ingestion failed");
});

test("generic ingestion failures are not attributed to MongoDB", () => {
  const result = describe("INGESTION_FAILED", "Resume ingestion failed");
  assert.equal(result.title, "Upload failed");
  assert.equal(result.detail, "Resume ingestion failed");
});

test("network error is never labelled as a pipeline failure", () => {
  const result = describe("NETWORK_ERROR");
  assert.equal(result.title, "Network error");
  assert.equal(result.stageIndex, 0);
});

test("unknown errors keep the real backend message", () => {
  const result = describe("SOMETHING_ELSE", "Real message");
  assert.equal(result.title, "Upload failed");
  assert.equal(result.detail, "Real message");
});

test("card offers Retry and Choose Another File without clearing the file on failure", () => {
  const card = fs.readFileSync(path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"), "utf8");
  assert.match(card, /Retry/);
  assert.match(card, /Choose Another File/);
  const store = fs.readFileSync(path.join(ingestionRoot, "stores", "ingestion.store.ts"), "utf8");
  const setError = store.slice(store.indexOf("setUploadError:"), store.indexOf("resetIngestion:"));
  assert.doesNotMatch(setError, /selectedFile/);
});
