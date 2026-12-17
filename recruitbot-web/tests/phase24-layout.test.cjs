const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("mobile sidebar exposes an accessible toggle and restores state", () => {
  const sidebar = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "layout", "Sidebar.tsx"),
    "utf8"
  );
  assert.match(sidebar, /aria-expanded=\{mobileOpen\}/);
  assert.match(sidebar, /aria-controls="sidebar-controls"/);
  assert.match(sidebar, /event\.key === "Escape"/);
  assert.match(sidebar, /triggerRef\.current\?\.focus\(\)/);
});

test("narrow layout includes a collapsible navigation panel and no mobile page flex overflow", () => {
  const css = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "styles.css"),
    "utf8"
  );
  assert.match(css, /@media \(max-width: 600px\)/);
  assert.match(css, /\.sidebar-panel\.is-open\s*\{[\s\S]*?display: flex;/);
  assert.match(css, /\.retrieval-main\s*\{ height: auto; min-height: calc\(100vh - 65px\); \}/);
  assert.match(css, /\.chat-mode \{ display: none; \}/);
});

test("Phase 24 keeps all search navigation labels and the ingestion route", () => {
  const sidebar = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "layout", "Sidebar.tsx"),
    "utf8"
  );
  const tabs = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "common", "WorkspaceTabs.tsx"),
    "utf8"
  );
  assert.match(tabs, /to="\/ingestion"/);
  assert.match(sidebar, /SearchModeNav activeMode=\{searchType\}/);
  assert.match(sidebar, /ResultsLimitSelect/);
  assert.match(sidebar, /PipelineReadiness/);
});
