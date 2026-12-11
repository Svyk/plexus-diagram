// F1: Kanban and Table plan a drop or fill against the entity read again just before it (a stale or failed read
// writes nothing), and a roam-plexus shape block is never written.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBoard } from "../src/model/board.js";
import { mountKanban } from "../src/view/kanban-view.js";
import { mountTable } from "../src/view/table-view.js";
import * as attrExtra from "../src/view/attr-extra.js";

const FRESH_MS = attrExtra.EXTRA_FRESH_MS ?? 1500;
import { createDomStub } from "./fixtures/dom-stub.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const ev = (type, extra = {}) => ({ type, bubbles: true, stopPropagation() {}, preventDefault() {}, ...extra });

function boardOf(cards, plexus = {}) {
  return buildBoard({
    ":block/uid": "brd000001",
    ":block/string": "{{[[diagram]]}}",
    ":block/props": { ":plexus": { ":v": 2, ...Object.fromEntries(Object.entries(plexus).map(([k, v]) => [`:${k}`, v])) } },
    ":block/children": cards.map((c, i) => ({
      ":block/uid": c.uid,
      ":block/string": c.string,
      ":block/order": i,
      ":block/props": { ":plexus": { ":x": i * 300, ":y": 0, ":w": 200, ":h": 100 } },
      ":block/children": (c.kids || []).map((k, j) => ({ ":block/uid": k.uid, ":block/string": k.string, ":block/order": j })),
    })),
  });
}

function hostWith(entities, extra = {}) {
  const calls = { many: [], update: [], create: [], forgot: [] };
  const host = {
    q: () => [],
    blockString: () => "",
    attrKidsMany(refs) {
      calls.many.push(refs);
      return new Map(refs.map((r) => {
        const key = r.title ? `t:${r.title}` : `u:${r.uid}`;
        return [key, entities[key] ?? null];
      }));
    },
    forgetAttrKids(ref) { calls.forgot.push(ref); },
    passThroughNames: () => new Set(["roam/meta"]),
    updateString(uid, string) { calls.update.push({ uid, string }); },
    createBlock(arg) { calls.create.push(arg); },
    group: async (fn) => fn(),
    ...extra,
  };
  return { host, calls };
}

function kanbanOf(board, host, field) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  board.plexus = { ...(board.plexus || {}), kanban: field };
  const view = mountKanban({ doc: stub.document, root, host, getBoard: () => board });
  view.open();
  const col = (name) => [...root.querySelectorAll(".pxd-kanban__column")].find((c) => c.getAttribute("data-column") === name);
  const drag = (uid, name) => {
    root.querySelector(`[data-uid="${uid}"]`).dispatchEvent(ev("pointerdown"));
    col(name).dispatchEvent(ev("pointerup"));
  };
  return { view, root, col, drag };
}

function later(fn) {
  const real = Date.now;
  Date.now = () => real() + FRESH_MS + 1000;
  try { return fn(); } finally { Date.now = real; }
}

function tableOf(board, host) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const root = stub.document.createElement("div");
  stub.document.body.append(root);
  const table = mountTable({ doc: stub.document, root, host, getBoard: () => board });
  table.open();
  const fill = (col, uid, value) => {
    const input = [...root.querySelectorAll(".pxd-table__fill")].find((el) => {
      const td = el.closest?.("td") || el.parentElement;
      return td?.getAttribute?.("data-col") === col && td.closest?.("tr")?.getAttribute?.("data-uid") === uid;
    });
    assert.ok(input, `a ${col} fill input for ${uid}`);
    input.value = value;
    input.dispatchEvent(ev("keydown", { key: "Enter" }));
  };
  return { table, root, fill };
}

test("F1 Kanban: a drop plans against the page read again, not the read from when it opened", async () => {
  const board = boardOf([
    { uid: "pcard0001", string: "[[Apollo]]" },
    { uid: "ncard0001", string: "Note", kids: [{ uid: "nk1", string: "Priority:: Medium" }] },
  ]);
  const entities = { "t:Apollo": [{ uid: "ap1", string: "Priority:: High", order: 0 }] };
  const { host, calls } = hostWith(entities);
  const k = kanbanOf(board, host, "Priority");
  entities["t:Apollo"] = [{ uid: "ap2", string: "Priority:: Low", order: 0 }];
  await later(async () => {
    k.drag("pcard0001", "Medium");
    await tick();
  });
  assert.deepEqual(calls.update, [{ uid: "ap2", string: "Priority:: Medium" }]);
  k.view.dispose();
});

test("F1 Kanban: a drop on a card whose entity read failed writes nothing", async () => {
  const board = boardOf([
    { uid: "pcard0001", string: "[[Apollo]]" },
    { uid: "ncard0001", string: "Note", kids: [{ uid: "nk1", string: "Priority:: Low" }] },
  ]);
  const { host, calls } = hostWith({});
  const k = kanbanOf(board, host, "Priority");
  k.drag("pcard0001", "Low");
  await tick();
  assert.deepEqual(calls.update, []);
  assert.deepEqual(calls.create, []);
  k.view.dispose();
});

test("F1 Kanban: a library shape card's value goes under the card block, never the shape block", async () => {
  const board = boardOf([
    { uid: "scard0001", string: "((shp000001))" },
    { uid: "ncard0001", string: "Note", kids: [{ uid: "nk1", string: "Priority:: Low" }] },
  ]);
  const { host, calls } = hostWith({ "u:shp000001": [{ uid: "kw1", string: "Priority:: High", order: 0 }] }, {
    blockString: (uid) => (uid === "shp000001" ? "Check mark" : ""),
    pageTitleOf: (uid) => (uid === "shp000001" ? "Plexus/Libraries/Visual notes" : ""),
  });
  const k = kanbanOf(board, host, "Priority");
  await later(async () => {
    k.drag("scard0001", "Low");
    await tick();
  });
  assert.deepEqual(calls.update, []);
  assert.deepEqual(calls.create.map((c) => [c.parentUid, c.string]), [["scard0001", "Priority:: Low"]]);
  k.view.dispose();
});

test("F1 table: a fill writes nothing when the page got that attribute after the table opened", async () => {
  const board = boardOf([
    { uid: "pcard0001", string: "[[Apollo]]" },
    { uid: "ncard0001", string: "Note", kids: [{ uid: "nk1", string: "Owner:: Ann" }] },
  ]);
  const entities = { "t:Apollo": [{ uid: "ap1", string: "Status:: Open", order: 0 }] };
  const { host, calls } = hostWith(entities, { pageUid: () => "pageApollo" });
  const t = tableOf(board, host);
  entities["t:Apollo"] = [{ uid: "ap1", string: "Status:: Open", order: 0 }, { uid: "ap2", string: "Owner:: Bo", order: 1 }];
  await later(async () => {
    t.fill("Owner", "pcard0001", "Sam");
    await tick();
  });
  assert.deepEqual(calls.create, []);
  t.table.dispose();
});
