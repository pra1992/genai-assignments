const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { app } = require("../dist/app");
const { LLMService } = require("../dist/modules/retrieval/services/LLMService");

const localFetch = global.fetch;

test("summarize endpoint", async (t) => {
  const oldKey = env.openAiApiKey;
  env.openAiApiKey = "test-key";
  t.after(() => { env.openAiApiKey = oldKey; });
  const bodies = [];
  let status = 200;
  let summary = " Strong fit. ";
  t.mock.method(global, "fetch", async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: { content: summary } }] }, { status });
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const post = (body) => localFetch(`http://127.0.0.1:${server.address().port}/v1/search/summarize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const valid = { query: "QA architect", candidate: { resumeId: "A", snippet: "RAG, DeepEval" } };

  await t.test("returns resumeId and trimmed summary; maxTokens is enforced", async () => {
    const response = await post({ ...valid, style: "short", maxTokens: 150 });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { resumeId: "A", summary: "Strong fit." });
    assert.equal(bodies.at(-1).max_completion_tokens, 150);
  });

  await t.test("rejects invalid input", async () => {
    for (const body of [
      {}, { ...valid, style: "long" }, { ...valid, maxTokens: 5000 },
      { query: "q", candidate: { resumeId: "A" } }, { query: "q", candidate: "x" }
    ]) {
      assert.equal((await post(body)).status, 400);
    }
  });

  await t.test("passes resume mentions to the model and rejects an explicit contradiction", async () => {
    const service = new LLMService();
    const candidate = {
      resumeId: "A", name: "Synthetic", role: "QA", sources: ["bm25"],
      skills: ["Playwright"], snippet: "Playwright", resumeSkillMentions: ["Playwright", "TypeScript"]
    };
    assert.equal(await service.summarizeCandidateFit("Playwright and TypeScript", candidate), "Strong fit.");
    const request = bodies.at(-1);
    const input = JSON.parse(request.messages[1].content);
    assert.deepEqual(input.candidate.resumeSkillMentions, ["Playwright", "TypeScript"]);
    assert.match(request.messages[0].content, /may be incomplete/);
    summary = "They know Playwright, although there is no mention of TypeScript in their skill set.";
    await assert.rejects(service.summarizeCandidateFit("Playwright and TypeScript", candidate), {
      errorCode: "LLM_INVALID_RESPONSE"
    });
    summary = "They have mentioned TypeScript in their skills list.";
    await assert.rejects(service.summarizeCandidateFit("Playwright and TypeScript", candidate), {
      errorCode: "LLM_INVALID_RESPONSE"
    });
    summary = "They have mentioned TypeScript in their skills.";
    await assert.rejects(service.summarizeCandidateFit("Playwright and TypeScript", candidate), {
      errorCode: "LLM_INVALID_RESPONSE"
    });
    summary = "They have mentioned TypeScript in their resume.";
    assert.equal(await service.summarizeCandidateFit("Playwright and TypeScript", candidate), summary);
    summary = "They have mentioned Playwright in their skills list.";
    assert.equal(await service.summarizeCandidateFit("Playwright and TypeScript", candidate), summary);
    summary = " Strong fit. ";
  });

  await t.test("provider failure returns 502", async () => {
    status = 500;
    assert.equal((await post(valid)).status, 502);
  });
});
