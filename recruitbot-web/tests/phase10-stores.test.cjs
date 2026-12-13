const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadStore(name) {
  const filename = path.resolve(__dirname, "..", "src", "lib", "stores", `${name}.store.ts`);
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(compiled, filename);
  return loaded.exports;
}

test("search store updates its settings and results", () => {
  const { useSearchStore } = loadStore("search");
  useSearchStore.getState().setSearchType("hybrid");
  useSearchStore.getState().setWeights(40, 60);
  useSearchStore.getState().setResults([{ resumeId: "test" }], "engineer");
  const state = useSearchStore.getState();
  assert.equal(state.searchType, "hybrid");
  assert.equal(state.bm25Weight, 40);
  assert.equal(state.vectorWeight, 60);
  assert.equal(state.results[0].resumeId, "test");
  assert.equal(state.lastQuery, "engineer");
});

test("clearing chat does not alter search settings", () => {
  const { useSearchStore } = loadStore("search");
  const { useChatStore } = loadStore("chat");
  useSearchStore.getState().setSearchType("bm25");
  useChatStore.getState().addMessage({ id: "1", role: "user", content: "test" });
  useChatStore.getState().clearMessages();
  assert.deepEqual(useChatStore.getState().messages, []);
  assert.equal(useSearchStore.getState().searchType, "bm25");
});
