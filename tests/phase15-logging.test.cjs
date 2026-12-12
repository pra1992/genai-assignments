const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");

env.useLlmParser = false;
env.openAiApiKey = "SENSITIVE_TEST_API_KEY";

const { app } = require("../dist/app");
const { ResumeParserService } = require("../dist/modules/ingestion/services/ResumeParserService");
const { EmbeddingService } = require("../dist/modules/ingestion/services/EmbeddingService");
const { ResumeIngestionRepository } = require("../dist/modules/ingestion/repositories/ResumeIngestionRepository");

test("Phase 15 request tracing", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => logs.push(args.join(" ")));
  t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "Alex Sample\nSENSITIVE_TEST_RESUME");
  t.mock.method(EmbeddingService.prototype, "generateEmbedding", async () => ({
    model: "test-model", dimension: 3, embedding: [0.123456, 0.234567, 0.345678]
  }));
  t.mock.method(ResumeIngestionRepository.prototype, "insertResume", async () => ({
    resumeId: "test-id", duplicate: false
  }));

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;

  function upload() {
    const body = new FormData();
    body.append("file", new Blob(["synthetic"], { type: "application/pdf" }), "resume.pdf");
    return body;
  }

  await t.test("successful ingestion logs the returned timings without payloads or query strings", async () => {
    const response = await fetch(`${base}/v1/resume/inject?token=SENSITIVE_TEST_QUERY`, {
      method: "POST",
      headers: { "x-request-id": "phase15-success" },
      body: upload()
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-request-id"), "phase15-success");
    assert.equal(body.requestId, response.headers.get("x-request-id"));
    const entry = logs.map((line) => JSON.parse(line)).find((line) => line.requestId === "phase15-success");
    assert.equal(entry.endpoint, "/v1/resume/inject");
    assert.equal(entry.fileName, "resume.pdf");
    assert.equal(entry.statusCode, 200);
    for (const key of ["extractMs", "cleanMs", "parseMs", "embeddingMs", "mongoInsertMs", "totalMs"]) {
      assert.equal(typeof entry[key], "number");
      assert.equal(entry[key], body.timings[key]);
    }
    const output = logs.join("\n");
    for (const secret of ["SENSITIVE_TEST_QUERY", "SENSITIVE_TEST_RESUME", "SENSITIVE_TEST_API_KEY", "0.123456"]) {
      assert.equal(output.includes(secret), false);
    }
  });

  await t.test("successful ingestion returns its generated request ID", async () => {
    const response = await fetch(`${base}/v1/resume/inject`, {
      method: "POST",
      body: upload()
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.ok(body.requestId);
    assert.equal(body.requestId, response.headers.get("x-request-id"));
    const entry = logs.map((line) => JSON.parse(line)).find((line) =>
      line.requestId === body.requestId && line.endpoint === "/v1/resume/inject"
    );
    assert.ok(entry);
  });

  await t.test("errors and generated request IDs are correlated", async () => {
    const response = await fetch(`${base}/v1/resume/inject`, { method: "POST" });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.ok(body.requestId);
    assert.equal(body.requestId, response.headers.get("x-request-id"));
    const entry = logs.map((line) => JSON.parse(line)).find((line) => line.requestId === body.requestId);
    assert.equal(entry.endpoint, "/v1/resume/inject");
    assert.equal(entry.statusCode, 400);
  });

  await t.test("partial timings survive an ingestion failure", async (t) => {
    t.mock.method(EmbeddingService.prototype, "generateEmbedding", async () => { throw new Error("failed"); });
    const response = await fetch(`${base}/v1/resume/inject`, {
      method: "POST", headers: { "x-request-id": "phase15-failure" }, body: upload()
    });
    const body = await response.json();
    assert.equal(response.status, 500);
    assert.equal(body.requestId, response.headers.get("x-request-id"));
    const entry = logs.map((line) => JSON.parse(line)).find((line) =>
      line.requestId === "phase15-failure" && line.endpoint
    );
    assert.equal(entry.fileName, "resume.pdf");
    assert.equal(entry.statusCode, 500);
    assert.equal(typeof entry.extractMs, "number");
    assert.equal(typeof entry.parseMs, "number");
    assert.equal(typeof entry.totalMs, "number");
    assert.equal(entry.mongoInsertMs, undefined);
  });

  await t.test("early errors, preflight and unknown routes get request IDs", async () => {
    const malformed = await fetch(`${base}/v1/resume/clean`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{"
    });
    const error = await malformed.json();
    assert.equal(malformed.status, 400);
    assert.equal(error.requestId, malformed.headers.get("x-request-id"));

    const preflight = await fetch(`${base}/v1/resume/inject`, {
      method: "OPTIONS",
      headers: { origin: "http://localhost", "access-control-request-method": "POST" }
    });
    assert.equal(preflight.status, 204);
    assert.ok(preflight.headers.get("x-request-id"));

    const missing = await fetch(`${base}/v1/unknown`);
    const missingBody = await missing.json();
    assert.equal(missing.status, 404);
    assert.equal(missingBody.requestId, missing.headers.get("x-request-id"));
  });
});
