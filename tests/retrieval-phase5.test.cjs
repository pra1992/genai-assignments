const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const database = require("../dist/config/database");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");
const { resolveCandidate, sanitizeRole } = require("../dist/modules/retrieval/utils/candidateMapper");
const { correctQuery, tokensMatch } = require("../dist/modules/retrieval/utils/queryCorrection");

test("query typos are corrected to known skills and matched fuzzily", () => {
  assert.equal(correctQuery("Seleniun"), "selenium");
  assert.equal(correctQuery("seleniun automation tester"), "selenium automation tester");
  assert.equal(correctQuery("Selenium"), "Selenium");
  assert.equal(tokensMatch("selenium", "seleniun"), true);
  assert.equal(tokensMatch("java", "api"), false);
});

test("search results fill missing role and name from other stored fields", () => {
  assert.deepEqual(resolveCandidate({ name: "A B", role: "QA", jobTitles: ["X"] }), { name: "A B", role: "QA" });
  assert.deepEqual(resolveCandidate({ name: "A B", role: null, jobTitles: ["Test Engineer"] }), { name: "A B", role: "Test Engineer" });
  assert.deepEqual(
    resolveCandidate({ name: null, role: null, fileName: "Vijay.pdf", headText: "Vijay\nDigital Marketer\nSkills" }),
    { name: "Vijay", role: "Digital Marketer" }
  );
  assert.deepEqual(resolveCandidate({ name: null, role: null, email: "alex.sample@x.com" }), { name: "Alex Sample", role: null });
  assert.equal(sanitizeRole("Assistant Manager – HR & Admin From 2018 November to April 2022"), "Assistant Manager – HR & Admin");
  assert.equal(sanitizeRole("Automation Test Engineer with 4+ years of experience in designing"), "Automation Test Engineer");
  assert.equal(sanitizeRole("Bachelor of Technology in Information Technology, K.LN College"), null);
  assert.equal(sanitizeRole("of software testing and effective listener/communicator with developers"), null);
  assert.deepEqual(
    resolveCandidate({ name: "A B", role: "Bachelor of Technology in IT", jobTitles: ["QA Engineer"] }),
    { name: "A B", role: "QA Engineer" }
  );
});

test("BM25 search endpoint", async (t) => {
  const id = new ObjectId();
  let pipeline;
  let indexReady = true;
  let aggregationCalls = 0;
  const collection = {
    listSearchIndexes(name) {
      assert.equal(name, env.bm25SearchIndex);
      return { next: async () => indexReady ? { name, type: "search", queryable: true } : null };
    },
    aggregate(stages) {
      aggregationCalls += 1;
      pipeline = stages;
      return { toArray: async () => [{
        _id: id,
        name: "Synthetic Candidate",
        role: "QA Engineer",
        skills: ["Selenium WebDriver", "API Testing", "Java"],
        score: 3.5
      }] };
    }
  };
  t.mock.method(database, "getDatabase", () => ({
    collection(name) {
      assert.equal(name, "resumes");
      return collection;
    }
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/v1/search/bm25`;
  const post = (body) => fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  await t.test("returns scores, exact token-matched skills and experience filter", async () => {
    const response = await post({ query: "Selenium API", topK: 5, filters: { minYearsExperience: 3 } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      mode: "bm25",
      query: "Selenium API",
      count: 1,
      results: [{
        resumeId: id.toString(),
        name: "Synthetic Candidate",
        role: "QA Engineer",
        score: 3.5,
        matchedSkills: ["Selenium WebDriver", "API Testing"]
      }]
    });
    assert.deepEqual(pipeline[0].$search.compound.must[0].text.path, [
      "rawText", "skills", "jobTitles", "experienceSummary", "role", "company"
    ]);
    assert.deepEqual(pipeline[0].$search.compound.mustNot, [{
      range: { path: "totalExperience", lt: 3 }
    }]);
    assert.deepEqual(pipeline[1], {
      $match: { $or: [{ totalExperience: null }, { totalExperience: { $gte: 3 } }] }
    });
    assert.deepEqual(pipeline.at(-2), { $sort: { score: -1, _id: 1 } });
    assert.deepEqual(pipeline.at(-1), { $limit: 5 });
  });

  await t.test("uses defaults without filtering", async () => {
    const response = await post({ query: "Java" });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).results[0].matchedSkills, ["Java"]);
    assert.equal(pipeline[0].$search.compound.mustNot, undefined);
    assert.deepEqual(pipeline.at(-1), { $limit: 20 });
  });

  await t.test("rejects malformed queries and filters before database access", async () => {
    const previousCalls = aggregationCalls;
    for (const body of [
      {}, { query: " " }, { query: "Java", topK: 0 },
      { query: "Java", filters: { minYearsExperience: -1 } },
      { query: "Java", filters: { location: "somewhere" } }
    ]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal(aggregationCalls, previousCalls);
  });

  await t.test("reports an unavailable index instead of returning empty results", async () => {
    indexReady = false;
    const response = await post({ query: "Java" });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorCode, "BM25_INDEX_NOT_READY");
  });
});
