const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

test("vector search endpoint", async (t) => {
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
  let pipeline;
  let embeddingCalls = 0;
  let aggregateCalls = 0;
  let indexReady = true;
  let searchFails = false;
  let vector = [0.1, -0.2, 0.3];
  t.mock.method(global, "fetch", async (_url, options) => {
    embeddingCalls += 1;
    assert.deepEqual(JSON.parse(options.body), {
      model: "text-embedding-3-small",
      input: "automated browser tests"
    });
    return Response.json({ data: [{ embedding: vector }] });
  });
  t.mock.method(database, "getDatabase", () => ({
    collection(name) {
      assert.equal(name, "resumes");
      return {
        listSearchIndexes(indexName) {
          assert.equal(indexName, env.vectorSearchIndex);
          return { next: async () => indexReady ? { type: "vectorSearch", queryable: true } : null };
        },
        aggregate(stages) {
          aggregateCalls += 1;
          if (searchFails) throw new Error("database failure");
          pipeline = stages;
          return { toArray: async () => [{ _id: id, name: "Synthetic Candidate", role: "QA Engineer", vectorScore: 0.9 }] };
        }
      };
    }
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search/vector`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  await t.test("generates one query embedding and returns ranked results", async () => {
    const response = await post({ query: "automated browser tests", topK: 5 });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      mode: "vector", count: 1,
      results: [{ resumeId: id.toString(), name: "Synthetic Candidate", role: "QA Engineer", vectorScore: 0.9 }]
    });
    assert.equal(embeddingCalls, 1);
    assert.deepEqual(pipeline[0].$vectorSearch, {
      index: env.vectorSearchIndex,
      path: "embedding",
      queryVector: [0.1, -0.2, 0.3],
      numCandidates: 200,
      limit: 5,
      filter: { $and: [
        { embeddingModel: { $eq: "text-embedding-3-small" } },
        { embeddingDimension: { $eq: 3 } }
      ] }
    });
    assert.deepEqual(pipeline[1], { $match: { embeddingModel: "text-embedding-3-small", embeddingDimension: 3 } });
  });

  await t.test("rejects invalid input without calling the embedding service", async () => {
    const previousCalls = embeddingCalls;
    for (const body of [
      {}, { query: " " }, { query: "automated browser tests", topK: 0 },
      { query: "automated browser tests", filters: { minYearsExperience: 3 } }
    ]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal(embeddingCalls, previousCalls);
  });

  await t.test("reports provider dimension errors before querying the index", async () => {
    const previousCalls = aggregateCalls;
    vector = [0.1];
    const response = await post({ query: "automated browser tests" });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).errorCode, "EMBEDDING_FAILED");
    assert.equal(aggregateCalls, previousCalls);
    vector = [0.1, -0.2, 0.3];
  });

  await t.test("reports unavailable vector index", async () => {
    indexReady = false;
    const response = await post({ query: "automated browser tests" });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorCode, "VECTOR_INDEX_NOT_READY");
  });

  await t.test("reports vector search failures", async () => {
    indexReady = true;
    searchFails = true;
    const response = await post({ query: "automated browser tests" });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).errorCode, "VECTOR_SEARCH_FAILED");
  });
});
