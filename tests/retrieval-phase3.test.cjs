const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");

const localFetch = global.fetch;

test("query embedding endpoint", async (t) => {
  const original = {
    key: env.openAiApiKey,
    model: env.openAiEmbedModel,
    dimension: env.embeddingDimension
  };
  env.openAiApiKey = "test-key";
  env.openAiEmbedModel = "text-embedding-3-small";
  env.embeddingDimension = 3;
  t.after(() => {
    env.openAiApiKey = original.key;
    env.openAiEmbedModel = original.model;
    env.embeddingDimension = original.dimension;
  });

  let upstreamCalls = 0;
  let providerResult = { data: [{ embedding: [0.1, -0.2, 0.3] }] };
  t.mock.method(global, "fetch", async (url, options) => {
    upstreamCalls += 1;
    assert.equal(url, "https://api.openai.com/v1/embeddings");
    assert.deepEqual(JSON.parse(options.body), {
      model: "text-embedding-3-small",
      input: "Automation engineer with Selenium"
    });
    return Response.json(providerResult);
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/v1/embeddings`;
  const post = (body) => localFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  await t.test("generates a query vector with the configured model", async () => {
    const response = await post({
      model: "text-embedding-3-small",
      input: "Automation engineer with Selenium"
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      model: "text-embedding-3-small",
      dimension: 3,
      embedding: [0.1, -0.2, 0.3]
    });
    assert.equal(upstreamCalls, 1);
  });

  await t.test("defaults to the configured model when omitted", async () => {
    const response = await post({ input: "Automation engineer with Selenium" });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).model, "text-embedding-3-small");
    assert.equal(upstreamCalls, 2);
  });

  await t.test("rejects empty or non-string input without calling the provider", async () => {
    for (const input of ["", "  ", 42, null]) {
      const response = await post({ input });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).errorCode, "EMBEDDING_INPUT_REQUIRED");
    }
    assert.equal(upstreamCalls, 2);
  });

  await t.test("rejects a different or invalid model without calling the provider", async () => {
    for (const model of ["other-model", null]) {
      const response = await post({ model, input: "Automation engineer with Selenium" });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).errorCode, "EMBEDDING_MODEL_MISMATCH");
    }
    assert.equal(upstreamCalls, 2);
  });

  await t.test("rejects an invalid provider vector", async () => {
    providerResult = { data: [{ embedding: [0.1, "invalid", 0.3] }] };
    const response = await post({ input: "Automation engineer with Selenium" });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).errorCode, "EMBEDDING_FAILED");
  });
});
