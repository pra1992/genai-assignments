const { test } = require("node:test");
const assert = require("node:assert/strict");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

test("retrieval readiness endpoint", async (t) => {
  const originalModel = env.openAiEmbedModel;
  const originalDimension = env.embeddingDimension;
  env.openAiEmbedModel = "text-embedding-3-small";
  env.embeddingDimension = 3;
  t.after(() => {
    env.openAiEmbedModel = originalModel;
    env.embeddingDimension = originalDimension;
  });

  let state;
  t.mock.method(database, "getDatabase", () => state.database);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/v1/search/readiness`;

  function setCollection(resumeCount, resumesWithEmbedding, compatible) {
    state = {
      database: {
        collection(name) {
          assert.equal(name, "resumes");
          return {
            async countDocuments(filter) {
              if (Object.keys(filter).length === 0) return resumeCount;
              assert.deepEqual(filter, {
                embedding: { $type: "array" },
                "embedding.0": { $exists: true }
              });
              return resumesWithEmbedding;
            },
            async findOne(filter, options) {
              assert.equal(filter.embeddingModel, env.openAiEmbedModel);
              assert.equal(filter.embeddingDimension, env.embeddingDimension);
              assert.deepEqual(filter.$expr.$cond[0], { $isArray: "$embedding" });
              assert.deepEqual(filter.$expr.$cond[1].$and[0], {
                $eq: [{ $size: "$embedding" }, env.embeddingDimension]
              });
              assert.ok(filter.$expr.$cond[1].$and[1].$allElementsTrue);
              assert.deepEqual(options.projection, { _id: 1 });
              return compatible ? { _id: "resume-id" } : null;
            }
          };
        }
      }
    };
  }

  await t.test("returns 200 only for a compatible stored embedding", async () => {
    setCollection(2, 1, true);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ready: true,
      collection: "resumes",
      resumeCount: 2,
      resumesWithEmbedding: 1,
      embeddingModel: "text-embedding-3-small",
      embeddingDimension: 3
    });
  });

  await t.test("reports missing embeddings", async () => {
    setCollection(0, 0, false);
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      ready: false,
      reason: "No ingested resume embeddings are available"
    });
  });

  await t.test("rejects embeddings without a compatible model and dimension", async () => {
    setCollection(1, 1, false);
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      ready: false,
      reason: "No resume embeddings match the configured model and dimension"
    });
  });

  await t.test("reports a missing database connection", async () => {
    state = { database: null };
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorCode, "DB_CONNECTION_FAILED");
  });

  await t.test("reports an invalid embedding configuration", async () => {
    setCollection(1, 1, true);
    env.embeddingDimension = 0;
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorCode, "INVALID_EMBEDDING_CONFIG");
    env.embeddingDimension = 3;
  });
});
