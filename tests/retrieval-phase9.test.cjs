const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");
const { mergeCandidates, toSnippet, MAX_SNIPPET_LENGTH } = require("../dist/modules/retrieval/utils/deduplicate");

const localFetch = global.fetch;

test("merge keeps one entry per resume with combined sources and scores", () => {
  const c = (resumeId, source, extra = {}) => ({ resumeId, name: null, role: null, sources: [source], ...extra });
  const pool = mergeCandidates(
    [c("A", "bm25", { bm25Score: 5 }), c("B", "bm25", { bm25Score: 4 }), c("C", "bm25")],
    [c("B", "vector", { vectorScore: 0.9, name: "Bee" }), c("D", "vector"), c("A", "vector", { vectorScore: 0.8 })]
  );
  assert.deepEqual(pool.map((x) => x.resumeId), ["A", "B", "C", "D"]);
  assert.deepEqual(pool[0].sources, ["bm25", "vector"]);
  assert.equal(pool[0].bm25Score, 5);
  assert.equal(pool[0].vectorScore, 0.8);
  assert.equal(pool[1].name, "Bee");
  assert.deepEqual(pool[2].sources, ["bm25"]);
});

test("snippets are whitespace-collapsed and size-limited", () => {
  assert.equal(toSnippet("a \n\n b"), "a b");
  assert.equal(toSnippet("   "), undefined);
  assert.ok(toSnippet("x".repeat(5000)).length <= MAX_SNIPPET_LENGTH);
});

test("candidate pool endpoint", async (t) => {
  const old = { key: env.openAiApiKey, model: env.openAiEmbedModel, dimension: env.embeddingDimension };
  env.openAiApiKey = "test-key";
  env.openAiEmbedModel = "text-embedding-3-small";
  env.embeddingDimension = 3;
  t.after(() => {
    env.openAiApiKey = old.key;
    env.openAiEmbedModel = old.model;
    env.embeddingDimension = old.dimension;
  });

  const a = new ObjectId();
  const b = new ObjectId();
  const c = new ObjectId();
  t.mock.method(global, "fetch", async () => Response.json({ data: [{ embedding: [0.1, -0.2, 0.3] }] }));
  t.mock.method(database, "getDatabase", () => ({
    collection: () => ({
      listSearchIndexes(indexName) {
        return { next: async () => ({ type: indexName === env.vectorSearchIndex ? "vectorSearch" : "search", queryable: true }) };
      },
      find() {
        return { toArray: async () => [{ _id: c, embedding: [0.1, -0.2, 0.3] }] };
      },
      aggregate(stages) {
        const head = "Jane Doe\n\nQA   Engineer\n" + "x".repeat(4000);
        const limit = stages.find((stage) => stage.$limit)?.$limit;
        return {
          toArray: async () => "$vectorSearch" in stages[0]
            ? [{ _id: a, name: "Jane", role: "QA", headText: head, vectorScore: 0.9 },
               { _id: b, name: "Bob", role: "Dev", headText: "Bob", vectorScore: 0.7 }]
            : [{ _id: a, name: "Jane", role: "QA", skills: ["Selenium"], headText: head, score: 7 },
               { _id: c, name: "Cy", role: "QA", headText: "Cy", score: 3 }].slice(0, limit)
        };
      }
    })
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search/candidates`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  const response = await post({ query: "selenium tests", topK: 5 });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.mode, "candidate-pool");
  assert.equal(body.count, 3);
  const [first, second, third] = body.candidates;
  assert.equal(first.resumeId, a.toString());
  assert.deepEqual(first.sources, ["bm25", "vector"]);
  assert.equal(first.bm25Score, 7);
  assert.equal(first.vectorScore, 0.9);
  assert.ok(first.snippet.length <= MAX_SNIPPET_LENGTH);
  assert.equal(second.resumeId, c.toString());
  assert.deepEqual(second.sources, ["bm25"]);
  assert.ok(Math.abs(second.vectorScore - 1) < 1e-9);
  assert.equal(third.resumeId, b.toString());
  assert.deepEqual(third.sources, ["vector"]);
  assert.equal(third.bm25Score, 0);
  for (const candidate of body.candidates) {
    assert.ok(Object.values(candidate).every((value) => value !== null && value !== undefined));
  }
  assert.equal((await post({})).status, 400);
});
