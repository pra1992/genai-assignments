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

const contracts = loadSource("lib\\api\\pipeline.contracts.ts");
const dedupe = loadSource("lib\\api\\deduplicate-resumes.ts");
const id = "000000000000000000000001";
const base = {
  requestId: "test-request", query: "Selenium", degraded: false,
  bm25Fallback: false, vectorFallback: false, warnings: [],
  timings: { bm25Ms: 1, vectorMs: 1, embeddingMs: 1, rerankMs: 1, summarizeMs: 1, totalMs: 5 },
  results: [{ resumeId: id, rank: 1, name: "Synthetic", role: "Engineer", company: "Not specified",
    totalExperience: 0, skills: [], sources: ["bm25"], summary: "Grounded summary" }]
};

function render(response) {
  const { PipelineResults } = loadSource("components\\features\\results\\PipelineResults.tsx", {
    "../candidate/CandidateModal": { CandidateModal: () => null },
    "../../../lib/api/deduplicate-resumes": dedupe
  });
  return renderToStaticMarkup(React.createElement(PipelineResults, { response, query: "Selenium" }));
}

test("one end-to-end request uses only supported options and rejects impossible both-branch failure", async () => {
  const calls = [];
  let response = base;
  const api = loadSource("lib\\api\\search.api.ts", {
    "./client": { apiClient: { post: async (...args) => { calls.push(args); return { data: response }; } } },
    "./pipeline.contracts": contracts
  });
  const controller = new AbortController();
  await api.searchPipeline("Selenium", contracts.defaultPipelineOptions, controller.signal);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/search");
  assert.deepEqual(calls[0][1], { query: "Selenium", options: contracts.defaultPipelineOptions });
  assert.equal(calls[0][2].signal, controller.signal);
  response = { ...base, bm25Fallback: true, vectorFallback: true };
  await assert.rejects(api.searchPipeline("Selenium", contracts.defaultPipelineOptions), /Both retrieval/);
});

test("partial retrieval, fallback ranking, failed summaries and unknown warnings remain explicit", () => {
  const html = render({ ...base, degraded: true, bm25Fallback: true,
    warnings: ["LLM_RERANK_FAILED", "SUMMARIZATION_FAILED", "toString"],
    results: [{ ...base.results[0], summary: "" }] });
  assert.match(html, /degraded results/);
  assert.match(html, /Keyword retrieval failed/);
  assert.match(html, /Results use fallback ranking and may be less relevant/);
  assert.match(html, /Some summaries could not be generated/);
  assert.match(html, /An additional issue may affect these results/);
  assert.doesNotMatch(html, /Additional search warning: toString/);
  assert.match(html, /Summary unavailable/);
  assert.doesNotMatch(html, /Matched skills|Reason:/);
});

test("empty success and partial summary success are distinct and safely displayed", () => {
  const empty = render({ ...base, results: [] });
  assert.match(empty, /Returned 0 resume records/);
  assert.match(empty, /No candidates found/);
  const html = render({ ...base, degraded: true, warnings: ["SUMMARIZATION_FAILED"],
    results: [{ ...base.results[0], summary: "<b>plain text</b>" },
      { ...base.results[0], resumeId: "000000000000000000000002", rank: 2, summary: "" }] });
  assert.match(html, /&lt;b&gt;plain text&lt;\/b&gt;/);
  assert.match(html, /Summary unavailable/);
  assert.match(html, /Returned 2 resume records/);
});
