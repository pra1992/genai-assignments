const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { createHash } = require("node:crypto");
const ts = require("typescript");

const projectRoot = path.resolve(__dirname, "..");
const ingestionRoot = path.join(projectRoot, "src", "features", "ingestion");

test("Phase 4 store owns ingestion-specific state only", () => {
  const store = fs.readFileSync(
    path.join(ingestionRoot, "stores", "ingestion.store.ts"),
    "utf8"
  );

  for (const field of [
    "selectedFile",
    "isUploading",
    "uploadProgress",
    "successResult",
    "error"
  ]) {
    assert.match(store, new RegExp(field));
  }
  assert.doesNotMatch(store, /retrieval|searchStore|chatStore/i);
});

test("Phase 4 card reads and writes the ingestion store", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );

  assert.match(card, /useIngestionStore/);
  assert.match(card, /startUpload/);
  assert.match(card, /setUploadSuccess/);
  assert.match(card, /setUploadError/);
});

test("Phase 4 blocks re-uploading the same file after success", () => {
  const card = fs.readFileSync(
    path.join(ingestionRoot, "components", "ResumeUploadCard.tsx"),
    "utf8"
  );

  assert.match(card, /current\.isUploading \|\| current\.successResult\) \{\s*return;/);
  assert.match(card, /successResult \? \(\s*<UploadResult/);
});

test("previously ingested files can be submitted again without overlapping requests", async (t) => {
  const contents = Buffer.from("sample resume");
  const hash = createHash("sha256").update(contents).digest("hex");
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => JSON.stringify([hash, "sample.pdf:13:1"]), setItem: () => {} }
  });
  t.after(() => {
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else delete globalThis.localStorage;
  });
  function load(relativePath, mocks = {}) {
    const filename = path.join(ingestionRoot, relativePath);
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
    }).outputText;
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    const originalRequire = loaded.require.bind(loaded);
    loaded.require = (id) => Object.hasOwn(mocks, id) ? mocks[id] : originalRequire(id);
    loaded._compile(compiled, filename);
    return loaded.exports;
  }

  const store = load("stores\\ingestion.store.ts").useIngestionStore;
  const useIngestionStore = Object.assign(() => store.getState(), { getState: store.getState });
  const { UploadDropzone } = { UploadDropzone: () => null };
  const { UploadButton } = { UploadButton: () => null };
  const UploadResult = () => null;
  const UploadProgress = () => null;
  const calls = [];
  let resolveUpload;
  let rejectUpload;
  const ingestResume = (file) => {
    calls.push(file);
    return new Promise((resolve, reject) => { resolveUpload = resolve; rejectUpload = reject; });
  };
  const { ResumeUploadCard } = load("components\\ResumeUploadCard.tsx", {
    "./UploadDropzone": { UploadDropzone },
    "./UploadButton": { UploadButton },
    "./UploadResult": { UploadResult },
    "./UploadProgress": { UploadProgress },
    "../services/ingestion.api": { ingestResume },
    "../services/fileValidation": load("services\\fileValidation.ts"),
    "../services/ingestionErrors": load("services\\ingestionErrors.ts"),
    "../stores/ingestion.store": { useIngestionStore }
  });
  const find = (element, type) => {
    if (!element || typeof element !== "object") return undefined;
    if (element.type === type) return element;
    return (Array.isArray(element.props?.children) ? element.props.children : [element.props?.children])
      .map((child) => find(child, type)).find(Boolean);
  };
  const file = {
    name: "sample.pdf", type: "application/pdf", size: contents.length, lastModified: 1,
    arrayBuffer: async () => Uint8Array.from(contents).buffer
  };
  const select = () => find(ResumeUploadCard(), UploadDropzone).props.onFileSelected(file);
  const upload = () => find(ResumeUploadCard(), UploadButton).props.onClick();
  const result = { success: true, resumeId: "id", message: "done", requestId: "request", data: {} };

  await select();
  assert.equal(useIngestionStore.getState().error, null);
  const first = upload();
  await upload();
  assert.equal(calls.length, 1);
  resolveUpload(result);
  await first;
  useIngestionStore.getState().resetIngestion();

  await select();
  assert.equal(useIngestionStore.getState().error, null);
  const second = upload();
  assert.deepEqual(calls, [file, file]);
  rejectUpload({ success: false, errorCode: "DUPLICATE_RESUME", message: "This resume has already been ingested" });
  await second;
  const duplicateView = ResumeUploadCard();
  assert.equal(find(duplicateView, UploadDropzone).props.validationMessage, "This resume has already been ingested");
  assert.equal(find(duplicateView, UploadButton).props.disabled, false);
  assert.equal(useIngestionStore.getState().successResult, null);

  const retry = upload();
  assert.deepEqual(calls, [file, file, file]);
  resolveUpload(result);
  await retry;
  assert.equal(useIngestionStore.getState().successResult, result);
});
