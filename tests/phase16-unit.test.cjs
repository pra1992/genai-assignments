const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { cleanResumeText } = require("../dist/modules/ingestion/utils/textCleaner");
const { extractEmail, extractPhone, extractExperience } = require("../dist/modules/ingestion/utils/regex");
const { AlgorithmResumeParser } = require("../dist/modules/ingestion/services/AlgorithmResumeParser");
const { LLMResumeParser } = require("../dist/modules/ingestion/services/LLMResumeParser");
const { resumeNameFromFileName } = require("../dist/modules/ingestion/utils/resumeNameFromFileName");
const { resumeNameFromEmail } = require("../dist/modules/ingestion/utils/resumeName");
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

test("resume names support labels, initials, mononyms and Unicode", () => {
  const parser = new AlgorithmResumeParser();
  for (const [text, name] of [
    ["Resume\nName: Yamini S\nSoftware Engineer", "Yamini S"],
    ["Vijay\nSoftware Engineer", "Vijay"],
    ["Élodie O'Neil\nSoftware Engineer", "Élodie O'Neil"],
    ["Alex White\nSoftware Engineer", "Alex White"],
    ["j. vijitha\nSoftware Engineer", "j. vijitha"]
  ]) {
    assert.equal(parser.parseResume(text).name, name);
  }
  assert.equal(parser.parseResume("Resume\nProfessional Summary\nSoftware Engineer").name, null);
});

test("name falls back past template titles and to email", () => {
  const parser = new AlgorithmResumeParser();
  assert.equal(parser.parseResume("White Minimalist Resume\nAlex Sample\nSoftware Engineer").name, "Alex Sample");
  assert.equal(resumeNameFromEmail("alex.sample92@example.com"), "Alex Sample");
  assert.equal(resumeNameFromEmail("resume@example.com"), null);
});

test("role, company and experience are derived when explicit labels are missing", () => {
  const resume = new AlgorithmResumeParser().parseResume(
    [
      "Vijay",
      "Digital Marketer",
      "Work Experience",
      "Acme Solutions Pvt Ltd",
      "Digital Marketer Jan 2019 - Dec 2020",
      "• Ran campaigns",
      "Beta Labs",
      "Marketing Lead 2021 - 2022",
      "Education",
      "B.Sc 2014 - 2017"
    ].join("\n")
  );
  assert.equal(resume.role, "Digital Marketer");
  assert.equal(resume.company, "Acme Solutions Pvt Ltd");
  assert.equal(resume.totalExperience, 4);
  const compact = new AlgorithmResumeParser().parseResume(
    "Alex Sample\nExperience\nSEO Analyst- Digital Marketing, W2S Solutions\n• Managed dashboards,"
  );
  assert.equal(compact.company, "W2S Solutions");
});

test("filenames provide a fallback candidate name without using template titles", () => {
  assert.equal(
    resumeNameFromFileName("Naukri_KARPAGASREES[3y_0m].pdf"),
    "Karpagasrees"
  );
  assert.equal(
    resumeNameFromFileName("Naukri_krithikaL[4y_3m].pdf"),
    "Krithika L"
  );
  assert.equal(
    resumeNameFromFileName("Naukri_MeenakshiSundaramG[4y_6m] (1).pdf"),
    "Meenakshi Sundaram G"
  );
  assert.equal(resumeNameFromFileName("Naukri_resume[0y_0m].pdf"), null);
  assert.equal(resumeNameFromFileName("Naukri_AlexSample.pdf"), null);
  assert.equal(resumeNameFromFileName("resume.pdf"), null);
  assert.equal(resumeNameFromFileName("YAMINI S Updated Resume (2).pdf"), "YAMINI S");
  assert.equal(resumeNameFromFileName("Vishnupriya Pinaca.pdf"), "Vishnupriya Pinaca");
  assert.equal(resumeNameFromFileName("Vijitha J _ Resume.pdf"), "Vijitha J");
  assert.equal(resumeNameFromFileName("Vijay.pdf"), "Vijay");
  assert.equal(resumeNameFromFileName("White Minimalist Resume (1).pdf"), null);
  assert.equal(resumeNameFromFileName("Software Engineer Resume.pdf"), null);
});

test("LLM parsing falls back to a name found in the resume text", async (t) => {
  const previousKey = env.groqApiKey;
  env.groqApiKey = "test-key";
  t.after(() => { env.groqApiKey = previousKey; });
  t.mock.method(global, "fetch", async () =>
    Response.json({ choices: [{ message: { content: "{}" } }] })
  );
  const resume = await new LLMResumeParser().parseResume("Resume\nName: Alex Sample\nSoftware Engineer");
  assert.equal(resume.name, "Alex Sample");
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
  assert.equal(docs[0].name, "Alex Sample");
  assert.deepEqual(docs[0].skills, ["Python"]);
  assert.deepEqual(docs[0].embedding, input.embedding);
  const duplicate = await repository.insertResume(input);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.resumeId, inserted.resumeId);
  assert.equal(docs.length, 1);
  docs.length = 0;
  const reinserted = await repository.insertResume(input);
  assert.equal(reinserted.duplicate, false);
  assert.notEqual(reinserted.resumeId, inserted.resumeId);
  assert.equal(docs.length, 1);
  await assert.rejects(repository.insertResume({ ...input, resume: { name: " " } }), {
    errorCode: "RESUME_NAME_REQUIRED",
    statusCode: 422
  });
  t.mock.method(collection, "insertOne", async () => { throw new Error("insert failed"); });
  await assert.rejects(repository.insertResume({ ...input, fileName: "other.pdf" }), /insert failed/);
});
