const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");
const { ResumeRepository } = require("../dist/modules/retrieval/repositories/ResumeRepository");

const localFetch = global.fetch;

test("search logs request id, component timings and fallbacks without secrets", async (t) => {
  const old = { key: env.openAiApiKey, model: env.openAiEmbedModel, dimension: env.embeddingDimension };
  env.openAiApiKey = "super-secret-key";
  env.openAiEmbedModel = "text-embedding-3-small";
  env.embeddingDimension = 2;
  t.after(() => {
    env.openAiApiKey = old.key;
    env.openAiEmbedModel = old.model;
    env.embeddingDimension = old.dimension;
  });

  const id = new ObjectId();
  t.mock.method(global, "fetch", async (url) =>
    String(url).includes("embeddings")
      ? Response.json({ data: [{ embedding: [1, 0] }] })
      : new Response("fail", { status: 500 }));
  t.mock.method(database, "getDatabase", () => ({
    collection: () => ({
      listSearchIndexes(indexName) {
        const type = indexName === env.vectorSearchIndex ? "vectorSearch" : "search";
        return { next: async () => ({ type, queryable: true }) };
      },
      aggregate(stages) {
        const first = stages[0];
        const rows = "$vectorSearch" in first
          ? [{ _id: id, name: "Synthetic", role: "QA", vectorScore: 0.9, headText: "SECRET RESUME BODY" }]
          : "$match" in first
            ? [{ _id: id, name: "Synthetic", role: "QA", company: "Acme", totalExperience: 6, skills: ["Selenium"] }]
            : [{ _id: id, name: "Synthetic", role: "QA", skills: ["Selenium"], score: 4 }];
        return { toArray: async () => rows };
      }
    })
  }));
  const logs = [];
  t.mock.method(console, "log", (line) => logs.push(String(line)));
  t.mock.method(console, "warn", (line) => logs.push(String(line)));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const response = await localFetch(`http://127.0.0.1:${server.address().port}/v1/search`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": "req-16" },
    body: JSON.stringify({ query: "selenium" })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).requestId, "req-16");
  await new Promise((resolve) => setTimeout(resolve, 20));

  const entries = logs.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  const request = entries.find((entry) => entry.endpoint === "/v1/search" && entry.statusCode === 200);
  assert.equal(request.requestId, "req-16");
  assert.equal(request.method, "POST");
  assert.equal(typeof request.durationMs, "number");
  assert.deepEqual(Object.keys(request.componentTimings), ["embeddingMs", "bm25Ms", "vectorMs", "rerankMs", "summarizeMs"]);

  const fallback = entries.find((entry) => entry.event === "SEARCH_FALLBACK");
  assert.equal(fallback.requestId, "req-16");
  assert.equal(fallback.fallback, "LLM_RERANK_FAILED");

  const text = logs.join("\n");
  assert.ok(!text.includes("super-secret-key"));
  assert.ok(!text.includes("SECRET RESUME BODY"));
});

test("candidate profile logs redact identifiers on success and errors", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (line) => logs.push(String(line)));
  t.mock.method(console, "error", (line) => logs.push(String(line)));
  t.mock.method(ResumeRepository.prototype, "findById", async (id) => {
    if (id === "f".repeat(24)) throw new Error("synthetic failure");
    if (id === "e".repeat(24)) return null;
    return { _id: { toString: () => id }, skills: [] };
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  const ids = ["a".repeat(24), "e".repeat(24), "f".repeat(24)];
  for (const [index, id] of ids.entries()) {
    const response = await localFetch(`${base}/v1/candidate/${id}?private=secret`, {
      headers: { "x-request-id": `profile-${index}` }
    });
    assert.equal(response.status, [200, 404, 500][index]);
  }
  const unknown = await localFetch(`${base}/v1/candidate/${ids[0]}/extra`);
  assert.equal(unknown.status, 404);
  const entries = logs.map((line) => JSON.parse(line));
  for (const entry of entries) {
    assert.equal(entry.endpoint, "/v1/candidate/:id");
    if (entry.path) assert.equal(entry.path, "/v1/candidate/:id");
  }
  assert.ok(entries.some((entry) => entry.requestId === "profile-2" && entry.errorCode === "INTERNAL_SERVER_ERROR"));
  for (const value of [...ids, "private=secret"]) assert.ok(!logs.join("\n").includes(value));
});
