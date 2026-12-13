const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");

test("Phase 1 frontend project structure exists", () => {
  assert.equal(fs.existsSync(path.join(projectRoot, "package.json")), true);
  assert.equal(fs.existsSync(path.join(projectRoot, "src")), true);

  const ingestionRoot = path.join(projectRoot, "src", "features", "ingestion");
  assert.equal(fs.existsSync(ingestionRoot), true);

  for (const folder of ["components", "pages", "services", "hooks", "stores", "types"]) {
    assert.equal(fs.existsSync(path.join(ingestionRoot, folder)), true);
  }

  assert.equal(
    fs.existsSync(path.join(ingestionRoot, "pages", "IngestionPage.tsx")),
    true
  );
});

test("Phase 1 package declares the shared frontend dependencies", () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(projectRoot, "package.json"), "utf8")
  );

  for (const dependency of [
    "react",
    "react-router-dom",
    "zustand",
    "axios",
    "react-hook-form",
    "zod",
    "@hookform/resolvers",
    "lucide-react",
    "framer-motion",
    "react-hot-toast"
  ]) {
    assert.ok(packageJson.dependencies[dependency], `${dependency} should be declared`);
  }
});
