// R10 Y2 item 9: the library paints the host's rows first; roam-plexus drawings and shapes join when their answer is
// ready, in their own groups after the host's, and a stale answer is never painted.
import assert from "node:assert/strict";
import test from "node:test";

import { createPanel } from "../src/view/panel.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); };

function setup() {
  const stub = createDomStub();
  const restore = stub.install();
  const root = stub.document.createElement("div");
  root.className = "pxd-root";
  stub.document.body.append(root);
  const gates = new Map();
  const plexus = {
    available: () => true,
    onChange: () => () => {},
    warm: () => Promise.resolve(),
    find(opts) {
      const text = String(opts?.text || "").toLowerCase();
      const out = [
        { string: "((d1))", kind: "drawing", text: "Arrow garden", label: "Garden", coverKey: "rp:d:d1@1" },
        { string: "((s1))", kind: "shape", text: "Arrow right", label: "Arrows", library: "Visual notes", coverKey: "rp:s:x1@h1" },
      ].filter((c) => c.text.toLowerCase().includes(text));
      const gate = gates.get(text);
      return gate ? gate.then(() => out) : Promise.resolve(out);
    },
    owns: (uid) => uid === "d1" || uid === "s1",
    cover: { peek: () => Promise.resolve(null), make: () => Promise.resolve(null), allow: () => false, busy: () => false, cancel() {} },
    picture: () => Promise.resolve(null),
    open: () => true,
    stats: () => ({}),
  };
  const host = {
    browse: () => ({ rows: [], queries: [] }),
    librarySearch: (filter) => ({
      rows: [
        { string: "[[Arrow notes]]", text: "Arrow notes", kind: "page", label: "page" },
        { string: "((d1))", text: "Arrow garden", kind: "block", label: "block" },
      ].filter((r) => r.text.toLowerCase().includes(String(filter.text || "").toLowerCase())),
      queries: [],
    }),
  };
  const timers = { later: () => () => {}, frame: () => () => {} };
  const panel = createPanel({ doc: stub.document, root, host, timers, on: { preview: { request: () => {}, cancel() {} }, plexus } });
  const input = root.querySelector(".pxd-panel__input");
  const search = async (text) => {
    input.value = text;
    stub.dispatch(input, "keydown", { key: "Enter", bubbles: true });
    await flush();
  };
  const groups = () => root.querySelectorAll(".pxd-panel__list .pxd-panel__group").map((g) => g.textContent);
  const strings = () => root.querySelectorAll(".pxd-panel__list .pxd-panel__row").map((r) => r.dataset.string);
  return { restore, panel, gates, search, groups, strings, input, stub };
}

test("Y2-9: host rows paint while roam-plexus is still answering; its groups join after", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await flush();
  let release;
  f.gates.set("arrow", new Promise((r) => { release = r; }));
  await f.search("arrow");
  assert.deepEqual(f.groups(), ["Cards"], "the host's rows are painted first");
  assert.deepEqual(f.strings(), ["[[Arrow notes]]"], "a block roam-plexus owns is left for its own group");
  release();
  await flush();
  assert.deepEqual(f.groups(), ["Cards", "Drawings", "Shapes"]);
  assert.deepEqual(f.strings(), ["[[Arrow notes]]", "((d1))", "((s1))"]);
});

test("Y2-9: a roam-plexus answer for an older search is not painted", async (t) => {
  const f = setup();
  t.after(f.restore);
  f.panel.open("search");
  await flush();
  let release;
  f.gates.set("arrow", new Promise((r) => { release = r; }));
  await f.search("arrow");
  await f.search("notes");
  release();
  await flush();
  assert.deepEqual(f.groups(), ["Cards"]);
  assert.deepEqual(f.strings(), ["[[Arrow notes]]"]);
});
