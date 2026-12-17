const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

test("Phase 25 result cards preserve backend order and truthful pipeline fields", () => {
  const pipeline = read("src/components/features/results/PipelineResults.tsx");
  assert.match(pipeline, /unique\.records\.map/);
  assert.match(pipeline, /AI-generated fit summary/);
  assert.match(pipeline, /verify against the resume/);
  assert.match(pipeline, /Mentions do not verify proficiency/);
  assert.match(pipeline, /Request ID/);
});

test("Phase 25 result presentation keeps profile focus and modal close behavior", () => {
  const modal = read("src/components/features/candidate/CandidateModal.tsx");
  assert.match(modal, /onCloseAutoFocus/);
  assert.match(modal, /returnFocus\?\s*\.\s*isConnected|returnFocus\?\.\s*isConnected|isConnected/);
  assert.match(modal, /returnFocus\.focus/);
  assert.match(modal, /Candidate details unavailable/);
  assert.match(modal, /Retry/);
  assert.match(modal, /Listed skills/);
  assert.match(modal, /They do not verify proficiency or experience level/);
});

test("Phase 25 styles add card hierarchy and a mobile result layout", () => {
  const css = read("src/styles.css");
  assert.match(css, /\.candidate-result\s*\{[^}]*grid-template-columns:/);
  assert.match(css, /\.pipeline-candidate\s*\{/);
  assert.match(css, /\.pipeline-summary\s*\{/);
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*\.candidate-result\s*\{/);
  assert.match(css, /\.candidate-modal\s*\{/);
});

test("Welcome guidance names the Candidate pipeline stages in one bullet", () => {
  const welcome = read("src/components/features/chat/WelcomeMessage.tsx");
  assert.equal((welcome.match(/Candidate pipeline/g) || []).length, 1);
  assert.match(welcome, /Candidate pipeline combines search, deduplication by resume ID, re-ranking, and candidate fit summarization/);
});

test("Vector cards stay compact while keyword cards show available matched skills", () => {
  const results = read("src/components/features/results/ResultsList.tsx");
  assert.match(results, /Role: \{result\.role\?\.trim\(\) \|\| "Unavailable"\}/);
  assert.match(results, /result\.matchedSkills && result\.matchedSkills\.length > 0/);
  assert.match(results, /Matched skills:/);
  assert.doesNotMatch(results, /Skill mentions unavailable/);
});
