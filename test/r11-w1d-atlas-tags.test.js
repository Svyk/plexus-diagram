// R11 W1-D (HEP-16): Tags and attributes on boards in Atlas — extraction, tile pills, Tags filter chip,
// map search over tags, inline Edit tags… popover (one undo step, lossless), and Atlas piece isolation.
import test from "node:test";
import assert from "node:assert/strict";
import { build as esbuild } from "esbuild";

import { bundleBuildOptions } from "../build.mjs";
import { PIECES, assignModules } from "../scripts/pieces.mjs";
import { createDomStub } from "./fixtures/dom-stub.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { createAtlasIndex, atlasTitle } from "../src/model/atlas-index.js";
import { createAtlasActions } from "../src/model/atlas-actions.js";
import { createAtlasView, tileMenuItems } from "../src/view/atlas-view.js";
import { searchKey } from "../src/model/atlas-layout.js";
import {
  addBlockTag, applyBlockTagDiff, bareAttrUids, collectAtlasTags, entryHasTag,
  extractBlockTags, extractChildTags, removeBlockTag, tagsFromBoard,
} from "../src/model/atlas-tags.js";

const MINI = {
  count: 2, aspect: 5 / 3, empty: false, bounds: { x: 0, y: 0, w: 100, h: 60 },
  rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.25, type: "card", kind: "block", color: null, title: "Card" }],
  edges: [],
};

function manualTimers() {
  const q = [];
  const schedule = (fn) => {
    const job = { fn, live: true };
    q.push(job);
    return () => { job.live = false; };
  };
  return {
    idle: schedule,
    task: schedule,
    runAll(limit = 500) {
      let n = 0;
      while (q.length && n < limit) {
        const job = q.shift();
        if (!job.live) continue;
        n += 1;
        job.fn();
      }
      return n;
    },
  };
}

test("atlas-tags: extracts inline #tag, #[[tag]], [[tag]] and child attributes while ignoring diagram macro and class tags", () => {
  assert.deepEqual(
    extractBlockTags("{{[[diagram]]:Roadmap}} #project #[[Q2 Plan]] [[Team]] #.bg-blue #[[.card-dark]] ((abc123))"),
    ["#project", "#Q2 Plan", "#Team"],
  );
  assert.deepEqual(extractBlockTags("{{[[diagram]]}}"), [], "never extracts diagram from macro");
  assert.deepEqual(extractBlockTags("{{[[diagram]]:Sprint #urgent}} #project"), ["#project", "#urgent"]);

  const kids = [
    { ":block/uid": "a1", ":block/string": "Status:: Active", ":block/order": 0 },
    { ":block/uid": "a2", ":block/string": "Priority:: [[High]]", ":block/order": 1 },
    { ":block/uid": "a3", ":block/string": "Tags:: #ops [[Infra]]", ":block/order": 2 },
    { ":block/uid": "a4", ":block/string": "Owner::", ":block/order": 3 },
    { ":block/uid": "c1", ":block/string": "Random card #not-a-board-tag", ":block/order": 4, ":block/props": { plexus: { x: 10, y: 20 } } },
    { ":block/uid": "c2", ":block/string": "#unpositioned", ":block/order": 5 },
    { ":block/uid": "conn", ":block/string": "Connections", ":block/order": 6, ":block/props": { plexus: { type: "edges" } } },
  ];
  assert.deepEqual(bareAttrUids(kids), ["a4"]);
  const members = new Map([["a4", [{ ":block/uid": "a4v", ":block/string": "[[Alice]]", ":block/order": 0 }]]]);
  assert.deepEqual(
    extractChildTags(kids, members),
    ["#unpositioned", "Status:: Active", "Priority:: High", "#ops", "#Infra", "Owner:: Alice"],
  );
  assert.deepEqual(
    tagsFromBoard("{{[[diagram]]:Roadmap}} #project #Project", kids, members),
    ["#project", "#unpositioned", "Status:: Active", "Priority:: High", "#ops", "#Infra", "Owner:: Alice"],
  );
});

test("atlas-tags: block-string tag edits never touch {{[[diagram]]}} or layout props and preserve atlasTitle", () => {
  const s0 = "{{[[diagram]]:Roadmap}}";
  const s1 = addBlockTag(s0, "project");
  assert.equal(s1, "{{[[diagram]]:Roadmap}} #project");
  assert.equal(atlasTitle(s1), "Roadmap", "trailing tags do not corrupt atlasTitle");
  const s2 = addBlockTag(s1, "Q2 Plan");
  assert.equal(s2, "{{[[diagram]]:Roadmap}} #project #[[Q2 Plan]]");
  assert.equal(addBlockTag(s2, "PROJECT"), s2, "case-insensitive dedup");
  assert.equal(atlasTitle(s2), "Roadmap");

  const s3 = applyBlockTagDiff(s2, { remove: ["#project"], add: ["urgent"] });
  assert.equal(s3, "{{[[diagram]]:Roadmap}} #[[Q2 Plan]] #urgent");
  assert.equal(removeBlockTag(s3, "Q2 Plan"), "{{[[diagram]]:Roadmap}} #urgent");

  // Bare diagram macro stays untitled when tagged.
  const bare = addBlockTag("{{[[diagram]]}}", "work");
  assert.equal(bare, "{{[[diagram]]}} #work");
  assert.equal(atlasTitle(bare), "", "bare macro with tags remains untitled");
});

test("atlas-index + atlas-actions: reads inline and bare child attributes lazily with zero writes, and editTags writes once", async () => {
  const fake = createFakeRoam();
  fake.seedPage({ title: "diagram", uid: "diagramPg" });
  fake.seedPage({
    title: "Work",
    uid: "workPg1",
    children: [
      {
        uid: "brd1",
        string: "{{[[diagram]]:Roadmap}} #project",
        props: { plexus: { v: 2, bgColor: "warm" } },
        children: [
          { uid: "st1", string: "Status:: Active", order: 0 },
          { uid: "own1", string: "Owner::", order: 1, children: [{ uid: "ownVal1", string: "[[Alice]]", order: 0 }] },
        ],
      },
    ],
  });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  const timers = manualTimers();
  const index = createAtlasIndex({ host, timers });

  const writesBefore = fake.log.length;
  const p = index.refresh();
  timers.runAll();
  await p;
  assert.deepEqual(index.get("brd1").tags, ["#project"], "Read 1 extracts inline block tags with zero extra reads");
  assert.equal(index.get("brd1").title, "Roadmap");

  // Read 2 Top + lazy bare-attribute member read.
  index.ensureMinis(["brd1"]);
  timers.runAll();
  assert.deepEqual(index.get("brd1").tags, ["#project", "Status:: Active", "Owner:: Alice"]);
  assert.equal(fake.log.length, writesBefore, "zero writes on reading tags and attributes");

  // Edit tags in one undo step (single updateBlock write, props untouched).
  const actions = createAtlasActions({ host, index });
  const res = await actions.editTags("brd1", { add: ["#urgent", "Q2 Plan"], remove: ["#project"] });
  assert.equal(res.ok, true);
  assert.equal(fake.log.length - writesBefore, 1, "one single block-string write (one undo step)");
  assert.equal(host.blockString("brd1"), "{{[[diagram]]:Roadmap}} #urgent #[[Q2 Plan]]");
  assert.deepEqual(fake.props("brd1").plexus, { v: 2, bgColor: "warm" }, "layout props untouched");
  assert.deepEqual(index.get("brd1").tags, ["#urgent", "#Q2 Plan", "Status:: Active", "Owner:: Alice"]);
  index.dispose();
});

test("atlas-view: draws up to 3 tag pills +N, filters map by Tags chip, matches tags in search, and Edit tags… popover saves once", async () => {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  try {
    const doc = stub.document;
    const win = stub.window;
    const mount = doc.createElement("div");
    doc.body.append(mount);
    const list = [
      {
        uid: "b1", title: "Alpha", string: "{{[[diagram]]:Alpha}} #project #sprint #design #extra",
        tags: ["#project", "#sprint", "#design", "#extra"],
        kind: "plexus", pageUid: "p1", pageTitle: "Work", orderPath: [0], mini: MINI, miniState: "full", cards: 2, boards: 0, parent: null,
      },
      {
        uid: "b2", title: "Beta", string: "{{[[diagram]]:Beta}} #project",
        tags: ["#project", "Status:: Active"],
        kind: "plexus", pageUid: "p2", pageTitle: "Home", orderPath: [0], mini: MINI, miniState: "full", cards: 1, boards: 0, parent: null,
      },
      {
        uid: "b3", title: "Gamma", string: "{{[[diagram]]:Gamma}}",
        tags: ["Status:: Done"],
        kind: "plexus", pageUid: "p3", pageTitle: "Archive", orderPath: [0], mini: MINI, miniState: "full", cards: 1, boards: 0, parent: null,
      },
    ];
    assert.ok(searchKey(list[1]).includes("status:: active"), "searchKey includes attributes");
    assert.ok(collectAtlasTags(list)[0].label === "#project" && collectAtlasTags(list)[0].count === 2);
    assert.equal(entryHasTag(list[0], "#PROJECT"), true);
    assert.equal(entryHasTag(list[2], "#project"), false);

    const listeners = new Set();
    const index = {
      entries: () => list,
      get: (uid) => list.find((e) => e.uid === uid) || null,
      version: () => 1,
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      refresh: () => Promise.resolve(),
      ensureMinis() {},
    };
    const editCalls = [];
    const view = createAtlasView({
      doc, win, mount, index,
      insets: () => ({ top: 40, right: 0, bottom: 0, left: 0 }),
      flags: { atlasMotion: false },
      onEditTags: async (uid, diff) => {
        editCalls.push({ uid, diff });
        const e = index.get(uid);
        e.string = applyBlockTagDiff(e.string, diff);
        e.tags = [...extractBlockTags(e.string), ...(e.tags || []).filter((t) => !t.startsWith("#"))];
        for (const fn of listeners) fn({ membership: true, minis: [] });
        return { ok: true, string: e.string, tags: e.tags };
      },
    });
    const root = mount.querySelector(".pxd-atlas");
    const canvas = root.querySelector(".pxd-atlas__canvas");
    const texts = () => (canvas.__ctx?.ops || []).filter((o) => o[0] === "fillText").map((o) => o[2]);
    const fire = (target, type, init = {}) => stub.dispatch(target, type, { button: 0, ...init });

    view.show({});
    stub.flushFrames();

    // 1. Tile draws up to 3 tag pills + +1 overflow indicator on b1.
    const drawnText = texts();
    assert.ok(drawnText.includes("#project"), "draws #project pill");
    assert.ok(drawnText.includes("+1"), "caps at 3 pills + +1 overflow");

    // 2. Tags chip exists and opens filter popover.
    const tagsChip = root.querySelector(".pxd-atlas__tags-chip");
    assert.ok(tagsChip && tagsChip.style.display !== "none", "Tags chip visible");
    fire(tagsChip, "click");
    const pop = root.querySelector(".pxd-atlas__tag-pop");
    assert.ok(pop, "tag filter popover opened");
    const projectOpt = [...pop.querySelectorAll(".pxd-atlas__tag-opt")].find((b) => b.dataset.tagLabel === "#project");
    assert.ok(projectOpt, "#project option listed");
    fire(projectOpt, "click");
    stub.flushFrames();

    assert.equal(view.stats().activeTag, "#project");
    assert.equal(root.querySelector(".pxd-atlas__count").textContent, "2 of 3 diagrams · #project");
    assert.ok(view.tileScreenRect("b1") && view.tileScreenRect("b2"), "matching boards visible");
    assert.equal(view.tileScreenRect("b3"), null, "non-matching board filtered out");

    // Esc clears active tag filter cleanly without closing Atlas.
    stub.dispatch(root, "keydown", { key: "Escape" });
    stub.flushFrames();
    assert.equal(view.isOpen(), true);
    assert.equal(view.stats().activeTag, null);
    assert.equal(root.querySelector(".pxd-atlas__count").textContent, "3 diagrams");
    assert.ok(view.tileScreenRect("b3"), "all boards restored");

    // 3. Map search matches board tags and attributes.
    const search = root.querySelector(".pxd-atlas__search");
    search.value = "active";
    fire(search, "input");
    assert.equal(view.stats().matches, 1, "search matches Status:: Active");
    search.value = "";
    fire(search, "input");

    // 4. Context menu has Edit tags… and inline popover saves add/remove in one call.
    assert.ok(tileMenuItems(list[1], { canEditTags: true }).some(([label, id]) => label === "Edit tags\u2026" && id === "tags"));
    const r2 = view.tileScreenRect("b2");
    fire(canvas, "contextmenu", { clientX: r2.left + r2.x + 20, clientY: r2.top + r2.y + 20 });
    const editItem = [...root.querySelectorAll(".pxd-atlas__menu-item")].find((b) => b.textContent === "Edit tags\u2026");
    assert.ok(editItem, "Edit tags… in tile context menu");
    fire(editItem, "click");
    const editor = root.querySelector(".pxd-atlas__tag-editor");
    assert.ok(editor, "inline tag editor popover opened");
    // Remove #project and add #focus.
    const rmBtn = [...editor.querySelectorAll(".pxd-atlas__tag-pill-x")].find((b) => b.dataset.removeTag === "#project");
    assert.ok(rmBtn);
    fire(rmBtn, "click");
    const input = editor.querySelector("input");
    input.value = "focus";
    fire(editor.querySelector(".pxd-atlas__tag-save"), "click");
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(editCalls.length, 1, "single batch edit call (one undo step)");
    assert.deepEqual(editCalls[0], { uid: "b2", diff: { add: ["#focus"], remove: ["#project"] } });
    assert.equal(root.querySelector(".pxd-atlas__tag-editor"), null, "editor closed after save");
    view.destroy();
  } finally { restore(); }
});

test("piece invariant: src/model/atlas-tags.js is in the atlas piece, never in core", async () => {
  assert.ok(PIECES.atlas.includes("src/model/atlas-tags.js"));
  const scan = await esbuild({ ...bundleBuildOptions({ metafile: true }), minify: false });
  const plan = assignModules(scan.metafile, PIECES, "src/extension.js");
  assert.ok(scan.metafile.inputs["src/model/atlas-tags.js"], "atlas-tags.js is in the build");
  assert.equal(plan.core.has("src/model/atlas-tags.js"), false, "not in core");
  assert.equal(plan.owner.get("src/model/atlas-tags.js"), "atlas", "owned by atlas piece");
});
