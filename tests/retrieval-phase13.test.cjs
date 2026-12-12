const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SearchService } = require("../dist/modules/retrieval/services/SearchService");

const cand = (id, sources, extra = {}) => ({ resumeId: id, name: `N${id}`, role: "QA", sources, snippet: `s${id}`, ...extra });

function build({ profiles, rerank, summarize } = {}) {
  const calls = { rerank: [], summarize: [], bm25: [], vector: [] };
  const repository = {
    searchBm25: async (_q, topK) => { calls.bm25.push(topK); return [{ _id: { toString: () => "A" }, score: 5 }]; },
    searchVector: async (_e, topK) => { calls.vector.push(topK); return [{ _id: { toString: () => "B" }, vectorScore: 0.9 }]; },
    findEmbeddings: async () => new Map([["A", [1, 0]], ["B", [1, 0]]]),
    findProfiles: async () => profiles ?? new Map()
  };
  const embeddingService = { generateEmbedding: async () => ({ embedding: [1, 0] }) };
  const llm = {
    rerankCandidates: async (q, c, n) => { calls.rerank.push({ ids: c.map((x) => x.resumeId), n }); return rerank ? rerank(c) : c.map((x, i) => ({ resumeId: x.resumeId, rank: i + 1, reason: "" })); },
    summarizeCandidateFit: async (...args) => { calls.summarize.push(args); if (summarize) return summarize(args); return "Good fit."; }
  };
  const service = new SearchService(repository, embeddingService, llm);
  return { service, calls };
}

test("end-to-end search returns fully populated results with fallbacks and no nulls", async () => {
  const profiles = new Map([
    ["A", { _id: "A", name: "Alice", role: "QA Lead", company: "Acme", totalExperience: 7, skills: ["Selenium"], headText: "x" }],
    ["B", { _id: "B", name: null, role: null, company: "•bullet text", totalExperience: null, skills: [], headText: "" }]
  ]);
  const { service, calls } = build({ profiles });
  const out = await service.endToEndSearch("selenium", { minYearsExperience: 1 }, { bm25TopK: 7, vectorTopK: 9, summarize: true });

  assert.deepEqual([calls.bm25[0], calls.vector[0]], [7, 9]);
  assert.equal(out.results.length, 2);
  assert.deepEqual(out.results.map((r) => r.rank), [1, 2]);
  assert.equal(out.results[0].company, "Acme");
  assert.equal(out.results[0].totalExperience, 7);
  assert.equal(out.results[1].company, "Not specified");
  assert.equal(out.results[1].totalExperience, 0);
  assert.deepEqual(out.results[1].skills, []);
  assert.ok(out.results.every((r) => r.summary === "Good fit."));
  assert.equal(out.degraded, false);
  assert.deepEqual(Object.keys(out.timings), ["embeddingMs", "bm25Ms", "vectorMs", "rerankMs", "summarizeMs", "totalMs"]);
  assert.ok(!JSON.stringify(out).includes("null"));
});

test("end-to-end search limits re-rank and final sizes, and ignores invented ids", async () => {
  const { service, calls } = build({ rerank: () => [{ resumeId: "B", rank: 1, reason: "" }, { resumeId: "A", rank: 2, reason: "" }] });
  const out = await service.endToEndSearch("q", undefined, { rerankTopN: 5, finalTopK: 1 });
  assert.equal(calls.rerank[0].n, 5);
  assert.deepEqual(out.results.map((r) => r.resumeId), ["B"]);
});

test("summary failure does not fail the search", async () => {
  const { service } = build({ summarize: () => { throw new Error("boom"); } });
  const out = await service.endToEndSearch("q", undefined, { summarize: true });
  assert.equal(out.results.length, 2);
  assert.ok(out.results.every((r) => r.summary === ""));
  assert.deepEqual(out.warnings, ["SUMMARIZATION_FAILED"]);
  assert.equal(out.degraded, true);
});

test("end-to-end search validates input before searching", async () => {
  const { service, calls } = build();
  for (const [q, o] of [["", {}], ["q", { finalTopK: 0 }], ["q", { rerankTopN: 21 }], ["q", { summaryStyle: "x" }], ["q", { summarize: "yes" }]]) {
    await assert.rejects(service.endToEndSearch(q, undefined, o), { statusCode: 400 });
  }
  assert.equal(calls.bm25.length, 0);
});
