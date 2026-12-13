const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ingestionRoot = path.resolve(__dirname, "..", "src", "features", "ingestion");
const source = fs.readFileSync(path.join(ingestionRoot, "services", "fileValidation.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const moduleShim = { exports: {} };
new Function("module", "exports", compiled)(moduleShim, moduleShim.exports);
const { validateResumeFile } = moduleShim.exports;

const makeFile = (name, type, size) => ({ name, type, size });

test("empty upload asks for a file", () => {
  assert.equal(validateResumeFile(null), "Please select a file");
});

test("non-PDF is rejected", () => {
  assert.equal(validateResumeFile(makeFile("a.docx", "application/msword", 10)), "Only PDF allowed");
  assert.equal(validateResumeFile(makeFile("a.pdf", "text/plain", 10)), "Only PDF allowed");
});

test("PDF over 5MB is rejected", () => {
  assert.equal(
    validateResumeFile(makeFile("a.pdf", "application/pdf", 5 * 1024 * 1024 + 1)),
    "Maximum 5MB allowed"
  );
});

test("valid PDF passes, including exactly 5MB", () => {
  assert.equal(validateResumeFile(makeFile("a.PDF", "application/pdf", 5 * 1024 * 1024)), null);
});

test("card validates before calling the API", () => {
  const card = fs.readFileSync(path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"), "utf8");
  assert.ok(card.indexOf("validateResumeFile(file)") < card.indexOf("await ingestResume(file)"));
  assert.match(card, /VALIDATION_ERROR/);
});
