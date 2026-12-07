const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { syntheticResumePdf } = require("./fixtures/syntheticResume.cjs");
const { env } = require("../dist/config/env");

env.openAiApiKey = "test-key";
env.embeddingDimension = 1536;
env.useLlmParser = false;

const database = require("../dist/config/database");
const { app } = require("../dist/app");
const localFetch = global.fetch;

test("ingestion API with synthetic PDF and isolated external services", async (t) => {
  const docs = [];
  const collection = {
    async findOne(query) {
      return docs.find((doc) => doc.fileName === query.fileName && doc.rawText === query.rawText) || null;
    },
    async insertOne(doc) {
      const insertedId = new ObjectId();
      docs.push({ ...doc, _id: insertedId });
      return { insertedId };
    }
  };
  t.mock.method(database, "getDatabase", () => ({ collection: () => collection }));
  t.mock.method(database, "getDatabaseStatus", async () => ({ connected: true, latencyMs: 1 }));
  t.mock.method(global, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.match(request.input, /Alex Sample/);
    return Response.json({ data: [{ embedding: Array(1536).fill(0.25) }] });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  const json = (body) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const upload = () => {
    const form = new FormData();
    form.append("file", new Blob([syntheticResumePdf()], { type: "application/pdf" }), "synthetic.pdf");
    return { method: "POST", body: form };
  };

  await t.test("health endpoints", async () => {
    const health = await localFetch(`${base}/health`);
    const db = await localFetch(`${base}/health/db`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, "ok");
    assert.equal(db.status, 200);
    assert.equal((await db.json()).connected, true);
  });

  await t.test("PDF extraction, skills and parsing", async () => {
    const extraction = await localFetch(`${base}/resume/extract`, upload());
    const extracted = await extraction.json();
    assert.equal(extraction.status, 200);
    assert.match(extracted.rawText, /Alex Sample/);
    assert.match(extracted.rawText, /Software Engineer/);

    const skillsResponse = await localFetch(`${base}/resume/skills`, json({ rawText: extracted.rawText }));
    const skills = await skillsResponse.json();
    assert.equal(skillsResponse.status, 200);
    assert.ok(skills.skills.includes("Python"));
    assert.ok(skills.skills.includes("MongoDB"));

    const parseResponse = await localFetch(`${base}/resume/parse`, json({ rawText: extracted.rawText }));
    const parsed = await parseResponse.json();
    assert.equal(parseResponse.status, 200);
    assert.equal(parsed.resume.name, "Alex Sample");
    assert.equal(parsed.resume.role, "Software Engineer");
    assert.ok(parsed.resume.skills.includes("Python"));
  });

  await t.test("embedding and store endpoints", async () => {
    const embeddingResponse = await localFetch(`${base}/resume/embed`, json({ name: "Alex Sample", rawText: "Alex Sample Python" }));
    const embedding = await embeddingResponse.json();
    assert.equal(embeddingResponse.status, 200);
    assert.equal(embedding.embedding.length, 1536);
    const storedResponse = await localFetch(`${base}/resume/store`, json({
      fileName: "store-test.pdf",
      rawText: "Alex Sample Python",
      resume: { name: "Alex Sample", skills: ["Python"] },
      embedding: embedding.embedding
    }));
    const stored = await storedResponse.json();
    assert.equal(storedResponse.status, 200);
    const doc = docs.find((item) => item._id.toString() === stored.resumeId);
    assert.equal(doc.name, "Alex Sample");
    assert.equal(doc.embedding.length, 1536);
  });

  await t.test("complete PDF ingestion persists parsed fields and vector", async () => {
    const response = await localFetch(`${base}/resume/inject`, upload());
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.ok(ObjectId.isValid(result.resumeId));
    const doc = docs.find((item) => item._id.toString() === result.resumeId);
    assert.ok(doc);
    assert.equal(doc.name, "Alex Sample");
    assert.equal(doc.role, "Software Engineer");
    assert.ok(doc.skills.includes("Python"));
    assert.ok(doc.skills.includes("MongoDB"));
    assert.equal(doc.embedding.length, 1536);
    assert.equal(doc.embeddingDimension, 1536);
    assert.equal(doc.embeddingModel, env.openAiEmbedModel);
    assert.equal(result.requestId, response.headers.get("x-request-id"));
  });

  await t.test("batch endpoint ingests multiple PDF files", async () => {
    const form = new FormData();
    form.append("files", new Blob([syntheticResumePdf()], { type: "application/pdf" }), "batch-one.pdf");
    form.append("files", new Blob([syntheticResumePdf()], { type: "application/pdf" }), "batch-two.pdf");

    const response = await localFetch(`${base}/resume/inject/batch`, {
      method: "POST",
      body: form
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.success, true);
    assert.deepEqual(result.counts, { submitted: 2, succeeded: 2, failed: 0 });
    assert.equal(result.results.length, 2);
    for (const item of result.results) {
      assert.equal(item.success, true);
      assert.ok(ObjectId.isValid(item.resumeId));
      assert.ok(docs.some((doc) => doc._id.toString() === item.resumeId));
    }
  });

  await t.test("batch endpoint validates required files and the 10-file limit", async () => {
    const emptyResponse = await localFetch(`${base}/resume/inject/batch`, {
      method: "POST",
      body: new FormData()
    });
    const emptyResult = await emptyResponse.json();
    assert.equal(emptyResponse.status, 400);
    assert.equal(emptyResult.errorCode, "FILE_REQUIRED");

    const form = new FormData();
    for (let index = 0; index < 11; index += 1) {
      form.append(
        "files",
        new Blob([syntheticResumePdf()], { type: "application/pdf" }),
        `too-many-${index}.pdf`
      );
    }

    const tooManyResponse = await localFetch(`${base}/resume/inject/batch`, {
      method: "POST",
      body: form
    });
    const tooManyResult = await tooManyResponse.json();
    assert.equal(tooManyResponse.status, 400);
    assert.equal(tooManyResult.errorCode, "FILE_COUNT_EXCEEDED");
  });

  await t.test("batch endpoint rejects non-PDF files", async () => {
    const form = new FormData();
    form.append(
      "files",
      new Blob(["not a PDF"], { type: "text/plain" }),
      "resume.txt"
    );

    const response = await localFetch(`${base}/resume/inject/batch`, {
      method: "POST",
      body: form
    });
    const result = await response.json();

    assert.equal(response.status, 415);
    assert.equal(result.errorCode, "INVALID_FILE_TYPE");
  });

  await t.test("batch endpoint reports per-file ingestion failures", async () => {
    const form = new FormData();
    form.append("files", new Blob([syntheticResumePdf()], { type: "application/pdf" }), "valid.pdf");
    form.append("files", new Blob(["not a valid PDF"], { type: "application/pdf" }), "invalid.pdf");

    const response = await localFetch(`${base}/resume/inject/batch`, {
      method: "POST",
      body: form
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.success, false);
    assert.deepEqual(result.counts, { submitted: 2, succeeded: 1, failed: 1 });
    assert.equal(result.results[0].success, true);
    assert.equal(result.results[1].success, false);
    assert.equal(result.results[1].fileName, "invalid.pdf");
    assert.equal(result.results[1].errorCode, "RESUME_EXTRACTION_FAILED");
  });
});
