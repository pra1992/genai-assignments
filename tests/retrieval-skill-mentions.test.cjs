const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SearchService } = require("../dist/modules/retrieval/services/SearchService");
const { requestedSkillMentions, findSkillMentions } = require("../dist/modules/retrieval/utils/skillMentions");

test("recognizes complete known skill terms without treating alternatives or exclusions as requirements", () => {
  assert.deepEqual(requestedSkillMentions("Find candidates with Selenium and Python"), ["Selenium", "Python"]);
  assert.deepEqual(requestedSkillMentions("Selenium or Python"), []);
  assert.deepEqual(requestedSkillMentions("Selenium without Python"), []);
  assert.deepEqual(requestedSkillMentions("Selenium and JavaScript"), []);
  assert.deepEqual(requestedSkillMentions("Selenium WebDriver and Core Java"), ["Selenium WebDriver", "Core Java"]);
  assert.deepEqual(requestedSkillMentions("Candidate with Playwright and Typescript"), ["Playwright", "TypeScript"]);
  assert.deepEqual(findSkillMentions("Selenium; used Python in a project.", ["Selenium", "Python"]), ["Selenium", "Python"]);
  assert.deepEqual(findSkillMentions("Selenium and JavaScript", ["Selenium", "Java"]), ["Selenium"]);
});

function serviceFor(texts, llmFails = false, summarize = async () => "ok") {
  const candidates = [
    { resumeId: "partial", name: "Partial", role: "QA", bm25Score: 10, vectorScore: 0.9, sources: ["bm25"] },
    { resumeId: "full", name: "Full", role: "QA", bm25Score: 1, vectorScore: 0.1, sources: ["vector"] },
    { resumeId: "missing", name: "Missing", role: "QA", bm25Score: 2, vectorScore: 0.2, sources: ["bm25"] }
  ];
  const repository = {
    findResumeTexts: async () => new Map(Object.entries(texts)),
    findProfiles: async () => new Map()
  };
  const llm = {
    rerankCandidates: async (_query, selected) => {
      if (llmFails) throw new Error("unavailable");
      return [...selected].reverse().map((candidate, index) => ({ resumeId: candidate.resumeId, rank: index + 1 }));
    },
    summarizeCandidateFit: summarize
  };
  const service = new SearchService(repository, {}, llm);
  service.candidatePool = async () => ({
    candidates,
    timings: { bm25Ms: 1, embeddingMs: 1, vectorMs: 1 }
  });
  return service;
}

for (const llmFails of [false, true]) {
  test(`full resume mentions are prioritized before and after ${llmFails ? "fallback" : "AI"} ranking`, async () => {
    const service = serviceFor({ partial: "Selenium only", full: "Selenium\n" + "x".repeat(4000) + "\nPython" }, llmFails);
    const result = await service.endToEndSearch("Find candidates with Selenium and Python", undefined, {
      rerankTopN: 2, finalTopK: 2
    });
    assert.deepEqual(result.results.map((entry) => entry.resumeId), ["full", "partial"]);
    assert.deepEqual(result.results.map((entry) => entry.rank), [1, 2]);
    assert.deepEqual(result.results[0].skillMentions, {
      requested: ["Selenium", "Python"], found: ["Selenium", "Python"], textAvailable: true
    });
    assert.deepEqual(result.results[1].skillMentions.found, ["Selenium"]);
  });
}

test("missing resume text is reported as unavailable", async () => {
  const result = await serviceFor({ partial: "Selenium", full: "Selenium Python" })
    .endToEndSearch("Selenium and Python", undefined, { rerankTopN: 3, finalTopK: 3 });
  assert.deepEqual(result.results[2].skillMentions, {
    requested: ["Selenium", "Python"], found: [], textAvailable: false
  });
});

test("Playwright and TypeScript mentions outrank Playwright with JavaScript", async () => {
  const service = serviceFor({ partial: "Playwright and JavaScript", full: "Playwright and TypeScript" });
  const result = await service.endToEndSearch("Candidate with Playwright and Typescript", undefined, {
    rerankTopN: 2, finalTopK: 2
  });

  assert.deepEqual(result.results.map((entry) => entry.resumeId), ["full", "partial"]);
  assert.deepEqual(result.results.map((entry) => entry.skillMentions.found), [
    ["Playwright", "TypeScript"], ["Playwright"]
  ]);
});

test("full-text skill mentions are supplied to summaries and a rejected summary is surfaced", async () => {
  const seen = new Map();
  const service = serviceFor({ partial: "Playwright", full: "Playwright and TypeScript" }, false,
    async (_query, candidate) => {
      seen.set(candidate.resumeId, candidate.resumeSkillMentions);
      if (candidate.resumeId === "full") throw new Error("contradictory summary");
      return "Partial summary";
    });
  const result = await service.endToEndSearch("Playwright and TypeScript", undefined, { summarize: true });
  assert.deepEqual(seen.get("full"), ["Playwright", "TypeScript"]);
  assert.deepEqual(seen.get("partial"), ["Playwright"]);
  assert.equal(result.results[0].summary, "");
  assert.ok(result.warnings.includes("SUMMARIZATION_FAILED"));
  assert.equal(result.degraded, true);
});
