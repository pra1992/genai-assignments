const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

test("final search endpoint", async (t) => {
  const old = { key: env.openAiApiKey, model: env.openAiEmbedModel, dimension: env.embeddingDimension };
  env.openAiApiKey = "test-key";
  env.openAiEmbedModel = "text-embedding-3-small";
  env.embeddingDimension = 2;
  t.after(() => {
    env.openAiApiKey = old.key;
    env.openAiEmbedModel = old.model;
    env.embeddingDimension = old.dimension;
  });

  const id = new ObjectId();
  t.mock.method(global, "fetch", async (url, options) => {
    if (String(url).includes("embeddings")) return Response.json({ data: [{ embedding: [1, 0] }] });
    const body = JSON.parse(options.body);
    if (body.response_format) {
      return Response.json({ choices: [{ message: { content: JSON.stringify({ ranking: [{ resumeId: id.toString(), reason: "ok" }] }) } }] });
    }
    return Response.json({ choices: [{ message: { content: "Strong fit." } }] });
  });
  t.mock.method(database, "getDatabase", () => ({
    collection: () => ({
      listSearchIndexes(indexName) {
        const type = indexName === env.vectorSearchIndex ? "vectorSearch" : "search";
        return { next: async () => ({ type, queryable: true }) };
      },
      aggregate(stages) {
        const first = stages[0];
        const rows = "$vectorSearch" in first
          ? [{ _id: id, name: "Synthetic", role: "QA", vectorScore: 0.9 }]
          : "$match" in first
            ? [{ _id: id, name: "Synthetic", role: "QA", company: "Acme", totalExperience: 6, skills: ["Selenium"] }]
            : [{ _id: id, name: "Synthetic", role: "QA", skills: ["Selenium"], score: 4 }];
        return { toArray: async () => rows };
      }
    })
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  await t.test("returns ranked results with summary, timings and no nulls", async () => {
    const response = await post({
      query: "selenium", filters: { minYearsExperience: 3 },
      options: { bm25TopK: 20, vectorTopK: 20, rerankTopN: 10, finalTopK: 5, summarize: true, summaryStyle: "short" }
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.query, "selenium");
    assert.deepEqual(body.results, [{
      rank: 1, resumeId: id.toString(), name: "Synthetic", role: "QA", company: "Acme",
      totalExperience: 6, skills: ["Selenium"], sources: ["bm25", "vector"], summary: "Strong fit."
    }]);
    assert.equal(body.degraded, false);
    assert.deepEqual(body.warnings, []);
    assert.ok(!JSON.stringify(body).includes("null"));
    assert.deepEqual(Object.keys(body.timings), ["embeddingMs", "bm25Ms", "vectorMs", "rerankMs", "summarizeMs", "totalMs"]);
  });

  await t.test("rejects invalid input", async () => {
    for (const body of [
      {}, { query: "q", options: { finalTopK: 0 } }, { query: "q", options: { nope: 1 } },
      { query: "q", filters: { city: "x" } }, { query: "q", options: [] }
    ]) {
      assert.equal((await post(body)).status, 400);
    }
  });
});
