const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function loadSource(relativePath, overrides = {}) {
  const filename = path.resolve(__dirname, "..", "src", relativePath);
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (request) => request in overrides ? overrides[request] : originalRequire(request);
  loaded._compile(compiled, filename);
  return loaded.exports;
}

const { PipelineResults } = loadSource("components\\features\\results\\PipelineResults.tsx", {
  "../candidate/CandidateModal": { CandidateModal: () => null },
  "../../../lib/api/deduplicate-resumes": loadSource("lib\\api\\deduplicate-resumes.ts")
});

function makeResult(index) {
  return { resumeId: String(index).padStart(24, "0"), rank: index, name: `Candidate ${index}`,
    role: "Engineer", company: "Example", totalExperience: 3, skills: ["Selenium", "API Testing"],
    sources: ["bm25", "vector"], summary: "Summary", email: "private@example.invalid" };
}
function render(results) {
  return renderToStaticMarkup(React.createElement(PipelineResults, {
    query: "Original Selenium query",
    response: { query: "Different backend query", requestId: "request-test", results,
      degraded: false, warnings: [], bm25Fallback: false, vectorFallback: false,
      timings: { totalMs: 42 } }
  }));
}

test("all returned results appear once in backend order with original query and listed skills", () => {
  const results = Array.from({ length: 20 }, (_, index) => makeResult(index + 1));
  const html = render(results);
  assert.match(html, /Original Selenium query/);
  assert.doesNotMatch(html, /Different backend query/);
  assert.match(html, /Returned 20 resume records/);
  assert.equal((html.match(/class="candidate-result"/g) || []).length, 20);
  assert.ok(html.indexOf("Candidate 1<") < html.indexOf("Candidate 20<"));
  assert.match(html, /Listed skills: Selenium, API Testing/);
  assert.doesNotMatch(html, /Matched skills|private@example.invalid/);
});

test("backend placeholders, unknown experience and empty skills are labeled honestly", () => {
  const html = render([{ ...makeResult(1), name: "Unknown", role: "Not specified", company: "Not specified",
    totalExperience: 0, skills: [], summary: "" }]);
  assert.match(html, /Name unavailable/);
  assert.match(html, /Role unavailable/);
  assert.match(html, /Company unavailable/);
  assert.match(html, /Experience not specified or zero/);
  assert.match(html, /Listed skills: Unavailable/);
  assert.match(html, /Summary unavailable/);
  assert.doesNotMatch(html, /Experience: 0 years/);
});

test("requested skill mentions and missing resume text are described without claiming proficiency", () => {
  const html = render([
    { ...makeResult(1), skillMentions: { requested: ["Selenium", "Python"], found: ["Selenium"], textAvailable: true } },
    { ...makeResult(2), skillMentions: { requested: ["Selenium", "Python"], found: [], textAvailable: false } }
  ]);
  assert.match(html, /Requested skill mentions in resume: Selenium \(requested: Selenium, Python\)/);
  assert.match(html, /Mentions do not verify proficiency/);
  assert.match(html, /Requested skill mentions unavailable: resume text is missing/);
});
