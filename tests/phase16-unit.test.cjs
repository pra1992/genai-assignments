const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { cleanResumeText } = require("../dist/modules/ingestion/utils/textCleaner");
const { extractEmail, extractPhone, extractExperience } = require("../dist/modules/ingestion/utils/regex");
const { AlgorithmResumeParser } = require("../dist/modules/ingestion/services/AlgorithmResumeParser");
const { EmbeddingService } = require("../dist/modules/ingestion/services/EmbeddingService");
const { ResumeIngestionRepository } = require("../dist/modules/ingestion/repositories/ResumeIngestionRepository");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");

test("cleaning preserves line structure and removes control characters", () => {
  assert.equal(cleanResumeText("  Alex  Sample\r\nPython \t MongoDB\u0000\n\n\nEngineer  "), "Alex Sample\nPython MongoDB\n\nEngineer");
});

test("regex utilities extract supported contact and experience values", () => {
  const text = "alex@example.com +91 9876543210 with 5.5 years experience";
  assert.equal(extractEmail(text), "alex@example.com");
  assert.equal(extractPhone(text), "+91 9876543210");
  assert.equal(extractExperience(text), 5.5);
  assert.equal(extractEmail("no contact details"), null);
});

test("algorithm parser extracts grounded fields and deduplicated skills", () => {
  const resume = new AlgorithmResumeParser().parseResume(
    "Alex Sample\nSoftware Engineer\nCore Java, Selenium WebDriver and Python\n5 years experience"
  );
  assert.equal(resume.name, "Alex Sample");
  assert.equal(resume.role, "Software Engineer");
  assert.equal(resume.totalExperience, 5);
  assert.deepEqual(resume.skills, ["Selenium WebDriver", "Python", "Core Java"]);
  assert.equal(resume.email, null);
});

test("embedding validates provider data and preserves resume context", async (t) => {
  env.openAiApiKey = "test-key";
  env.embeddingDimension = 3;
  const service = new EmbeddingService();
  const input = { name: "Alex Sample", role: "Engineer", skills: ["Python"], rawText: "sample resume" };

  await t.test("valid vector", async (t) => {
    t.mock.method(global, "fetch", async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.match(request.input, /Alex Sample/);
      assert.match(request.input, /Python/);
      assert.match(request.input, /sample resume/);
      return Response.json({ data: [{ embedding: [0.1, -0.2, 0.3] }] });
    });
    const result = await service.generateEmbedding(input);
    assert.deepEqual(result.embedding, [0.1, -0.2, 0.3]);
    assert.equal(result.dimension, 3);
  });

  for (const embedding of [[0.1, 0.2], [0.1, "invalid", 0.3]]) {
    await t.test("invalid vector is rejected", async (t) => {
      t.mock.method(global, "fetch", async () => Response.json({ data: [{ embedding }] }));
      await assert.rejects(service.generateEmbedding(input), { errorCode: "EMBEDDING_FAILED", statusCode: 502 });
    });
  }
});

test("repository inserts once, returns existing id, and propagates insert failure", async (t) => {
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
  const repository = new ResumeIngestionRepository();
  const input = { fileName: "sample.pdf", rawText: "sample", resume: { name: "Alex Sample", skills: ["Python"] }, embedding: [0.1, 0.2, 0.3] };
  const inserted = await repository.insertResume(input);
  assert.equal(inserted.duplicate, false);
  assert.equal(docs[0]._id.toString(), inserted.resumeId);
  assert.deepEqual(docs[0].skills, ["Python"]);
  assert.deepEqual(docs[0].embedding, input.embedding);
  const duplicate = await repository.insertResume(input);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.resumeId, inserted.resumeId);
  assert.equal(docs.length, 1);
  t.mock.method(collection, "insertOne", async () => { throw new Error("insert failed"); });
  await assert.rejects(repository.insertResume({ ...input, fileName: "other.pdf" }), /insert failed/);
});
