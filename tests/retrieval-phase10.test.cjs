const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { LLMService } = require("../dist/modules/retrieval/services/LLMService");

const candidates = ["A", "B", "C"].map((id) => ({
  resumeId: id, name: `Name ${id}`, role: "QA", sources: ["bm25"], snippet: `snippet ${id}`
}));

function withGroq(t, handler) {
  const old = env.openAiApiKey;
  env.openAiApiKey = "test-key";
  t.after(() => { env.openAiApiKey = old; });
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body), headers: options.headers });
    return handler(calls.at(-1));
  });
  return calls;
}

const reply = (content, status = 200) => Response.json({ choices: [{ message: { content } }] }, { status });

test("rerank returns LLM order, drops invented or repeated IDs and appends omitted ones", async (t) => {
  const calls = withGroq(t, () => reply(JSON.stringify({
    ranking: [
      { resumeId: "C", reason: "best" }, { resumeId: "X", reason: "invented" },
      { resumeId: "C", reason: "dup" }, { resumeId: "A" }
    ]
  })));
  const ranked = await new LLMService().rerankCandidates("selenium", candidates, 10);
  assert.deepEqual(ranked, [
    { resumeId: "C", rank: 1, reason: "best" },
    { resumeId: "A", rank: 2, reason: "" },
    { resumeId: "B", rank: 3, reason: "" }
  ]);
  assert.equal(calls[0].body.model, env.openAiChatModel);
  assert.deepEqual(calls[0].body.response_format, { type: "json_object" });
  assert.equal(calls[0].headers.Authorization, "Bearer test-key");
});

test("rerank only considers the top N candidates", async (t) => {
  const calls = withGroq(t, (call) => reply(JSON.stringify({
    ranking: JSON.parse(call.body.messages[1].content).candidates.map((c) => ({ resumeId: c.resumeId }))
  })));
  const ranked = await new LLMService().rerankCandidates("q", candidates, 2);
  assert.deepEqual(ranked.map((r) => r.resumeId), ["A", "B"]);
  assert.equal(calls.length, 1);
});

test("rerank rejects malformed output and provider errors", async (t) => {
  let mode = "text";
  withGroq(t, () => mode === "text" ? reply("not json") : mode === "none"
    ? reply(JSON.stringify({ ranking: [{ resumeId: "X" }] })) : reply("x", 500));
  const service = new LLMService();
  await assert.rejects(service.rerankCandidates("q", candidates), { errorCode: "LLM_INVALID_RESPONSE" });
  mode = "none";
  await assert.rejects(service.rerankCandidates("q", candidates), { errorCode: "LLM_INVALID_RESPONSE" });
  mode = "error";
  await assert.rejects(service.rerankCandidates("q", candidates), { errorCode: "LLM_PROVIDER_ERROR" });
});

test("summary honours style and maxTokens; missing key is reported", async (t) => {
  const calls = withGroq(t, () => reply("  Good fit.  "));
  const service = new LLMService();
  assert.equal(await service.summarizeCandidateFit("q", candidates[0], { style: "detailed", maxTokens: 50 }), "Good fit.");
  assert.equal(calls[0].body.max_completion_tokens, 50);
  assert.equal(calls[0].body.response_format, undefined);

  env.openAiApiKey = "";
  await assert.rejects(service.summarizeCandidateFit("q", candidates[0]), { errorCode: "LLM_NOT_CONFIGURED" });
  await assert.rejects(service.rerankCandidates("q", candidates), { errorCode: "LLM_NOT_CONFIGURED" });
});
