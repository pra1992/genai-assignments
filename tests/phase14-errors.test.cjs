const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");

env.maxUploadSizeMb = 1024 / (1024 * 1024);
env.useLlmParser = false;
env.openAiApiKey = "test-key";

const { app } = require("../dist/app");
const { ResumeParserService } = require("../dist/modules/ingestion/services/ResumeParserService");
const { AlgorithmResumeParser } = require("../dist/modules/ingestion/services/AlgorithmResumeParser");
const { EmbeddingService } = require("../dist/modules/ingestion/services/EmbeddingService");
const { ResumeIngestionRepository } = require("../dist/modules/ingestion/repositories/ResumeIngestionRepository");
const httpFetch = global.fetch;

test("Phase 14 ingestion errors", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/v1/resume`;

  async function check(path, options, status, code, message) {
    const response = await httpFetch(`${base}${path}`, options);
    const body = await response.json();
    assert.equal(response.status, status);
    assert.deepEqual(body, {
      success: false,
      requestId: response.headers.get("x-request-id"),
      errorCode: code,
      message
    });
    assert.ok(body.requestId);
  }

  function upload(name = "resume.pdf", type = "application/pdf", size = 10) {
    const body = new FormData();
    body.append("file", new Blob([Buffer.alloc(size)], { type }), name);
    return { method: "POST", body };
  }

  function json(body) {
    return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  }

  await t.test("missing file has a consistent contract", async () => {
    for (const route of ["/upload", "/extract", "/inject"]) {
      await check(route, { method: "POST" }, 400, "FILE_REQUIRED", "Resume PDF is required");
    }
  });

  await t.test("invalid and oversized uploads", async () => {
    await check("/inject", upload("resume.txt", "text/plain"), 415, "INVALID_FILE_TYPE", "Only PDF files are allowed");
    await check("/inject", upload("resume.pdf", "application/pdf", 2048), 413, "FILE_TOO_LARGE", "Resume exceeds maximum upload size");
  });

  await t.test("malformed JSON receives a request ID", async () => {
    await check("/clean", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }, 400, "INVALID_JSON", "Invalid JSON request body");
  });

  await t.test("invalid embedding remains explicit", async () => {
    await check("/store", json({ fileName: "resume.pdf", rawText: "sample", resume: {}, embedding: [1] }), 422, "INVALID_EMBEDDING", `embedding must contain ${env.embeddingDimension} finite numbers`);
  });

  await t.test("missing names are rejected before embedding or storing", async (t) => {
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "sample resume");
    t.mock.method(EmbeddingService.prototype, "generateEmbedding", async () => {
      assert.fail("Embedding should not run when the name is missing");
    });
    await check("/inject", upload(), 422, "RESUME_NAME_REQUIRED", "Resume name is required; review and provide a name");
    for (const name of [null, "", "   "]) {
      await check("/store", json({
        fileName: "resume.pdf",
        rawText: "sample",
        resume: { name },
        embedding: Array(env.embeddingDimension).fill(0)
      }), 422, "RESUME_NAME_REQUIRED", "Resume name is required; review and provide a name");
    }
  });

  await t.test("extraction errors map to 422", async (t) => {
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => { throw new Error("pdf failure"); });
    await check("/inject", upload(), 422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
    await check("/extract", upload(), 422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
  });

  await t.test("empty extracted text maps to 422", async (t) => {
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "  ");
    await check("/inject", upload(), 422, "RESUME_EXTRACTION_FAILED", "Resume extraction failed");
  });

  await t.test("parsing errors map to 422", async (t) => {
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "sample resume");
    t.mock.method(AlgorithmResumeParser.prototype, "parseResume", () => { throw new Error("parse failure"); });
    await check("/inject", upload(), 422, "RESUME_PARSE_FAILED", "Resume parsing failed");
    await check("/parse", json({ rawText: "sample resume" }), 422, "RESUME_PARSE_FAILED", "Resume parsing failed");
  });

  await t.test("invalid upstream JSON maps to embedding failure", async (t) => {
    t.mock.method(global, "fetch", async () => new Response("invalid JSON", { status: 200 }));
    await check("/embed", json({ rawText: "sample resume" }), 502, "EMBEDDING_FAILED", "openAI embedding failed");
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "Alex Sample\nsample resume");
    await check("/inject", upload(), 502, "EMBEDDING_FAILED", "openAI embedding failed");
  });

  await t.test("database errors map to ingestion failure", async (t) => {
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "Alex Sample\nsample resume");
    t.mock.method(EmbeddingService.prototype, "generateEmbedding", async () => ({
      model: "test-model", dimension: env.embeddingDimension, embedding: Array(env.embeddingDimension).fill(0)
    }));
    t.mock.method(ResumeIngestionRepository.prototype, "insertResume", async () => { throw new Error("database failure"); });
    await check("/inject", upload(), 500, "INGESTION_FAILED", "Resume ingestion failed");
    await check("/store", json({ fileName: "resume.pdf", rawText: "sample", resume: {}, embedding: Array(env.embeddingDimension).fill(0) }), 500, "INGESTION_FAILED", "Resume ingestion failed");
  });

  await t.test("successful ingestion keeps its response shape", async (t) => {
    t.mock.method(ResumeParserService.prototype, "extractTextFromPdf", async () => "Alex Sample\nsample resume");
    t.mock.method(EmbeddingService.prototype, "generateEmbedding", async () => ({
      model: "test-model", dimension: env.embeddingDimension, embedding: Array(env.embeddingDimension).fill(0)
    }));
    t.mock.method(ResumeIngestionRepository.prototype, "insertResume", async () => ({
      resumeId: "test-id", duplicate: false
    }));
    const response = await httpFetch(`${base}/inject`, upload());
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.resumeId, "test-id");
    assert.equal(body.data.embeddingDimension, env.embeddingDimension);
    assert.equal(typeof body.timings.totalMs, "number");
  });
});
