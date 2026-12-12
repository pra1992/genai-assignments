const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

const ID_A = "a".repeat(24);
const ID_B = "b".repeat(24);

test("rerank endpoint", async (t) => {
  const oldKey = env.openAiApiKey;
  env.openAiApiKey = "test-key";
  t.after(() => { env.openAiApiKey = oldKey; });
  let content = JSON.stringify({ ranking: [{ resumeId: ID_B, reason: "best" }, { resumeId: "X", reason: "invented" }] });
  t.mock.method(global, "fetch", async () => Response.json({ choices: [{ message: { content } }] }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search/rerank`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  await t.test("returns ranked subset with scores, reasons and model, no nulls", async () => {
    const response = await post({
      query: "selenium", topK: 10,
      candidates: [{ resumeId: ID_A, snippet: "a" }, { resumeId: ID_B, snippet: "b" }]
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.model, env.openAiChatModel);
    assert.deepEqual(body.results.map((r) => r.resumeId), [ID_B, ID_A]);
    assert.deepEqual(body.results.map((r) => r.rank), [1, 2]);
    for (const r of body.results) {
      assert.equal(typeof r.relevanceScore, "number");
      assert.ok(r.reason.length > 0);
    }
  });

  await t.test("invalid LLM JSON returns 502", async () => {
    content = "not json";
    const response = await post({ query: "q", candidates: [{ resumeId: ID_A }] });
    assert.equal(response.status, 502);
  });

  await t.test("rejects invalid input", async () => {
    for (const body of [{}, { query: "q" }, { query: "q", candidates: [{}] }, { query: "q", candidates: [{ resumeId: ID_A }], topK: 50 }]) {
      assert.equal((await post(body)).status, 400);
    }
    const bad = await post({ query: "q", candidates: [{ resumeId: "A" }] });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).errorCode, "INVALID_CANDIDATE_ID");
  });
});
