const { test } = require("node:test");
const assert = require("node:assert/strict");
const { env } = require("../dist/config/env");
const { LLMService } = require("../dist/modules/retrieval/services/LLMService");
const { SearchService } = require("../dist/modules/retrieval/services/SearchService");

test("AI request and response-body timeouts produce the existing visible pipeline warnings", async (t) => {
  const previousKey = env.openAiApiKey;
  env.openAiApiKey = "test-key";
  t.after(() => { env.openAiApiKey = previousKey; });
  let timedOutStage = "rerank";
  const deadlines = [];
  t.mock.method(AbortSignal, "timeout", (milliseconds) => {
    deadlines.push(milliseconds);
    const controller = new AbortController();
    if ((timedOutStage === "rerank" && milliseconds === 15000) ||
        (timedOutStage === "summary" && milliseconds === 10000)) {
      queueMicrotask(() => controller.abort(new Error("synthetic timeout")));
    }
    return controller.signal;
  });
  const waitForAbort = (signal) => new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const id = "a".repeat(24);
  t.mock.method(global, "fetch", async (_url, options) => {
    const rerank = Boolean(JSON.parse(options.body).response_format);
    if (rerank && timedOutStage === "rerank") return waitForAbort(options.signal);
    if (!rerank && timedOutStage === "summary") {
      return { ok: true, json: () => waitForAbort(options.signal) };
    }
    return Response.json({ choices: [{ message: {
      content: JSON.stringify({ ranking: [{ resumeId: id, reason: "match" }] })
    } }] });
  });
  const service = new SearchService({ findProfiles: async () => new Map() }, {}, new LLMService());
  service.candidatePool = async () => ({
    candidates: [{ resumeId: id, name: "Synthetic", role: "QA", sources: ["bm25"], bm25Score: 1 }],
    timings: { bm25Ms: 1, embeddingMs: 1, vectorMs: 1 }
  });

  await assert.rejects(new LLMService().rerankCandidates("QA", [
    { resumeId: id, name: "Synthetic", role: "QA", sources: ["bm25"] }
  ]), { statusCode: 504, errorCode: "LLM_TIMEOUT" });
  const rerankTimeout = await service.endToEndSearch("QA", undefined, { summarize: false });
  assert.equal(rerankTimeout.results.length, 1);
  assert.deepEqual(rerankTimeout.warnings, ["LLM_RERANK_FAILED"]);
  assert.equal(rerankTimeout.degraded, true);

  timedOutStage = "summary";
  const summaryTimeout = await service.endToEndSearch("QA", undefined, { summarize: true });
  assert.equal(summaryTimeout.results[0].summary, "");
  assert.deepEqual(summaryTimeout.warnings, ["SUMMARIZATION_FAILED"]);
  assert.equal(summaryTimeout.degraded, true);
  assert.deepEqual(deadlines, [15000, 15000, 15000, 10000]);
});
