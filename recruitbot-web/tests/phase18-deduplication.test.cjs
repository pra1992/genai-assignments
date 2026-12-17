const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function loadSource(relativePath, overrides = {}) {
  const filename = path.resolve(__dirname, "..", "src", relativePath);
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (request) => request in overrides ? overrides[request] : originalRequire(request);
  loaded._compile(compiled, filename);
  return loaded.exports;
}

const dedupe = loadSource("lib\\api\\deduplicate-resumes.ts");

test("exact duplicate IDs preserve first record, order, provenance and all score observations", () => {
  const input = [
    { resumeId: "one", name: "Alex", rank: 1, sources: ["bm25"], bm25Score: 3, vectorScore: 0 },
    { resumeId: "two", name: "Alex", rank: 2 },
    { resumeId: "one", name: "Different name", rank: 3, sources: ["vector"], bm25Score: 0, vectorScore: 0.8 }
  ];
  const result = dedupe.deduplicateResumes(input);
  assert.equal(result.removed, 1);
  assert.deepEqual(result.records.map((record) => record.resumeId), ["one", "two"]);
  assert.equal(result.records[0].name, "Alex");
  assert.equal(result.records[0].rank, 1);
  assert.deepEqual(result.records[0].sources, ["bm25", "vector"]);
  assert.deepEqual(result.records[0].scoreObservations, { bm25: [3, 0], vector: [0, 0.8] });
  assert.deepEqual(input[0].sources, ["bm25"]);
  assert.deepEqual(dedupe.deduplicateResumes(result.records).records[0].scoreObservations,
    { bm25: [3, 0], vector: [0, 0.8] });
});

test("empty lists and missing sources are safe; different IDs with the same name stay separate", () => {
  assert.deepEqual(dedupe.deduplicateResumes([]), { records: [], removed: 0 });
  const result = dedupe.deduplicateResumes([
    { resumeId: "a", name: "Same" }, { resumeId: "b", name: "Same" }
  ]);
  assert.equal(result.removed, 0);
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0].sources, undefined);
});

test("ranked view warns about repeated IDs, keeps first rank and labels record counts and sources", () => {
  const { PipelineResults } = loadSource("components\\features\\results\\PipelineResults.tsx", {
    "../candidate/CandidateModal": { CandidateModal: () => null },
    "../../../lib/api/deduplicate-resumes": dedupe
  });
  const first = { resumeId: "one", name: "First", role: "", company: "", skills: [], totalExperience: 0,
    sources: ["bm25"], bm25Score: 1, vectorScore: 0, summary: "", rank: 1 };
  const second = { ...first, resumeId: "two", name: "Second", sources: [], rank: 2 };
  const duplicate = { ...first, sources: ["vector"], rank: 3 };
  const response = { results: [first, second, duplicate], degraded: false, warnings: [], bm25Fallback: false,
    vectorFallback: false, timings: { totalMs: 1 }, requestId: "test-request" };
  const html = renderToStaticMarkup(React.createElement(PipelineResults,
    { response, query: "Selenium" }));
  assert.match(html, /Returned 3 entries: 2 unique resume records/);
  assert.match(html, /Unexpected repeated resume IDs/);
  assert.equal((html.match(/class="candidate-result"/g) || []).length, 2);
  assert.ok(html.indexOf("First") < html.indexOf("Second"));
  assert.match(html, /Retrieval sources: BM25, Vector/);
  assert.match(html, /Retrieval sources: Unavailable/);
});
