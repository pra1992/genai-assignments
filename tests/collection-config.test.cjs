const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { ResumeIngestionRepository } = require("../dist/modules/ingestion/repositories/ResumeIngestionRepository");
const { ResumeRepository } = require("../dist/modules/retrieval/repositories/ResumeRepository");
const { RetrievalValidationService } = require("../dist/modules/retrieval/services/RetrievalValidationService");

test("ingestion and retrieval use the configured resume collection", async (t) => {
  const previous = env.mongodbCollectionName;
  env.mongodbCollectionName = "configured_resumes";
  t.after(() => { env.mongodbCollectionName = previous; });
  const names = [];
  const id = new ObjectId();
  const collection = {
    findOne: async () => ({ _id: id }),
    countDocuments: async () => 1,
    listSearchIndexes: () => ({ next: async () => ({ type: "vectorSearch", queryable: true }) }),
    aggregate: () => ({ toArray: async () => [] })
  };
  t.mock.method(database, "getDatabase", () => ({
    collection(name) {
      names.push(name);
      return collection;
    }
  }));
  await new ResumeIngestionRepository().insertResume({
    fileName: "synthetic.pdf",
    rawText: "synthetic",
    resume: { name: "Synthetic Candidate" },
    embedding: [0.1]
  });
  const repository = new ResumeRepository();
  await repository.findById(id.toString());
  await repository.searchVector([0.1], 1);
  const readiness = await new RetrievalValidationService().checkReadiness();
  assert.equal(readiness.collection, "configured_resumes");
  assert.deepEqual(names, Array(4).fill("configured_resumes"));
});
