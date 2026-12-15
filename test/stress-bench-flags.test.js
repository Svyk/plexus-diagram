import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { armFlags, checkFlagNames, installSource, parseFlagSpec, patchBundle, specOf } from "../tools/live/stress/lib/flag-override.mjs";
import { serveBuild } from "../tools/live/stress/lib/serve.mjs";
import { ab, parseArgs as parseAbArgs, planOf } from "../tools/live/stress/ab.mjs";
import { parseArgs as parseRunArgs } from "../tools/live/stress/run.mjs";
import { defaultSpeedFlags } from "../src/settings.js";

// the shape every Plexus bundle ends with
const BUNDLE = `async function JBe(a){ globalThis.__got = a.extensionAPI.settings.get("speed-flags"); globalThis.__other = a.extensionAPI.settings.get("other"); globalThis.__panel = a.extensionAPI.settings.panel; return a.extensionAPI.settings.set("x", 1); }
async function tIe(){ return "off"; }
var Mfn={onload:JBe,onunload:tIe};export{Mfn as default,Q as thing,JBe as onload,tIe as onunload};
var Q=1;`;

const asModule = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`;

test("B1-6: patchBundle rewrites the onload export and leaves the rest alone", () => {
  const p = patchBundle(BUNDLE);
  assert.equal(p.patched, 1);
  assert.match(p.text, /__pxdOnload as onload,tIe as onunload/);
  assert.match(p.text, /var __pxdOnload=__pxdFlagWrap\(JBe\),Mfn=\{onload:__pxdOnload,onunload:tIe\};/);
  assert.equal(p.text.startsWith("async function JBe"), true);
  assert.equal(patchBundle("var a=1;").patched, 0);
  assert.equal(patchBundle("var M={onload:A,onunload:B};export{M as default};").patched, 0, "no onload export to replace");
});

test("B1-6: the wrapped onload sees the stored flags with the arm's flags laid over them, and nothing is written", async () => {
  const sets = [];
  const store = { "speed-flags": JSON.stringify({ slicedSettle: true, parking: false }), other: "keep" };
  const api = { settings: { get: (id) => store[id], set: (id, v) => { sets.push([id, v]); return "set-ok"; }, panel: { create() {} } }, ui: { x: 1 } };
  globalThis.__pxdBenchFlags = { slicedSettle: false, idlePark: true };
  try {
    const mod = await import(asModule(patchBundle(BUNDLE).text));
    assert.equal(typeof mod.onload, "function");
    assert.equal(mod.default.onload, mod.onload, "default and named export are the same wrapped function");
    const r = await mod.onload({ extensionAPI: api });
    assert.equal(r, "set-ok", "other calls pass through");
    assert.deepEqual(JSON.parse(globalThis.__got), { slicedSettle: false, parking: false, idlePark: true });
    assert.equal(globalThis.__other, "keep");
    assert.equal(globalThis.__panel, api.settings.panel, "objects such as settings.panel come back as they are");
    assert.deepEqual(sets, [["x", 1]], "the store was only written by the extension itself");
    assert.equal(store["speed-flags"], JSON.stringify({ slicedSettle: true, parking: false }), "the stored value is untouched");
    assert.ok(globalThis.__pxdBenchFlagsSeen >= 1, "the proof counter moved");
    // an arm that is ended returns the stored flags
    delete globalThis.__pxdBenchFlags;
    await mod.onload({ extensionAPI: api });
    assert.equal(globalThis.__got, store["speed-flags"]);
  } finally { delete globalThis.__pxdBenchFlags; delete globalThis.__pxdBenchFlagsSeen; delete globalThis.__got; delete globalThis.__other; delete globalThis.__panel; }
});

test("B1-6: the wrap also handles an unset or non-JSON stored flag", async () => {
  globalThis.__pxdBenchFlags = { idlePark: true };
  try {
    const mod = await import(asModule(patchBundle(BUNDLE).text) + "#b");
    for (const raw of [undefined, null, "", "not json"]) {
      await mod.onload({ extensionAPI: { settings: { get: () => raw, set() {} } } });
      assert.deepEqual(JSON.parse(globalThis.__got), { idlePark: true });
    }
  } finally { delete globalThis.__pxdBenchFlags; delete globalThis.__pxdBenchFlagsSeen; delete globalThis.__got; delete globalThis.__other; delete globalThis.__panel; }
});

test("B1-6: the real bundle ends with the shape patchBundle rewrites", { skip: !existsSync(new URL("../extension.js", import.meta.url)) }, () => {
  const text = readFileSync(new URL("../extension.js", import.meta.url), "utf8");
  const p = patchBundle(text);
  assert.equal(p.patched, 1, "the built extension.js ends with var M={onload:A,onunload:B};export{...A as onload...}");
  assert.ok(p.text.length > text.length && p.text.length - text.length < 2000);
  assert.ok(p.text.includes("__pxdOnload as onload"));
  assert.equal(p.text.slice(0, 100000), text.slice(0, 100000), "only the tail changes");
});

test("B1-6: flag specs parse against the speed flags of this checkout", () => {
  assert.deepEqual(parseFlagSpec("slicedSettle=off, idlePark=on"), { slicedSettle: false, idlePark: true });
  assert.throws(() => parseFlagSpec("notAFlag=off"), /not a speed flag/);
  assert.throws(() => parseFlagSpec("slicedSettle"), /name=on or name=off/);
  assert.throws(() => parseFlagSpec(""), /at least one/);
  assert.ok(Object.keys(defaultSpeedFlags()).includes("slicedSettle"));
  assert.deepEqual(armFlags(["a", "b"], false), { a: false, b: false });
  assert.equal(specOf(armFlags(["a", "b"], true)), "a=on,b=on");
  assert.throws(() => checkFlagNames(["slicedSettle", "zzz"]), /zzz/);
  assert.match(installSource({ a: false }), /__pxdBenchFlags=\{"a":false\}/);
});

test("B1-6: run.mjs takes --flags only with --build", () => {
  assert.deepEqual(parseRunArgs(["--build", "x", "--flags", "slicedSettle=off"]).flags, { slicedSettle: false });
  assert.throws(() => parseRunArgs(["--flags", "slicedSettle=off"]), /needs --build/);
});

test("B1-6: serveBuild with flags serves the rewritten bundle and refuses a bundle it cannot rewrite", async () => {
  const dir = mkdtempSync(join(tmpdir(), "flagserve-"));
  try {
    writeFileSync(join(dir, "extension.js"), BUNDLE);
    writeFileSync(join(dir, "extension.css"), "a{}");
    const listeners = [];
    const sent = [];
    const c = { closed: false, on: (f) => { listeners.push(f); return () => {}; }, async send(m, p) { sent.push([m, p]); return {}; } };
    const served = await serveBuild(c, dir, { flags: { idlePark: true } });
    await listeners[0]({ method: "Fetch.requestPaused", params: { requestId: "1", request: { url: "https://x/plexus-diagram/extension.js?v=1" } } });
    const body = Buffer.from(sent.find(([m]) => m === "Fetch.fulfillRequest")[1].body, "base64").toString("utf8");
    assert.match(body, /__pxdFlagWrap/);
    assert.equal(served.patched, 1);
    // without flags the file goes out as it is
    sent.length = 0;
    const plain = await serveBuild(c, dir);
    await listeners[1]({ method: "Fetch.requestPaused", params: { requestId: "2", request: { url: "https://x/plexus-diagram/extension.js" } } });
    assert.equal(Buffer.from(sent.find(([m]) => m === "Fetch.fulfillRequest")[1].body, "base64").toString("utf8"), BUNDLE);
    assert.equal(plain.patched, 0);
    writeFileSync(join(dir, "extension.js"), "var a=1;");
    await assert.rejects(() => serveBuild(c, dir, { flags: { idlePark: true } }), /cannot set speed flags/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("B1-6: ab.mjs --flag runs one build twice per pair, all flags off against all on, counterbalanced", async () => {
  const dir = mkdtempSync(join(tmpdir(), "flagab-"));
  const out = mkdtempSync(join(tmpdir(), "flagab-out-"));
  try {
    writeFileSync(join(dir, "extension.js"), BUNDLE);
    writeFileSync(join(dir, "extension.css"), "a{}");
    const a = parseAbArgs(["--flag", "slicedSettle,overviewCanvas", "--a", dir, "--scenario", "fit", "--n", "2", "--force"]);
    assert.deepEqual(a.flag, ["slicedSettle", "overviewCanvas"]);
    assert.deepEqual(planOf({ ...a, aa: false }).plan.map((p) => p.arm), ["A", "B", "B", "A"]);
    const calls = [];
    const log = [];
    const code = await ab(["--flag", "slicedSettle,overviewCanvas", "--a", dir, "--scenario", "fit", "--n", "2", "--force", "--out", out, "--wait", "0"], { log: (s) => log.push(s), sleep: async () => {}, main: async (argv) => { calls.push(argv); return 0; } });
    assert.equal(calls.length, 4);
    const flagsOf = (argv) => argv[argv.indexOf("--flags") + 1];
    assert.deepEqual(calls.map(flagsOf), ["slicedSettle=off,overviewCanvas=off", "slicedSettle=on,overviewCanvas=on", "slicedSettle=on,overviewCanvas=on", "slicedSettle=off,overviewCanvas=off"]);
    assert.ok(calls.every((argv) => argv[argv.indexOf("--build") + 1] === dir), "one build for every arm");
    assert.deepEqual(calls.map((argv) => argv[argv.indexOf("--label") + 1]), ["ab:A", "ab:B", "ab:B", "ab:A"]);
    assert.ok(log.join("\n").includes("A = ") && log.join("\n").includes("slicedSettle=off,overviewCanvas=off"));
    assert.equal(code, 1, "no result lines were written by the fake runs");
    // bad uses
    assert.equal(await ab(["--flag", "nope", "--a", dir, "--scenario", "fit", "--n", "5", "--dry"]), 2);
    assert.equal(await ab(["--flag", "slicedSettle", "--aa", "--a", dir, "--scenario", "fit", "--dry"]), 2);
    assert.equal(await ab(["--flag", "slicedSettle", "--a", dir, "--b", "/elsewhere", "--scenario", "fit", "--dry"]), 2);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});
