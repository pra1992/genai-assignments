const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.resolve(__dirname, "..", "src", "hooks", "use-hybrid-weights.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;

test("hybrid sliders remain complementary and presets update both weights", () => {
  const state = {
    bm25Weight: 50,
    vectorWeight: 50,
    setWeights(bm25, vector) {
      state.bm25Weight = bm25;
      state.vectorWeight = vector;
    }
  };
  const moduleShim = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    () => ({ useSearchStore: () => state }),
    moduleShim,
    moduleShim.exports
  );
  const weights = moduleShim.exports.useHybridWeights();
  weights.handleBm25Change(70);
  assert.deepEqual([state.bm25Weight, state.vectorWeight], [70, 30]);
  weights.handleVectorChange(80);
  assert.deepEqual([state.bm25Weight, state.vectorWeight], [20, 80]);
  weights.applyPreset(30, 70);
  assert.deepEqual([state.bm25Weight, state.vectorWeight], [30, 70]);
});
