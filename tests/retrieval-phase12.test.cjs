const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

test("summarize endpoint", async (t) => {
  const oldKey = env.openAiApiKey;
  env.openAiApiKey = "test-key";
  t.after(() => { env.openAiApiKey = oldKey; });
  const bodies = [];
  let status = 200;
  t.mock.method(global, "fetch", async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: { content: " Strong fit. " } }] }, { status });
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search/summarize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const valid = { query: "QA architect", candidate: { resumeId: "A", snippet: "RAG, DeepEval" } };

  await t.test("returns resumeId and trimmed summary; maxTokens is enforced", async () => {
    const response = await post({ ...valid, style: "short", maxTokens: 150 });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { resumeId: "A", summary: "Strong fit." });
    assert.equal(bodies.at(-1).max_completion_tokens, 150);
  });

  await t.test("rejects invalid input", async () => {
    for (const body of [
      {}, { ...valid, style: "long" }, { ...valid, maxTokens: 5000 },
      { query: "q", candidate: { resumeId: "A" } }, { query: "q", candidate: "x" }
    ]) {
      assert.equal((await post(body)).status, 400);
    }
  });

  await t.test("provider failure returns 502", async () => {
    status = 500;
    assert.equal((await post(valid)).status, 502);
  });
});
