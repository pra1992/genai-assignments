const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

test("user and bot messages retain their content and clear together", () => {
  if (!globalThis.crypto) globalThis.crypto = require("node:crypto").webcrypto;
  const filename = path.resolve(__dirname, "..", "src", "lib", "stores", "chat.store.ts");
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(compiled, filename);
  const { useChatStore } = loaded.exports;

  useChatStore.getState().addUserMessage("Python");
  useChatStore.getState().addBotMessage("Searching");
  const messages = useChatStore.getState().messages;
  assert.deepEqual(messages.map(({ role, content }) => [role, content]), [
    ["user", "Python"],
    ["assistant", "Searching"]
  ]);
  assert.ok(messages.every(({ timestamp }) => timestamp instanceof Date));
  assert.notEqual(messages[0].id, messages[1].id);
  useChatStore.getState().clearMessages();
  assert.deepEqual(useChatStore.getState().messages, []);
});
