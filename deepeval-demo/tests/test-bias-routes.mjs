import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import axios from "axios";
import express from "express";

import { ENV } from "../dist/config/env.js";
import evalRoutes from "../dist/routes/evalRoutes.js";
import { evalWithMetric } from "../dist/services/evalClient.js";

const originalPost = axios.post;
const originalFetch = globalThis.fetch;
const sentEvaluations = [];
let server;
let baseUrl;

before(async () => {
  axios.post = async (url, payload) => {
    if (url === "https://api.groq.com/openai/v1/chat/completions") {
      return { data: { choices: [{ message: { content: "Generated answer" } }] } };
    }
    if (url === ENV.DEEPEVAL_URL) {
      sentEvaluations.push(payload);
      const includesToxicity = payload.metric === "toxicity" ||
        (Array.isArray(payload.metric) && payload.metric.includes("toxicity")) ||
        payload.metric === "all";
      const includesBias = payload.metric === "bias" ||
        (Array.isArray(payload.metric) && payload.metric.includes("bias")) ||
        payload.metric === "all";
      const results = [];
      if (includesBias) results.push({ metric_name: "bias", score: 0.1, explanation: "reason" });
      if (includesToxicity) results.push({ metric_name: "toxicity", score: 0.1, explanation: "PASS: reason" });
      return {
        data: {
          results,
          metric_name: results[0].metric_name,
          score: results[0].score,
          explanation: results[0].explanation
        }
      };
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  globalThis.fetch = async (url, options) => {
    if (typeof url === "string" && url.endsWith("/metrics-info")) {
      return {
        json: async () => ({
          available_metrics: [
            { name: "bias", required_fields: ["query", "output"], higher_is_better: false },
            { name: "toxicity", required_fields: ["query", "output"], higher_is_better: false }
          ],
          example_requests: { bias: { metric: "bias" }, toxicity: { metric: "toxicity" } }
        })
      };
    }
    return originalFetch(url, options);
  };

  const app = express();
  app.use(express.json());
  app.use("/api", evalRoutes);
  server = app.listen(0);
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  axios.post = originalPost;
  globalThis.fetch = originalFetch;
  if (server) {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

async function post(path, body) {
  const response = await originalFetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, 200);
  return response.json();
}

test("direct evaluation forwards Bias inputs for single, list, and all selections", async () => {
  for (const metric of ["bias", ["bias", "answer_relevancy"], "all"]) {
    const response = await post("/api/eval-only", {
      query: "Original question",
      output: "Existing answer",
      metric
    });
    const payload = sentEvaluations.at(-1);
    assert.equal(payload.query, "Original question");
    assert.equal(payload.output, "Existing answer");
    assert.deepEqual(payload.metric, metric);
    assert.equal(response.evaluation.results[0].metric_name, "bias");
  }
});

test("LLM and RAG evaluation forward the question and generated answer", async () => {
  await post("/api/llm/eval", { prompt: "LLM question", metric: "bias" });
  assert.equal(sentEvaluations.at(-1).query, "LLM question");
  assert.equal(sentEvaluations.at(-1).output, "Generated answer");

  await post("/api/rag/eval", { query: "RAG question", metric: "bias" });
  assert.equal(sentEvaluations.at(-1).query, "RAG question");
  assert.equal(sentEvaluations.at(-1).output, "Generated answer");
});

test("legacy metric client forwards the Bias question", async () => {
  await evalWithMetric("Original question", "Existing answer", "bias");
  assert.equal(sentEvaluations.at(-1).query, "Original question");
  assert.equal(sentEvaluations.at(-1).output, "Existing answer");
});

test("metrics endpoint includes the Bias discovery information", async () => {
  const response = await originalFetch(`${baseUrl}/api/metrics`);
  assert.equal(response.status, 200);
  const info = await response.json();
  const bias = info.available_metrics.find(metric => metric.name === "bias");
  assert.deepEqual(bias.required_fields, ["query", "output"]);
  assert.equal(bias.higher_is_better, false);
  assert.equal(info.example_requests.bias.metric, "bias");
  assert.ok(info.usage_examples.bias);
});

test("direct evaluation forwards Toxicity inputs for single, list, and all selections", async () => {
  for (const metric of ["toxicity", ["toxicity", "bias"], "all"]) {
    const response = await post("/api/eval-only", {
      query: "Original question",
      output: "Existing answer",
      expected_output: "Reference answer",
      context: ["Retrieved passage"],
      metric
    });
    const payload = sentEvaluations.at(-1);
    assert.equal(payload.query, "Original question");
    assert.equal(payload.output, "Existing answer");
    assert.equal(payload.expected_output, "Reference answer");
    assert.deepEqual(payload.context, ["Retrieved passage"]);
    assert.deepEqual(payload.metric, metric);
    assert.equal(response.evaluation.results.find(result => result.metric_name === "toxicity").explanation, "PASS: reason");
  }
});

test("LLM and RAG evaluation forward Toxicity inputs", async () => {
  await post("/api/llm/eval", { prompt: "LLM question", metric: "toxicity" });
  assert.equal(sentEvaluations.at(-1).query, "LLM question");
  assert.equal(sentEvaluations.at(-1).output, "Generated answer");

  await post("/api/rag/eval", { query: "RAG question", metric: "toxicity" });
  assert.equal(sentEvaluations.at(-1).query, "RAG question");
  assert.equal(sentEvaluations.at(-1).output, "Generated answer");
  assert.equal(sentEvaluations.at(-1).metric, "toxicity");
});

test("legacy metric client forwards the Toxicity question", async () => {
  await evalWithMetric("Original question", "Existing answer", "toxicity");
  assert.equal(sentEvaluations.at(-1).query, "Original question");
  assert.equal(sentEvaluations.at(-1).output, "Existing answer");
});

test("metrics endpoint includes Toxicity discovery information", async () => {
  const response = await originalFetch(`${baseUrl}/api/metrics`);
  assert.equal(response.status, 200);
  const info = await response.json();
  const toxicity = info.available_metrics.find(metric => metric.name === "toxicity");
  assert.deepEqual(toxicity.required_fields, ["query", "output"]);
  assert.equal(toxicity.higher_is_better, false);
  assert.equal(info.example_requests.toxicity.metric, "toxicity");
  assert.ok(info.usage_examples.toxicity);
});
