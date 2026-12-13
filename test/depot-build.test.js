import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build as esbuild } from "esbuild";

import { bundleBuildOptions, depotForbiddenInputs } from "../build.mjs";
import { parseDropPayload } from "../src/model/drop.js";
import { initializeSettings, normalizeSetting, settingsDefaults } from "../src/settings.js";
import { inflateBase64 } from "../src/piece-loader.js";

const rootPath = fileURLToPath(new URL("../", import.meta.url));
const MARKERS = ["ortUrl", "module_or_path", "anydoc_wasm_bg", "ORT_BASE", "clip-worker.js", "mobileclip_s0", "CLIP_MODEL_INFO", "plexus-diagram-vectors"];

async function bundleSmall(source, depot) {
  const directory = await mkdtemp(resolve(tmpdir(), "pxd-depot-"));
  try {
    const entry = resolve(rootPath, `src/.depot-probe-${process.pid}-${depot ? "d" : "p"}.mjs`);
    await writeFile(entry, source, "utf8");
    try {
      const options = bundleBuildOptions({ rootDirectory: rootPath, entryPoint: entry.slice(rootPath.length), depot });
      const out = await esbuild({ ...options, write: false });
      return out.outputFiles[0].text;
    } finally {
      await rm(entry, { force: true });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("the Depot bundle has no OCR or anydoc module inputs", async () => {
  assert.deepEqual(await depotForbiddenInputs(rootPath), []);
});

test("depotForbiddenInputs reports a probe entry importing clip-web.js, image-vectors.js, and clip/rank.js", async () => {
  const probeName = `test/.depot-clip-probe-${process.pid}.mjs`;
  const probePath = resolve(rootPath, probeName);
  const source = [
    'import { createClipWeb } from "../src/host/clip-web.js";',
    'import { createImageVectorStore } from "../src/host/image-vectors.js";',
    'import { topRows } from "../src/model/clip/rank.js";',
    "export default { createClipWeb, createImageVectorStore, topRows };",
  ].join("\n");
  await writeFile(probePath, source, "utf8");
  try {
    const hits = await depotForbiddenInputs(rootPath, probeName);
    assert.ok(hits.includes("src/host/clip-web.js"), `expected src/host/clip-web.js in ${JSON.stringify(hits)}`);
    assert.ok(hits.includes("src/host/image-vectors.js"), `expected src/host/image-vectors.js in ${JSON.stringify(hits)}`);
    assert.ok(hits.includes("src/model/clip/rank.js"), `expected src/model/clip/rank.js in ${JSON.stringify(hits)}`);
  } finally {
    await rm(probePath, { force: true });
  }
});

test("root extension.js (Depot) lacks the OCR and anydoc code, deploy/extension.js (Pages) has it", async () => {
  const withPieces = (text) => [text, ...[...text.matchAll(/code:"([A-Za-z0-9+/=]{200,})"/g)]
    .map((match) => Buffer.from(inflateBase64(match[1])).toString("utf8"))].join("\n");
  const [depot, pages] = (await Promise.all([
    readFile(resolve(rootPath, "extension.js"), "utf8"),
    readFile(resolve(rootPath, "deploy/extension.js"), "utf8"),
  ])).map(withPieces);
  for (const marker of MARKERS) {
    assert.equal(depot.includes(marker), false, `${marker} in Depot build`);
  }
  assert.ok(pages.includes("anydoc_wasm_bg"));
  assert.ok(pages.includes("ortUrl") || pages.includes("ORT_BASE"));
});

test("root extension.js (Depot) is one plain bundle with no eval or pieces; deploy/extension.js keeps pieces", async () => {
  const [depot, pages] = await Promise.all([
    readFile(resolve(rootPath, "extension.js"), "utf8"),
    readFile(resolve(rootPath, "deploy/extension.js"), "utf8"),
  ]);
  for (const text of ["new Function", "eval(", "import(", "importScripts", "new Worker(", "__piece"]) {
    assert.equal(depot.includes(text), false, `${text} in Depot build`);
  }
  assert.equal(/code:"[A-Za-z0-9+/=]{200,}"/.test(depot), false, "piece table in Depot build");
  assert.ok(pages.includes("new Function"));
  assert.ok(/code:"[A-Za-z0-9+/=]{200,}"/.test(pages));
});

test("the swap gives a null anydoc host, a null OCR source, a null CLIP engine, a null vector store, and DEPOT_BUILD true only in the Depot flavour", async () => {
  const source = [
    'import { createAnydocHost } from "./host/anydoc.js";',
    'import { sharedDeviceOcr } from "./host/device-ocr.js";',
    'import { createClipWeb, clipModelInfo, clipRank, sharedClipEngine, acquireSharedClipEngine, cancelSharedClipEngine, disposeSharedClipEngine } from "./host/clip-web.js";',
    'import { VECTOR_DB, createImageVectorStore, sharedImageVectorStore, acquireSharedImageVectorStore, disposeSharedImageVectorStore } from "./host/image-vectors.js";',
    'import { DEPOT_BUILD } from "./host/build-flavor.js";',
    "const lease = acquireSharedClipEngine(); lease.release(); cancelSharedClipEngine(); disposeSharedClipEngine();",
    "const vLease = acquireSharedImageVectorStore(); vLease.release(); disposeSharedImageVectorStore();",
    "export default { host: createAnydocHost(), ocr: sharedDeviceOcr(), clip: createClipWeb(), sharedClip: sharedClipEngine(), leaseEngine: lease.engine, info: clipModelInfo(), rank: clipRank(), vecDb: VECTOR_DB, vecStore: createImageVectorStore(), sharedVec: sharedImageVectorStore(), vLeaseStore: vLease.store, depot: DEPOT_BUILD };",
  ].join("\n");
  const depotText = await bundleSmall(source, true);
  assert.equal(depotText.includes("plexus-diagram-vectors"), false, "plexus-diagram-vectors must not appear in Depot bundle");
  const depot = await import(`data:text/javascript;base64,${Buffer.from(depotText).toString("base64")}`);
  assert.equal(depot.default.host, null);
  assert.equal(depot.default.ocr, null);
  assert.equal(depot.default.clip, null);
  assert.equal(depot.default.sharedClip, null);
  assert.equal(depot.default.leaseEngine, null);
  assert.equal(depot.default.info, null);
  assert.equal(depot.default.rank, null);
  assert.equal(depot.default.vecDb, "");
  assert.equal(depot.default.vecStore, null);
  assert.equal(depot.default.sharedVec, null);
  assert.equal(depot.default.vLeaseStore, null);
  assert.equal(depot.default.depot, true);
  const pagesText = await bundleSmall('import { DEPOT_BUILD } from "./host/build-flavor.js";\nexport default DEPOT_BUILD;', false);
  const pages = await import(`data:text/javascript;base64,${Buffer.from(pagesText).toString("base64")}`);
  assert.equal(pages.default, false);
});

test("Depot build omits the image-vectors setting row while Pages build keeps it; both show Read text in images", async () => {
  const source = 'import { createSettingsPanel } from "./settings.js";\nexport default createSettingsPanel().settings.map((r) => r.id);';
  const depotText = await bundleSmall(source, true);
  const depot = await import(`data:text/javascript;base64,${Buffer.from(depotText).toString("base64")}`);
  assert.equal(depot.default.includes("image-vectors"), false);
  assert.equal(depot.default.includes("image-read-text"), true);
  const pagesText = await bundleSmall(source, false);
  const pages = await import(`data:text/javascript;base64,${Buffer.from(pagesText).toString("base64")}`);
  assert.equal(pages.default.includes("image-vectors"), true);
  assert.equal(pages.default.includes("image-read-text"), true);
});

test("the Depot engines list has no In-browser reading row; the Pages list keeps it", async () => {
  const source = 'import { engineRows } from "./view/engines-panel.js";\nexport default engineRows({ device: { state: "not-downloaded", mb: 39 } }).map((row) => row.id);';
  const depotText = await bundleSmall(source, true);
  const depot = await import(`data:text/javascript;base64,${Buffer.from(depotText).toString("base64")}`);
  assert.deepEqual(depot.default, ["device", "helper", "cloud"]);
  const pagesText = await bundleSmall(source, false);
  const pages = await import(`data:text/javascript;base64,${Buffer.from(pagesText).toString("base64")}`);
  assert.deepEqual(pages.default, ["device", "device-ocr", "helper", "cloud"]);
});

test("with office false a dropped file, a uri and a block ref give no office rows", () => {
  const data = (map, files = []) => ({
    getData: (type) => map[type] || "",
    files,
    items: files.map((file) => ({ kind: "file", getAsFile: () => file })),
    types: Object.keys(map),
  });
  const file = { name: "notes.docx", arrayBuffer: async () => new ArrayBuffer(0) };
  const url = "https://example.com/files/report.docx";
  const dropFile = data({}, [file]);
  assert.ok(parseDropPayload(dropFile).some((row) => row.office));
  assert.equal(parseDropPayload(dropFile, { office: false }).some((row) => row.office), false);
  const dropUri = data({ "text/uri-list": url, "text/plain": url });
  assert.ok(parseDropPayload(dropUri).some((row) => row.office));
  assert.equal(parseDropPayload(dropUri, { office: false }).some((row) => row.office), false);
  const dropBlock = data({ "roam/block-uid-list": "abc123XYZ" });
  const resolveUid = () => `[report](${url})`;
  assert.ok(parseDropPayload(dropBlock, { resolveUid }).some((row) => row.office));
  assert.equal(parseDropPayload(dropBlock, { resolveUid, office: false }).some((row) => row.office), false);
});

test("auto-enhance seeds true on a fresh API, keeps a saved true or false, coerces strings", async () => {
  const seed = async (saved) => {
    const store = new Map(saved === undefined ? [] : [["auto-enhance", saved]]);
    await initializeSettings({ settings: { get: (id) => store.get(id) ?? null, set: async (id, v) => { store.set(id, v); } } });
    return store.get("auto-enhance");
  };
  assert.equal(settingsDefaults()["auto-enhance"], true);
  assert.equal(await seed(undefined), true);
  assert.equal(await seed(true), true);
  assert.equal(await seed(false), false);
  assert.equal(normalizeSetting("auto-enhance", "true"), true);
  assert.equal(normalizeSetting("auto-enhance", "false"), false);
});

test("WO-12 Depot bundle: More like this is absent for note cards, present for picture cards, and pulls in no vector code", async () => {
  const source = [
    'import { buildMenu, flattenMenu } from "./view/menu-model.js";',
    'const note = { uid: "n1", type: "card", kind: "note", string: "Sunset over mountains" };',
    'const pic = { uid: "p1", type: "card", kind: "image", string: "![Lake](https://x.test/lake.png)" };',
    'const has = (m, id) => flattenMenu(m).some((row) => row.id === id);',
    'export default { noteOn: has(buildMenu("card", { item: note, imageVectors: true }), "more-like-this"), picOn: has(buildMenu("card", { item: pic, imageVectors: true }), "more-like-this") };',
  ].join("\n");
  const depotText = await bundleSmall(source, true);
  for (const marker of MARKERS) {
    assert.equal(depotText.includes(marker), false, `${marker} must not appear in Depot menu bundle`);
  }
  const depot = await import(`data:text/javascript;base64,${Buffer.from(depotText).toString("base64")}`);
  assert.equal(depot.default.noteOn, false, "Depot bundle must omit More like this on note cards");
  assert.equal(depot.default.picOn, true, "Depot bundle keeps More like this on picture cards");

  const pagesText = await bundleSmall(source, false);
  const pages = await import(`data:text/javascript;base64,${Buffer.from(pagesText).toString("base64")}`);
  assert.equal(pages.default.noteOn, true, "Pages bundle offers More like this on note cards when imageVectors is on");
});
