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
    assert.match(request.input, /Alex Sample|Karpagasrees|Krithika L|Kvasu|Meenakshi Sundaram G|YAMINI S|Vishnupriya Pinaca|Vijitha J|Vijay/);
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
  const upload = (pdf = syntheticResumePdf()) => {
    const form = new FormData();
    form.append("file", new Blob([pdf], { type: "application/pdf" }), "synthetic.pdf");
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
    const storeInput = {
      fileName: "store-test.pdf",
      rawText: "Alex Sample Python",
      resume: { name: "Alex Sample", skills: ["Python"] },
      embedding: embedding.embedding
    };
    const storedResponse = await localFetch(`${base}/resume/store`, json(storeInput));
    const stored = await storedResponse.json();
    assert.equal(storedResponse.status, 200);
    assert.equal(stored.duplicate, false);
    const doc = docs.find((item) => item._id.toString() === stored.resumeId);
    assert.equal(doc.name, "Alex Sample");
    assert.equal(doc.embedding.length, 1536);
    const duplicateResponse = await localFetch(`${base}/resume/store`, json(storeInput));
    const duplicate = await duplicateResponse.json();
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.resumeId, stored.resumeId);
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

  await t.test("duplicate, updated, and deleted resumes reflect MongoDB state", async () => {
    const original = docs.find((doc) => doc.fileName === "synthetic.pdf");
    const response = await localFetch(`${base}/resume/inject`, upload());
    const result = await response.json();
    assert.equal(response.status, 409);
    assert.equal(result.success, false);
    assert.equal(result.errorCode, "DUPLICATE_RESUME");
    assert.equal(result.message, "This resume has already been ingested");
    assert.equal(result.requestId, response.headers.get("x-request-id"));
    assert.equal(docs.filter((doc) => doc.fileName === "synthetic.pdf").length, 1);

    const updated = await localFetch(`${base}/resume/inject`, upload(
      syntheticResumePdf(["Alex Sample", "Software Engineer", "Python MongoDB", "New experience"])
    ));
    assert.equal(updated.status, 200);
    assert.equal(docs.filter((doc) => doc.fileName === "synthetic.pdf").length, 2);

    docs.splice(docs.indexOf(original), 1);
    const reingested = await localFetch(`${base}/resume/inject`, upload());
    const reingestedResult = await reingested.json();
    assert.equal(reingested.status, 200);
    assert.notEqual(reingestedResult.resumeId, original._id.toString());
    assert.equal(docs.filter((doc) => doc.fileName === "synthetic.pdf").length, 2);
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
      assert.equal(item.duplicate, false);
      assert.ok(ObjectId.isValid(item.resumeId));
      assert.ok(docs.some((doc) => doc._id.toString() === item.resumeId));
    }
    const duplicateForm = new FormData();
    duplicateForm.append("files", new Blob([syntheticResumePdf()], { type: "application/pdf" }), "batch-one.pdf");
    const duplicateResponse = await localFetch(`${base}/resume/inject/batch`, { method: "POST", body: duplicateForm });
    const duplicateResult = await duplicateResponse.json();
    assert.equal(duplicateResult.results[0].duplicate, true);
    assert.equal(duplicateResult.results[0].resumeId, result.results[0].resumeId);
  });

  await t.test("batch endpoint uses Naukri filenames when resume names are not parsed", async () => {
    const form = new FormData();
    for (const fileName of [
      "Naukri_KARPAGASREES[3y_0m].pdf",
      "Naukri_krithikaL[4y_3m].pdf",
      "Naukri_kvasu[25y_0m].pdf",
      "Naukri_MeenakshiSundaramG[4y_6m] (1).pdf"
    ]) {
      form.append(
        "files",
        new Blob([
          syntheticResumePdf([
            "Resume",
            "Software Engineer",
            "5 years experience"
          ])
        ], { type: "application/pdf" }),
        fileName
      );
    }

    const response = await localFetch(`${base}/resume/inject/batch`, {
      method: "POST",
      body: form
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.success, true);
    assert.deepEqual(result.counts, { submitted: 4, succeeded: 4, failed: 0 });
    assert.deepEqual(
      result.results.map((item) => item.data.name),
      ["Karpagasrees", "Krithika L", "Kvasu", "Meenakshi Sundaram G"]
    );
  });

  await t.test("batch endpoint resolves varied filenames and a generic template from text", async () => {
    const form = new FormData();
    const files = [
      ["YAMINI S Updated Resume (2).pdf", ["Resume", "Software Engineer"], "YAMINI S"],
      ["White Minimalist Resume (1).pdf", ["Resume", "Name: Alex Sample", "Software Engineer"], "Alex Sample"],
      ["Vishnupriya Pinaca.pdf", ["Resume", "Software Engineer"], "Vishnupriya Pinaca"],
      ["Vijitha J _ Resume.pdf", ["Resume", "Software Engineer"], "Vijitha J"],
      ["Vijay.pdf", ["Resume", "Software Engineer"], "Vijay"],
      ["White Minimalist Resume (2).pdf", ["Resume", "Software Engineer"], null]
    ];
    for (const [fileName, lines] of files) {
      form.append("files", new Blob([syntheticResumePdf(lines)], { type: "application/pdf" }), fileName);
    }

    const response = await localFetch(`${base}/resume/inject/batch`, { method: "POST", body: form });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result.counts, { submitted: 6, succeeded: 5, failed: 1 });
    for (let index = 0; index < 5; index += 1) {
      const item = result.results[index];
      assert.equal(item.success, true);
      assert.equal(item.data.name, files[index][2]);
      assert.equal(docs.find((doc) => doc._id.toString() === item.resumeId).name, files[index][2]);
    }
    assert.equal(result.results[5].errorCode, "RESUME_NAME_REQUIRED");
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
