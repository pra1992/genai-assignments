const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

test("hybrid search endpoint", async (t) => {
  const old = { key: env.openAiApiKey, model: env.openAiEmbedModel, dimension: env.embeddingDimension };
  env.openAiApiKey = "test-key";
  env.openAiEmbedModel = "text-embedding-3-small";
  env.embeddingDimension = 3;
  t.after(() => {
    env.openAiApiKey = old.key;
    env.openAiEmbedModel = old.model;
    env.embeddingDimension = old.dimension;
  });

  const id = new ObjectId();
  let embeddingCalls = 0;
  t.mock.method(global, "fetch", async () => {
    embeddingCalls += 1;
    return Response.json({ data: [{ embedding: [0.1, -0.2, 0.3] }] });
  });
  t.mock.method(database, "getDatabase", () => ({
    collection: () => ({
      listSearchIndexes(indexName) {
        const type = indexName === env.vectorSearchIndex ? "vectorSearch" : "search";
        return { next: async () => ({ type, queryable: true }) };
      },
      aggregate(stages) {
        const isVector = "$vectorSearch" in stages[0];
        return {
          toArray: async () => [isVector
            ? { _id: id, name: "Synthetic Candidate", role: "QA Engineer", vectorScore: 0.88 }
            : { _id: id, name: "Synthetic Candidate", role: "QA Engineer", skills: ["Selenium"], score: 8.4 }]
        };
      }
    })
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search/hybrid`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  await t.test("returns both result lists with separate scores and timings", async () => {
    const response = await post({ query: "selenium tests", topK: 5, filters: { minYearsExperience: 1 } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.mode, "hybrid-debug");
    assert.deepEqual(body.bm25, [{
      resumeId: id.toString(), name: "Synthetic Candidate", role: "QA Engineer",
      score: 8.4, matchedSkills: ["Selenium"]
    }]);
    assert.deepEqual(body.vector, [{
      resumeId: id.toString(), name: "Synthetic Candidate", role: "QA Engineer", score: 0.88
    }]);
    assert.deepEqual(Object.keys(body.timings), ["bm25Ms", "embeddingMs", "vectorMs"]);
    assert.equal(embeddingCalls, 1);
  });

  await t.test("rejects invalid input before searching", async () => {
    const previousCalls = embeddingCalls;
    for (const body of [{}, { query: "x", topK: 101 }, { query: "x", filters: { city: "a" } }]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal(embeddingCalls, previousCalls);
  });
});
