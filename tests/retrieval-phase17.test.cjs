const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

test("search request validation", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (path, body, raw = false) => localFetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ? body : JSON.stringify(body)
  });

  await t.test("empty or missing query returns INVALID_SEARCH_QUERY on every search endpoint", async () => {
    for (const path of ["/v1/search", "/v1/search/bm25", "/v1/search/vector", "/v1/search/hybrid",
      "/v1/search/candidates", "/v1/search/rerank", "/v1/search/summarize"]) {
      for (const body of [{ query: "" }, { query: "   " }, {}, { query: 5 }]) {
        const response = await post(path, body);
        assert.equal(response.status, 400, path);
        const json = await response.json();
        assert.equal(json.success, false);
        assert.equal(json.errorCode, "INVALID_SEARCH_QUERY");
        assert.equal(json.message, "Search query is required");
      }
    }
  });

  await t.test("query longer than the maximum is rejected", async () => {
    const response = await post("/v1/search", { query: "a".repeat(env.maxSearchQueryLength + 1) });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).errorCode, "INVALID_SEARCH_QUERY");
  });

  await t.test("topK, rerankTopN, filters and summary style are validated", async () => {
    for (const body of [
      { query: "q", topK: 101 }, { query: "q", filters: { minYearsExperience: "3" } },
      { query: "q", options: { rerankTopN: 21 } }, { query: "q", options: { summaryStyle: "long" } }
    ]) {
      const path = "topK" in body ? "/v1/search/bm25" : "/v1/search";
      assert.equal((await post(path, body)).status, 400);
    }
  });

  await t.test("oversized body returns 413", async () => {
    const response = await post("/v1/search", JSON.stringify({ query: "q", pad: "x".repeat(300 * 1024) }), true);
    assert.equal(response.status, 413);
    assert.equal((await response.json()).errorCode, "REQUEST_TOO_LARGE");
  });

  await t.test("rerank candidate IDs must be valid and bounded", async () => {
    const tooMany = Array.from({ length: 51 }, () => ({ resumeId: "a".repeat(24) }));
    for (const candidates of [[{ resumeId: "not-an-id" }], tooMany]) {
      assert.equal((await post("/v1/search/rerank", { query: "q", candidates })).status, 400);
    }
  });
});
