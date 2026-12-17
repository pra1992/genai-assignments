const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relativePath), "utf8");
}

test("Phase 28 keeps body and app from creating page-level horizontal overflow", () => {
  const css = read("src/styles.css");
  assert.match(css, /body\s*\{[\s\S]*?min-width:\s*320px[\s\S]*?overflow-x:\s*hidden/);
  assert.match(css, /#root\s*\{[\s\S]*?min-width:\s*320px[\s\S]*?overflow-x:\s*hidden/);
});

test("Phase 28 preserves visible focus and reduced-motion behavior", () => {
  const css = read("src/styles.css");
  assert.match(css, /:focus-visible\s*\{[\s\S]*?outline:\s*2px/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /scroll-behavior:\s*auto\s*!important/);
  assert.match(css, /\.loading-dots span \{ animation: none; \}/);
});

test("Phase 28 adds comfortable touch targets and modal escape/focus support", () => {
  const css = read("src/styles.css");
  const sidebar = read("src/components/layout/Sidebar.tsx");
  const modal = read("src/components/features/candidate/CandidateModal.tsx");
  assert.match(css, /width:\s*44px[\s\S]*height:\s*44px/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(sidebar, /event\.key === "Escape"/);
  assert.match(sidebar, /triggerRef\.current\?\.focus/);
  assert.match(modal, /onCloseAutoFocus/);
  assert.match(modal, /returnFocus\.focus/);
});

test("Phase 28 wraps the tablet topbar and gives the mobile menu a 44px target", () => {
  const css = read("src/styles.css");
  assert.match(css, /@media \(max-width: 900px\) and \(min-width: 601px\)[\s\S]*?\.chat-topbar\s*\{[\s\S]*?flex-wrap:\s*wrap/);
  assert.match(css, /\.sidebar-menu-button\s*\{[\s\S]*?width:\s*44px[\s\S]*?height:\s*44px/);
});

test("Phase 28 uses two clear workspace tabs for search and ingestion", () => {
  const tabs = read("src/components/common/WorkspaceTabs.tsx");
  const chatTopbar = read("src/components/features/chat/ChatTopbar.tsx");
  const ingestion = read("src/features/ingestion/pages/IngestionPage.tsx");
  assert.match(tabs, /aria-label="Workspace"/);
  assert.match(tabs, /Candidate Search/);
  assert.match(tabs, /Resume Ingestion/);
  assert.match(chatTopbar, /WorkspaceTabs/);
  assert.match(ingestion, /WorkspaceTabs/);
});
