const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { ObjectId } = require("mongodb");
const { syntheticResumePdf } = require("./fixtures/syntheticResume.cjs");
const { env } = require("../dist/config/env");
const { connectDatabase, disconnectDatabase } = require("../dist/config/database");

test("live synthetic PDF ingestion into MongoDB with OpenAI", {
  skip: process.env.RUN_LIVE_INGESTION_TEST !== "1",
  timeout: 120000
}, async () => {
  assert.ok(env.openAiApiKey, "openAI_API_KEY must be configured");
  assert.ok(env.mongodbUri, "MONGODB_URI must be configured");
  assert.equal(env.embeddingDimension, 1536);
  env.useLlmParser = false;
  const { app } = require("../dist/app");
  const database = await connectDatabase();
  const server = app.listen(0, "127.0.0.1");
  const fileName = `phase16-synthetic-${randomUUID()}.pdf`;
  let documentFound = false;
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const form = new FormData();
    form.append("file", new Blob([syntheticResumePdf()], { type: "application/pdf" }), fileName);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/resume/inject`, {
      method: "POST", body: form
    });
    const result = await response.json();
    assert.equal(response.status, 200, `ingestion failed: ${result.errorCode || response.status}`);
    assert.ok(ObjectId.isValid(result.resumeId));
    const doc = await database.collection("resumes").findOne({
      _id: new ObjectId(result.resumeId),
      fileName
    });
    assert.ok(doc);
    documentFound = true;
    assert.equal(doc.name, "Alex Sample");
    assert.equal(doc.role, "Software Engineer");
    assert.ok(doc.skills.includes("Python"));
    assert.ok(doc.skills.includes("MongoDB"));
    assert.equal(doc.embedding.length, 1536);
    assert.ok(doc.embedding.every(Number.isFinite));
    assert.equal(doc.embeddingModel, env.openAiEmbedModel);
    assert.equal(result.requestId, response.headers.get("x-request-id"));
  } finally {
    try {
      const collection = database.collection("resumes");
      const deletion = await collection.deleteOne({ fileName });
      if (documentFound) {
        assert.equal(deletion.deletedCount, 1);
        assert.equal(await collection.findOne({ fileName }), null);
      }
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await disconnectDatabase();
    }
  }
});
