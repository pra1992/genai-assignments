const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadSearchApi(post) {
  const filename = path.resolve(__dirname, "..", "src", "lib", "api", "search.api.ts");
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const moduleShim = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    () => ({ apiClient: { post } }),
    moduleShim,
    moduleShim.exports
  );
  return moduleShim.exports.searchResumes;
}

test("vector and BM25 requests use their real endpoint contracts", async () => {
  const calls = [];
  const search = loadSearchApi(async (url, body) => {
    calls.push({ url, body });
    if (url === "/search/vector") {
      return { data: { results: [{ resumeId: "a", name: "Alex", role: null, vectorScore: 0.75 }] } };
    }
    return { data: { results: [{ resumeId: "b", name: null, role: "Engineer", score: 2 }] } };
  });
  const vector = await search("python", "vector", 5);
  const bm25 = await search("java", "bm25", 10);
  assert.deepEqual(calls, [
    { url: "/search/vector", body: { query: "python", topK: 5 } },
    { url: "/search/bm25", body: { query: "java", topK: 10 } }
  ]);
  assert.equal(vector[0].results[0].score, 0.75);
  assert.equal(bm25[0].results[0].score, 2);
});

test("hybrid keeps backend lists separate and does not send unsupported weights", async () => {
  const calls = [];
  const search = loadSearchApi(async (url, body) => {
    calls.push({ url, body });
    return { data: {
      bm25: [{ resumeId: "a", name: "Alex", role: null, score: 4 }],
      vector: [{ resumeId: "a", name: "Alex", role: null, score: 0.8 }]
    } };
  });
  const groups = await search("python", "hybrid", 3);
  assert.deepEqual(calls, [{ url: "/search/hybrid", body: { query: "python", topK: 3 } }]);
  assert.deepEqual(groups.map((group) => group.mode), ["bm25", "vector"]);
  assert.deepEqual(groups.map((group) => group.results[0].score), [4, 0.8]);
});

test("search failures propagate rather than producing empty results", async () => {
  const error = new Error("backend unavailable");
  const search = loadSearchApi(async () => { throw error; });
  await assert.rejects(search("python", "bm25", 5), (actual) => actual === error);
});
