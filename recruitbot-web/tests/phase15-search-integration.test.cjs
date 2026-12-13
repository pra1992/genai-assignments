const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

if (!globalThis.crypto) globalThis.crypto = require("node:crypto").webcrypto;

function loadSource(relativePath, overrides = {}) {
  const filename = path.resolve(__dirname, "..", "src", relativePath);
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX
    }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (request) => request in overrides ? overrides[request] : originalRequire(request);
  loaded._compile(compiled, filename);
  return loaded.exports;
}

function setup(searchResumes) {
  const chat = loadSource("lib\\stores\\chat.store.ts");
  const search = loadSource("lib\\stores\\search.store.ts");
  function ResultsList() {}
  const { useSearch } = loadSource("hooks\\use-search.tsx", {
    "../lib/api/search.api": { searchResumes },
    "../lib/stores/chat.store": chat,
    "../lib/stores/search.store": search,
    "../components/features/results/ResultsList": { ResultsList }
  });
  return { ...chat, ...search, ResultsList, submitQuery: useSearch().submitQuery };
}

test("search uses the selected mode and limit and adds results to the conversation", async () => {
  const calls = [];
  const groups = [{ mode: "bm25", results: [{ resumeId: "candidate-1", score: 2 }] }];
  const state = setup(async (...args) => { calls.push(args); return groups; });
  state.useSearchStore.getState().setSearchType("bm25");
  state.useSearchStore.getState().setTopK(10);

  await state.submitQuery("  Python developer  ");

  assert.deepEqual(calls, [["Python developer", "bm25", 10]]);
  const messages = state.useChatStore.getState().messages;
  assert.equal(messages[0].content, "Python developer");
  assert.equal(messages[1].content.type, state.ResultsList);
  assert.equal(messages[1].content.props.mode, "bm25");
  assert.deepEqual(messages[1].content.props.groups, groups);
  assert.equal(state.useSearchStore.getState().lastQuery, "Python developer");
  assert.equal(state.useSearchStore.getState().isSearching, false);
});

test("clearing chat while a search is pending prevents stale results from reappearing", async () => {
  let resolveSearch;
  const state = setup(() => new Promise((resolve) => { resolveSearch = resolve; }));
  const pending = state.submitQuery("Python");
  assert.equal(state.useSearchStore.getState().isSearching, true);
  state.useChatStore.getState().clearMessages();
  resolveSearch([{ mode: "vector", results: [{ resumeId: "candidate-1", score: 0.9 }] }]);
  await pending;

  assert.deepEqual(state.useChatStore.getState().messages, []);
  assert.deepEqual(state.useSearchStore.getState().results, []);
  assert.equal(state.useSearchStore.getState().isSearching, false);
});

test("failed search adds a visible error and restores the search state", async () => {
  const state = setup(async () => { throw new Error("backend unavailable"); });
  await state.submitQuery("Python");

  assert.equal(state.useChatStore.getState().messages[1].content, "Search failed. Please try again.");
  assert.equal(state.useSearchStore.getState().isSearching, false);
});
