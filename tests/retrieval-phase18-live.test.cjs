const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { connectDatabase, disconnectDatabase } = require("../dist/config/database");

// Requires an already-ingested sample resume. Run with RUN_LIVE_RETRIEVAL_TEST=1.
// Override the expected candidate with LIVE_EXPECTED_NAME (default: Rajesh Mohan Kumar).
test("live end-to-end /v1/search against ingested sample resume", {
  skip: process.env.RUN_LIVE_RETRIEVAL_TEST !== "1",
  timeout: 120000
}, async () => {
  assert.ok(env.openAiApiKey, "openAI_API_KEY must be configured");
  assert.ok(env.mongodbUri, "MONGODB_URI must be configured");
  const expectedName = (process.env.LIVE_EXPECTED_NAME || "Rajesh Mohan Kumar").toLowerCase();
  const { app } = require("../dist/app");
  await connectDatabase();
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "Senior QA architect with RAG, DeepEval and MCP experience",
        options: { summarize: true }
      })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.ok(body.results.length >= 1);
    assert.ok(
      body.results.some((r) => r.name.toLowerCase().includes(expectedName)),
      `expected ${expectedName} in results`
    );
    body.results.forEach((r, index) => {
      assert.equal(r.rank, index + 1);
      assert.ok(r.sources.length > 0 && r.sources.every((s) => s === "bm25" || s === "vector"));
      assert.ok(Object.values(r).every((v) => v !== null && v !== undefined));
    });
    assert.ok(body.results.some((r) => r.summary.length > 0), "expected at least one summary");
  } finally {
    await new Promise((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
    await disconnectDatabase();
  }
});
