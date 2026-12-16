import assert from "node:assert/strict";
import test from "node:test";

import { attributeStalls, clearNameCache, describeSource, nameCacheSize, nameScripts } from "../tools/live/stress/lib/names.mjs";
import { buildReport, topOwners } from "../tools/live/stress/report.mjs";

const SETTINGS = (title) => `x.settings.panel.create({tabTitle: "${title}", settings: []});`;
const CORE = `var shared=(0,o.default)("__core-js_shared__",{});(shared.versions||(shared.versions=[])).push({version:"2.6.12",mode:"global"});`;

test("B1-3: describeSource names an extension by its tabTitle, then its banner, and finds the core-js version", () => {
  assert.deepEqual(describeSource(`${SETTINGS("Better Tasks")}\n${SETTINGS("Better Tasks")}\n${SETTINGS("Other")}`), { name: "Better Tasks", corejs: null });
  assert.equal(describeSource(`/*! Smart Thing v1.2.3 | MIT */ var a=1`).name, "Smart Thing");
  assert.equal(describeSource(`var a = "Roam Grid"; // roam-grid`).name, "roam-grid");
  assert.equal(describeSource(`var a=1`).name, null);
  const withCore = describeSource(`${SETTINGS("Zotero")} ${CORE}`);
  assert.equal(withCore.name, "Zotero");
  assert.equal(withCore.corejs, "2.6.12");
  assert.equal(describeSource(`window.__plexusDiagram = {}; el.className = "pxd-root"`).name, "plexus-diagram");
  assert.equal(describeSource(`core-js ... no version here`).corejs, "unknown");
});

// a fake CDP connection: scripts it announces on Debugger.enable, sources it serves, and a log of what was asked
function fakeConn(scripts, { pageResult = {} } = {}) {
  const listeners = [];
  const calls = [];
  return {
    calls,
    on(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
    async send(method, params = {}) {
      calls.push(method);
      if (method === "Debugger.enable") {
        for (const s of scripts) for (const l of listeners.slice()) l({ method: "Debugger.scriptParsed", params: { scriptId: s.id, url: s.url, length: s.src.length, hash: s.hash } });
        return {};
      }
      if (method === "Debugger.getScriptSource") {
        const s = scripts.find((x) => x.id === params.scriptId);
        return { result: { scriptSource: s ? s.src : "" } };
      }
      if (method === "Runtime.evaluate") {
        if (/fetch\(url\)/.test(params.expression)) return { result: { result: { value: JSON.stringify(pageResult) } } };
        return { result: { result: {} } };
      }
      return {};
    },
  };
}

test("B1-3: a blob script is named from its text through getScriptSource once, and the hash cache spares the reload", async () => {
  clearNameCache();
  const a = { id: "1", url: "blob:https://x/aaaaaa", src: `${SETTINGS("Better Tasks")} ${CORE}`, hash: "h-a" };
  const c1 = fakeConn([a]);
  const n1 = await nameScripts(c1, [a.url], { settleMs: 0 });
  assert.equal(n1[a.url].name, "Better Tasks");
  assert.equal(n1[a.url].corejs, "2.6.12");
  assert.equal(n1[a.url].hash, "h-a");
  assert.equal(c1.calls.filter((m) => m === "Debugger.getScriptSource").length, 1);
  assert.equal(nameCacheSize(), 1);
  // the page reloaded: same text, new blob URL, same hash
  const b = { ...a, id: "9", url: "blob:https://x/bbbbbb" };
  const c2 = fakeConn([b]);
  const n2 = await nameScripts(c2, [b.url], { settleMs: 0 });
  assert.equal(n2[b.url].name, "Better Tasks");
  assert.equal(n2[b.url].corejs, "2.6.12");
  assert.equal(c2.calls.filter((m) => m === "Debugger.getScriptSource").length, 0, "no source read for a hash already seen");
});

test("B1-3: a script bigger than the cap is scanned inside the page and never pulled over CDP", async () => {
  clearNameCache();
  const big = { id: "5", url: "blob:https://x/cccccc", src: "x".repeat(50), hash: "h-big" };
  const c = fakeConn([big], { pageResult: { [big.url]: { name: "Huge Ext", corejs: "3.1.0" } } });
  const n = await nameScripts(c, [big.url], { settleMs: 0, cap: 10 });
  assert.equal(n[big.url].name, "Huge Ext");
  assert.equal(n[big.url].corejs, "3.1.0");
  assert.equal(c.calls.filter((m) => m === "Debugger.getScriptSource").length, 0);
});

test("B1-3: an unreadable script keeps its ext:<tail> label", async () => {
  clearNameCache();
  const s = { id: "7", url: "blob:https://x/dddddd", src: "var a=1", hash: "h-d" };
  const n = await nameScripts(fakeConn([s]), [s.url], { settleMs: 0 });
  assert.equal(n[s.url].name, "ext:dddddd");
});

test("B1-3: owner.byName lists every owner but Plexus, and corejs rides along", () => {
  const names = { "blob:p": { name: "plexus-diagram" }, "blob:b": { name: "Better Tasks", corejs: "2.6.12" }, "blob:z": { name: "Zotero" } };
  const sum = { stalls: { list: [
    { d: 100, sl: 5, scripts: [{ u: "blob:p", d: 60, f: 10 }, { u: "blob:b", d: 30, f: 6 }] },
    { d: 50, sl: 0, scripts: [{ u: "https://roamresearch.com/m.js", d: 20, f: 0 }, { u: "blob:z", d: 20, f: 0 }] },
  ] } };
  const o = attributeStalls(sum, names);
  assert.deepEqual(o.byName, { "Better Tasks": 30, roam: 20, Zotero: 20 });
  assert.deepEqual(o.corejs, { "Better Tasks": "2.6.12" });
  assert.equal(o.plexus, 50);
});

test("B1-3: the report names the top two owners outside Plexus per scenario, old rows included", () => {
  const mk = (byName, extra = {}) => ({ run: "r1", at: "2026-12-15T10:00:00Z", label: "base", group: "move", scenario: "wheel-pan", i: 1, n: 1, traced: false, window: { inner: [1200, 877], dpr: 1, hz: 240 },
    stalls: { n: 1, total: 60, worst: 60, list: [] }, frames: {}, owner: { plexus: 5, roam: 0, other: {}, render: 0, unattributed: 0, ...(byName ? { byName } : {}), ...extra } });
  const rows = [mk({ "Better Tasks": 40, roam: 10, Zotero: 3 }), mk({ "Better Tasks": 50, roam: 12, Zotero: 4 })];
  assert.deepEqual(topOwners(rows).map(([k]) => k), ["Better Tasks", "roam"]);
  const old = [mk(null, { roam: 30, other: { Plexus: 263 } })];
  assert.deepEqual(topOwners(old).map(([k]) => k), ["Plexus", "roam"]);
  const md = buildReport({ outDir: "/nonexistent", label: "base", lines: rows, noise: [], budgets: { targets: {}, scenarios: {} } });
  assert.ok(md.includes("who (top 2 outside Plexus, ms)"));
  assert.ok(md.includes("Better Tasks 45, roam 11"));
});
