const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadCandidateApi(get) {
  const filename = path.resolve(__dirname, "..", "src", "lib", "api", "candidate.api.ts");
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const moduleShim = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    () => ({ apiClient: { get } }),
    moduleShim,
    moduleShim.exports
  );
  return moduleShim.exports.getCandidate;
}

test("candidate API requests the selected profile with its cancellation signal", async () => {
  const controller = new AbortController();
  const profile = { resumeId: "123", name: "Synthetic Candidate" };
  const getCandidate = loadCandidateApi(async (url, options) => {
    assert.equal(url, "/candidate/123");
    assert.equal(options.signal, controller.signal);
    return { data: profile };
  });
  assert.equal(await getCandidate("123", controller.signal), profile);
});

test("candidate API propagates backend errors", async () => {
  const failure = new Error("not found");
  const getCandidate = loadCandidateApi(async () => { throw failure; });
  await assert.rejects(getCandidate("missing"), (error) => error === failure);
});
