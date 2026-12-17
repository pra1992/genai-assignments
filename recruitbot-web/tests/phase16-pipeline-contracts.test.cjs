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
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX
    }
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
const id = "0123456789abcdef01234567";
const timings = { bm25Ms: 1, embeddingMs: 2, vectorMs: 3 };
const candidate = {
  resumeId: id, name: null, role: "Engineer", sources: ["bm25", "vector"],
  bm25Score: 2, vectorScore: 0.8, matchedSkills: ["Selenium"], snippet: "Selenium"
};
const responses = {
  "/search/candidates": { mode: "candidate-pool", count: 1, candidates: [candidate], timings },
  "/search/rerank": { results: [{ resumeId: id, rank: 1, relevanceScore: 1, reason: "Relevant" }], model: "model" },
  "/search/summarize": { resumeId: id, summary: "Selenium experience" },
  "/search": {
    requestId: "request-1", query: "Selenium", degraded: false, vectorFallback: false,
    bm25Fallback: false, warnings: [],
    timings: { ...timings, rerankMs: 4, summarizeMs: 5, totalMs: 15 },
    results: [{ rank: 1, resumeId: id, name: "Candidate", role: "Engineer",
      company: "Not specified", totalExperience: 0, skills: ["Selenium"], sources: ["bm25"], summary: "" }]
  }
};

function loadApi(post, get = async () => ({ data: { ready: false, reason: "Unavailable" } })) {
  return loadSource("lib\\api\\search.api.ts", {
    "./client": { apiClient: { post, get } },
    "./pipeline.contracts": contracts
  });
}

test("separate API responses are validated and sent to the correct endpoints", async () => {
  const calls = [];
  const api = loadApi(async (url, body) => { calls.push({ url, body }); return { data: responses[url] }; });
  const pool = await api.getCandidatePool({ query: "Selenium", topK: 20 });
  const ranked = await api.rerankCandidates({ query: "Selenium", candidates: pool.candidates, topK: 10 });
  const summary = await api.summarizeCandidate({ query: "Selenium", candidate: pool.candidates[0], style: "short" });
  const result = await api.searchPipeline("Selenium", contracts.defaultPipelineOptions);
  assert.equal(pool.candidates[0].resumeId, id);
  assert.equal(ranked.results[0].rank, 1);
  assert.equal(summary.resumeId, id);
  assert.equal(result.results[0].summary, "");
  assert.deepEqual(calls.map((call) => call.url),
    ["/search/candidates", "/search/rerank", "/search/summarize", "/search"]);
  assert.deepEqual(calls[3].body.options, contracts.defaultPipelineOptions);
});

test("missing required fields and invalid types fail instead of becoming empty results", async () => {
  const poolWithoutId = { ...responses["/search/candidates"], candidates: [{ ...candidate, resumeId: undefined }] };
  const cases = [
    ["/search/candidates", poolWithoutId, (api) => api.getCandidatePool({ query: "q", topK: 1 })],
    ["/search/rerank", { results: [{ resumeId: id, rank: 0, relevanceScore: 1, reason: "" }], model: "model" },
      (api) => api.rerankCandidates({ query: "q", candidates: [candidate], topK: 1 })],
    ["/search/summarize", { summary: "text" },
      (api) => api.summarizeCandidate({ query: "q", candidate, style: "short" })],
    ["/search", { ...responses["/search"], warnings: "not-an-array" },
      (api) => api.searchPipeline("q", contracts.defaultPipelineOptions)]
  ];
  for (const [endpoint, body, run] of cases) {
    const api = loadApi(async (url) => {
      assert.equal(url, endpoint);
      return { data: body };
    });
    await assert.rejects(run(api));
  }
});

test("pool, rerank and pipeline limits reject invalid bounds and relationships", () => {
  for (const topK of [1, 100]) assert.equal(contracts.candidatePoolRequestSchema.safeParse({ query: "q", topK }).success, true);
  for (const topK of [0, 101, 1.5]) assert.equal(contracts.candidatePoolRequestSchema.safeParse({ query: "q", topK }).success, false);
  for (const topK of [1, 20]) assert.equal(contracts.rerankRequestSchema.safeParse({ query: "q", candidates: [candidate], topK }).success, true);
  for (const topK of [0, 21, 1.5]) assert.equal(contracts.rerankRequestSchema.safeParse({ query: "q", candidates: [candidate], topK }).success, false);
  assert.equal(contracts.rerankRequestSchema.safeParse({ query: "q", candidates: Array(50).fill(candidate), topK: 20 }).success, true);
  assert.equal(contracts.rerankRequestSchema.safeParse({ query: "q", candidates: Array(51).fill(candidate), topK: 20 }).success, false);
  const options = contracts.defaultPipelineOptions;
  for (const field of ["bm25TopK", "vectorTopK"]) {
    for (const value of [1, 100]) assert.equal(contracts.pipelineOptionsSchema.safeParse({ ...options, [field]: value }).success, true);
    for (const value of [0, 101, 2.5]) assert.equal(contracts.pipelineOptionsSchema.safeParse({ ...options, [field]: value }).success, false);
  }
  for (const [rerankTopN, finalTopK, expected] of [[1, 1, true], [20, 20, true], [0, 1, false],
    [21, 1, false], [10, 0, false], [20, 21, false], [5, 6, false]]) {
    assert.equal(contracts.pipelineOptionsSchema.safeParse({ ...options, rerankTopN, finalTopK }).success, expected);
  }
});

test("readiness is checked without claiming a search succeeded", async () => {
  const api = loadApi(async () => { throw new Error("unexpected search"); }, async (url) => {
    assert.equal(url, "/search/readiness");
    return { data: { ready: true, collection: "resumes", resumeCount: 1,
      resumesWithEmbedding: 1, embeddingModel: "model", embeddingDimension: 3 } };
  });
  assert.equal((await api.checkSearchReadiness()).ready, true);
  const invalid = loadApi(async () => {}, async () => ({ data: { ready: true } }));
  await assert.rejects(invalid.checkSearchReadiness());
});

test("pipeline entry is separate from hybrid and describes complete search", () => {
  const { SearchModeNav } = loadSource("components\\features\\sidebar\\SearchModeNav.tsx");
  const html = renderToStaticMarkup(React.createElement(SearchModeNav, { activeMode: "pipeline", onChange() {} }));
  assert.match(html, /Candidate pipeline/);
  assert.match(html, /Complete candidate search/);
  assert.match(html, /Separate keyword and vector lists/);
});
