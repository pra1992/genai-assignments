const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadQueue(summarizeCandidate) {
  const filename = path.resolve(__dirname, "..", "src", "lib", "api", "summary-queue.ts");
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (request) => request === "./search.api" ? { summarizeCandidate } : originalRequire(request);
  loaded._compile(compiled, filename);
  return loaded.exports.createSummaryQueue;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
function candidate(id, snippet = "Synthetic evidence") {
  return { resumeId: id, name: null, role: "Engineer", matchedSkills: ["Selenium"], snippet };
}

test("summaries use the query and candidate, cap concurrency, and support individual retry", async () => {
  const requests = [];
  const updates = [];
  const createQueue = loadQueue((request, signal) => new Promise((resolve, reject) => {
    requests.push({ request, signal, resolve, reject });
  }));
  const queue = createQueue("Selenium API", (id, state) => updates.push({ id, ...state }));
  queue.enqueue(candidate("a"));
  queue.enqueue(candidate("b"));
  queue.enqueue(candidate("c"));
  queue.enqueue(candidate("missing", "  "));
  queue.enqueue(candidate("a"));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].request.query, "Selenium API");
  assert.equal(requests[0].request.candidate.resumeId, "a");
  assert.equal(requests[0].request.style, "short");
  assert.equal(updates.find((item) => item.id === "missing").status, "unavailable");

  requests[0].resolve({ resumeId: "a", summary: "A summary" });
  await tick();
  assert.equal(requests.length, 3);
  requests[1].resolve({ resumeId: "wrong", summary: "Wrong candidate" });
  requests[2].resolve({ resumeId: "c", summary: "  " });
  await tick();
  assert.ok(updates.some((item) => item.id === "a" && item.status === "success" && item.text === "A summary"));
  assert.ok(updates.some((item) => item.id === "b" && item.status === "error"));
  assert.ok(updates.some((item) => item.id === "c" && item.status === "error"));
  queue.enqueue(candidate("b"));
  assert.equal(requests.length, 4);
  requests[3].resolve({ resumeId: "b", summary: "Retried" });
  await tick();
  assert.ok(updates.some((item) => item.id === "b" && item.status === "success" && item.text === "Retried"));
  queue.stop();
});

test("stopping cancels in-flight work and prevents queued or late updates", async () => {
  const requests = [];
  const updates = [];
  const queue = loadQueue((request, signal) => new Promise((resolve) => {
    requests.push({ request, signal, resolve });
  }))("q", (id, state) => updates.push({ id, ...state }));
  queue.enqueue(candidate("a"));
  queue.enqueue(candidate("b"));
  queue.enqueue(candidate("c"));
  queue.stop();
  const count = updates.length;
  assert.equal(requests[0].signal.aborted, true);
  requests[0].resolve({ resumeId: "a", summary: "Late" });
  requests[1].resolve({ resumeId: "b", summary: "Late" });
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(updates.length, count);
});
