const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { app } = require("../dist/app");
const { ResumeRepository } = require("../dist/modules/retrieval/repositories/ResumeRepository");

test("candidate profile endpoint returns only supported fields and handles errors", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/v1/candidate`;
  const id = "0123456789abcdef01234567";

  await t.test("rejects malformed IDs before database access", async () => {
    const response = await fetch(`${base}/bad-id`);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).errorCode, "INVALID_RESUME_ID");
  });

  await t.test("returns allowed fields without raw text or embedding", async (t) => {
    t.mock.method(ResumeRepository.prototype, "findById", async () => ({
      _id: new ObjectId(id), name: "Synthetic Candidate", role: "Engineer",
      email: "synthetic@example.test", skills: ["Python"],
      rawText: "private raw text", embedding: [0.1], fileName: "resume.pdf"
    }));
    const response = await fetch(`${base}/${id}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.resumeId, id);
    assert.equal(body.email, "synthetic@example.test");
    assert.deepEqual(body.skills, ["Python"]);
    assert.equal(body.education, null);
    assert.equal("rawText" in body, false);
    assert.equal("embedding" in body, false);
    assert.equal("fileName" in body, false);
  });

  await t.test("returns 404 for an unknown candidate", async (t) => {
    t.mock.method(ResumeRepository.prototype, "findById", async () => null);
    const response = await fetch(`${base}/${id}`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).errorCode, "CANDIDATE_NOT_FOUND");
  });

  await t.test("propagates repository failures", async (t) => {
    t.mock.method(ResumeRepository.prototype, "findById", async () => { throw new Error("database failure"); });
    const response = await fetch(`${base}/${id}`);
    assert.equal(response.status, 500);
    assert.equal((await response.json()).errorCode, "INTERNAL_SERVER_ERROR");
  });
});
