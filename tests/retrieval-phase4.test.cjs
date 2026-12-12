const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { ResumeRepository } = require("../dist/modules/retrieval/repositories/ResumeRepository");

test("read-only resume lookup", async (t) => {
  const id = new ObjectId();
  const resume = { _id: id, rawText: "Synthetic resume", skills: ["Selenium"] };
  let calls = 0;
  let connected = true;
  let fail = false;
  const collection = {
    async findOne(filter, options) {
      calls += 1;
      assert.ok(filter._id instanceof ObjectId);
      assert.deepEqual(options.projection, { embedding: 0 });
      if (fail) throw new Error("database failure");
      return filter._id.equals(id) ? resume : null;
    }
  };
  t.mock.method(database, "getDatabase", () => connected ? {
    collection(name) {
      assert.equal(name, "resumes");
      return collection;
    }
  } : null);
  const repository = new ResumeRepository();

  await t.test("finds a resume by ObjectId", async () => {
    assert.deepEqual(await repository.findById(id.toHexString()), resume);
    assert.equal(calls, 1);
  });

  await t.test("returns null for an unknown valid ObjectId", async () => {
    assert.equal(await repository.findById(new ObjectId().toHexString()), null);
  });

  await t.test("rejects malformed IDs before querying", async () => {
    const previousCalls = calls;
    for (const invalid of ["not-an-id", "123456789012", "", "g".repeat(24)]) {
      await assert.rejects(repository.findById(invalid), {
        statusCode: 400,
        errorCode: "INVALID_RESUME_ID"
      });
    }
    assert.equal(calls, previousCalls);
  });

  await t.test("reports a missing database connection", async () => {
    connected = false;
    await assert.rejects(repository.findById(id.toHexString()), {
      statusCode: 503,
      errorCode: "DB_CONNECTION_FAILED"
    });
    connected = true;
  });

  await t.test("propagates database failures", async () => {
    fail = true;
    await assert.rejects(repository.findById(id.toHexString()), /database failure/);
  });
});
