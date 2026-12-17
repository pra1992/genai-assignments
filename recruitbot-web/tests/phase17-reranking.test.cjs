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

function candidate(n) {
  return { resumeId: String(n).padStart(24, "0"), name: `Candidate ${n}`, role: "Engineer",
    sources: ["bm25"], matchedSkills: n === 1 ? ["Selenium"] : [], snippet: "Experience",
    bm25Score: 2, vectorScore: 0.8 };
}

test("re-ranking is bounded, joins by ID and orders by returned rank", async () => {
  const candidates = Array.from({ length: 30 }, (_, index) => candidate(index + 1));
  let request;
  const { rankCandidatePool } = loadSource("lib\\api\\pipeline-ranking.ts", {
    "./search.api": { rerankCandidates: async (value) => {
      request = value;
      return { results: value.candidates.map((item, index) => ({
        resumeId: item.resumeId, rank: value.topK - index, reason: `Reason ${index + 1}`
      })) };
    } }
  });
  const ranked = await rankCandidatePool("Selenium API Testing", candidates, 20);
  assert.equal(request.query, "Selenium API Testing");
  assert.equal(request.topK, 20);
  assert.deepEqual(request.candidates, candidates.slice(0, 20));
  assert.equal(ranked[0].resumeId, candidates[19].resumeId);
  assert.equal(ranked[19].rank, 20);
  assert.equal(ranked[19].reason, "Reason 1");
  await assert.rejects(rankCandidatePool("q", candidates, 21));
});

test("empty pool skips the endpoint and duplicate pool IDs are rejected", async () => {
  let called = false;
  const { rankCandidatePool } = loadSource("lib\\api\\pipeline-ranking.ts", {
    "./search.api": { rerankCandidates: async () => { called = true; return { results: [] }; } }
  });
  assert.deepEqual(await rankCandidatePool("q", [], 5), []);
  await assert.rejects(rankCandidatePool("q", [candidate(1), candidate(1)], 2), /repeated/);
  assert.equal(called, false);
});

test("unknown IDs, repeated IDs, malformed ranks and missing results are rejected", async () => {
  const candidates = [candidate(1), candidate(2)];
  const valid = [{ resumeId: candidates[0].resumeId, rank: 1, reason: "" },
    { resumeId: candidates[1].resumeId, rank: 2, reason: "" }];
  const invalid = [
    [valid[0], { ...valid[1], resumeId: candidate(3).resumeId }],
    [valid[0], { ...valid[1], resumeId: valid[0].resumeId }],
    [valid[0], { ...valid[1], rank: 1 }],
    [valid[0], { ...valid[1], rank: 3 }],
    [valid[0]]
  ];
  for (const results of invalid) {
    const { rankCandidatePool } = loadSource("lib\\api\\pipeline-ranking.ts", {
      "./search.api": { rerankCandidates: async () => ({ results }) }
    });
    await assert.rejects(rankCandidatePool("q", candidates, 2));
  }
});

test("end-to-end view follows returned order without inventing match reasons or scores", () => {
  const { PipelineResults } = loadSource("components\\features\\results\\PipelineResults.tsx", {
    "../candidate/CandidateModal": { CandidateModal: () => null },
    "../../../lib/api/deduplicate-resumes": loadSource("lib\\api\\deduplicate-resumes.ts")
  });
  const candidates = [candidate(1), candidate(2)];
  const results = [{ ...candidates[1], rank: 1, summary: "API experience", company: "", skills: [], totalExperience: 0 },
    { ...candidates[0], rank: 2, summary: "Selenium experience", company: "", skills: [], totalExperience: 0 }];
  const response = { results, degraded: false, warnings: [], bm25Fallback: false, vectorFallback: false,
    timings: { totalMs: 1 }, requestId: "test-request" };
  const html = renderToStaticMarkup(React.createElement(PipelineResults,
    { response, query: "Selenium" }));
  assert.ok(html.indexOf("Candidate 2") < html.indexOf("Candidate 1"));
  assert.match(html, /AI-generated fit summary/);
  assert.doesNotMatch(html, /Matched skills|Reason:|relevanceScore|match percentage/);
});
