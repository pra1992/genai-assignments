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

function setup(searchResumes, pipeline = {}) {
  const chat = loadSource("lib\\stores\\chat.store.ts");
  const search = loadSource("lib\\stores\\search.store.ts");
  const coordinator = loadSource("lib\\api\\search-request.ts");
  function ResultsList() {}
  function PipelineResults() {}
  function PipelineSearchError() {}
  const { useSearch } = loadSource("hooks\\use-search.tsx", {
    "../lib/api/search.api": { searchResumes, searchPipeline: pipeline.searchPipeline },
    "../lib/api/pipeline.contracts": { defaultPipelineOptions: {
      bm25TopK: 20, vectorTopK: 20, rerankTopN: 10, finalTopK: 5, summarize: true, summaryStyle: "short"
    } },
    "../lib/api/search-request": coordinator,
    "../lib/api/search-error": loadSource("lib\\api\\search-error.ts"),
    "../lib/stores/chat.store": chat,
    "../lib/stores/search.store": search,
    "../components/features/results/ResultsList": { ResultsList },
    "../components/features/results/PipelineResults": { PipelineResults },
    "../components/features/results/PipelineSearchError": { PipelineSearchError }
  });
  return { ...chat, ...search, ...coordinator, ResultsList, PipelineResults, PipelineSearchError,
    submitQuery: useSearch().submitQuery };
}

test("search uses the selected mode and limit and adds results to the conversation", async () => {
  const calls = [];
  const groups = [{ mode: "bm25", results: [{ resumeId: "candidate-1", score: 2 }] }];
  const state = setup(async (...args) => { calls.push(args); return groups; });
  state.useSearchStore.getState().setSearchType("bm25");
  state.useSearchStore.getState().setTopK(10);

  await state.submitQuery("  Python developer  ");

  assert.deepEqual(calls[0].slice(0, 3), ["Python developer", "bm25", 10]);
  assert.ok(calls[0][3] instanceof AbortSignal);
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

  const error = state.useChatStore.getState().messages[1].content;
  assert.equal(error.type, state.PipelineSearchError);
  assert.equal(error.props.mode, "Vector search");
  assert.equal(typeof error.props.onRetry, "function");
  assert.equal(state.useSearchStore.getState().isSearching, false);
});

test("failed vector search retries the same query and mode only when requested", async () => {
  const calls = [];
  const state = setup(async (query, mode, topK) => {
    calls.push({ query, mode, topK });
    if (calls.length === 1) throw { response: { data: { requestId: "vector-request" } } };
    return [{ mode: "vector", results: [] }];
  });
  await state.submitQuery("  Python developer  ");
  const error = state.useChatStore.getState().messages[1].content;
  assert.equal(error.props.requestId, "vector-request");
  assert.equal(calls.length, 1);
  error.props.onRetry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    { query: "Python developer", mode: "vector", topK: 5 },
    { query: "Python developer", mode: "vector", topK: 5 }
  ]);
});

test("pipeline submits one request with supported options and preserves the response", async () => {
  const calls = [];
  const response = { results: [{ resumeId: "candidate-2" }, { resumeId: "candidate-1" }] };
  const state = setup(async () => { throw new Error("unexpected legacy search"); }, {
    searchPipeline: async (...args) => { calls.push(args); return response; }
  });
  state.useSearchStore.getState().setSearchType("pipeline");
  state.useSearchStore.getState().setTopK(20);
  await state.submitQuery("  Find Automation Engineers with Selenium and API Testing experience  ");
  const query = "Find Automation Engineers with Selenium and API Testing experience";
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], query);
  assert.deepEqual(calls[0][1], { bm25TopK: 20, vectorTopK: 20, rerankTopN: 20, finalTopK: 20,
    summarize: true, summaryStyle: "short" });
  assert.ok(calls[0][2] instanceof AbortSignal);
  const messages = state.useChatStore.getState().messages;
  assert.equal(messages[0].content, query);
  assert.equal(messages[1].content.type, state.PipelineResults);
  assert.equal(messages[1].content.props.response, response);
});

test("failed pipeline searches expose manual retry, including timeout failures", async () => {
  let attempts = 0;
  const state = setup(async () => [], {
    searchPipeline: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("timeout");
      return { results: [] };
    }
  });

  state.useSearchStore.getState().setSearchType("pipeline");
  await state.submitQuery("Selenium");
  const error = state.useChatStore.getState().messages[1].content;
  assert.equal(error.type, state.PipelineSearchError);
  error.props.onRetry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.equal(state.useChatStore.getState().messages[3].content.type, state.PipelineResults);
});

test("backend failure request IDs are available for support without exposing the response body", async () => {
  const state = setup(async () => [], {
    searchPipeline: async () => { throw { response: { data: { requestId: "test-request", message: "private details" } } }; }
  });
  state.useSearchStore.getState().setSearchType("pipeline");
  await state.submitQuery("Selenium");
  const error = state.useChatStore.getState().messages[1].content;
  assert.equal(error.props.requestId, "test-request");
  assert.equal(error.props.message, undefined);
});

test("malformed or oversized error request IDs are not displayed", () => {
  const { getSearchErrorRequestId } = loadSource("lib\\api\\search-error.ts");
  for (const error of [null, new Error("failed"), { response: { data: { requestId: 42 } } },
    { response: { data: { requestId: " " } } }, { response: { data: { requestId: "a".repeat(129) } } }]) {
    assert.equal(getSearchErrorRequestId(error), undefined);
  }
});

test("a newer search aborts the old request and its cleanup cannot clear the new loading state", async () => {
  const pending = [];
  const state = setup(async () => [], {
    searchPipeline: (query, _options, signal) => new Promise((resolve) => pending.push({ query, signal, resolve }))
  });
  state.useSearchStore.getState().setSearchType("pipeline");
  const old = state.submitQuery("old");
  const next = state.submitQuery("new");
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve({ results: [] });
  await old;
  assert.equal(state.useSearchStore.getState().isSearching, true);
  pending[1].resolve({ results: [] });
  await next;
  assert.equal(state.useSearchStore.getState().isSearching, false);
  assert.equal(state.useChatStore.getState().messages.length, 3);
});

test("clearing an in-flight pipeline search prevents stale results", async () => {
  let pending;
  const state = setup(async () => [], {
    searchPipeline: (_query, _options, signal) => new Promise((resolve) => { pending = { signal, resolve }; })
  });
  state.useSearchStore.getState().setSearchType("pipeline");
  const running = state.submitQuery("Selenium");
  state.cancelSearchRequest();
  state.useSearchStore.getState().setSearching(false);
  state.useChatStore.getState().clearMessages();
  assert.equal(pending.signal.aborted, true);
  pending.resolve({ results: [] });
  await running;
  assert.deepEqual(state.useChatStore.getState().messages, []);
});
