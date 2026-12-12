const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SearchService } = require("../dist/modules/retrieval/services/SearchService");

function build({ bm25Fails = false, vectorFails = false, llmFails = false, summaryFails = false } = {}) {
  const repository = {
    searchBm25: async () => {
      if (bm25Fails) throw new Error("bm25 down");
      return [{ _id: { toString: () => "A" }, score: 5, name: "A", role: "QA" }];
    },
    searchVector: async () => {
      if (vectorFails) throw new Error("vector down");
      return [{ _id: { toString: () => "B" }, vectorScore: 0.9, name: "B", role: "QA" }];
    },
    findEmbeddings: async () => new Map(),
    findProfiles: async () => new Map()
  };
  const embeddingService = { generateEmbedding: async () => ({ embedding: [1, 0] }) };
  const llm = {
    rerankCandidates: async (_q, c) => {
      if (llmFails) throw new Error("llm down");
      return [...c].reverse().map((x, i) => ({ resumeId: x.resumeId, rank: i + 1, reason: "" }));
    },
    summarizeCandidateFit: async () => {
      if (summaryFails) throw new Error("summary down");
      return "ok";
    }
  };
  return new SearchService(repository, embeddingService, llm);
}

test("LLM re-rank failure falls back to BM25 then vector order", async () => {
  const out = await build({ llmFails: true }).endToEndSearch("q", undefined, {});
  assert.deepEqual(out.results.map((r) => r.resumeId), ["A", "B"]);
  assert.deepEqual(out.warnings, ["LLM_RERANK_FAILED"]);
  assert.equal(out.degraded, true);
  assert.equal(out.vectorFallback, false);
});

test("vector failure uses BM25 only", async () => {
  const out = await build({ vectorFails: true }).endToEndSearch("q", undefined, {});
  assert.deepEqual(out.results.map((r) => r.resumeId), ["A"]);
  assert.equal(out.degraded, true);
  assert.equal(out.vectorFallback, true);
  assert.equal(out.bm25Fallback, false);
  assert.ok(out.warnings.includes("VECTOR_SEARCH_FAILED"));
});

test("BM25 failure uses vector only", async () => {
  const out = await build({ bm25Fails: true }).endToEndSearch("q", undefined, {});
  assert.deepEqual(out.results.map((r) => r.resumeId), ["B"]);
  assert.equal(out.degraded, true);
  assert.equal(out.bm25Fallback, true);
  assert.equal(out.results[0].sources.includes("bm25"), false);
});

test("summarization failure returns results without summaries", async () => {
  const out = await build({ summaryFails: true }).endToEndSearch("q", undefined, { summarize: true });
  assert.equal(out.results.length, 2);
  assert.ok(out.results.every((r) => r.summary === ""));
  assert.deepEqual(out.warnings, ["SUMMARIZATION_FAILED"]);
  assert.equal(out.degraded, true);
});

test("both retrievers failing raises SEARCH_UNAVAILABLE", async () => {
  await assert.rejects(
    build({ bm25Fails: true, vectorFails: true }).endToEndSearch("q", undefined, {}),
    { statusCode: 503, errorCode: "SEARCH_UNAVAILABLE" }
  );
});

test("healthy search is not degraded", async () => {
  const out = await build().endToEndSearch("q", undefined, {});
  assert.equal(out.degraded, false);
  assert.deepEqual(out.warnings, []);
});
