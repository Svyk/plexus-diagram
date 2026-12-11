// R9 B2: attribute lanes through the session on the new attribute model. A drop edits the block that holds the value
// (a value child under a bare Name::, a page's own block), "none" deletes a leaf value child with an undo that brings
// it back under the same uid, and laneKids reads through host.attrKids with a pullTree fallback.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { createHost } from "../src/host/roam.js";
import { acquireSession, extendSession, resetSessions } from "../src/session.js";
import "../src/session-lanes.js";

afterEach(() => resetSessions());

const card = (uid, string, x, y, children = []) => ({ uid, string, props: { plexus: { x, y, w: 120, h: 60 } }, children });
const lane = (children, plexus = {}) => ({
  uid: "L",
  string: "Lane",
  props: { plexus: { type: "section", look: "lane", axis: "horizontal", x: 0, y: 0, w: 600, h: 300, attr: "Priority", bands: ["High", "Low"], ...plexus } },
  children,
});

function setup(children, { pages = [], hostPatch = null } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  for (const page of pages) fake.seedPage(page);
  fake.seedBoard({ uid: "BRD", props: { plexus: { v: 2 } }, children: [lane(children)] });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  if (hostPatch) hostPatch(host, fake);
  const session = acquireSession("BRD", { host, linkDelay: 0 });
  fake.clearLog();
  return { fake, host, session };
}

const updates = (fake) => fake.writesLog().filter((w) => w[0] === "update" && typeof fake.block(w[1])?.string === "string" && !fake.props(w[1])?.plexus).map((w) => w[1]);
const creates = (fake) => fake.writesLog().filter((w) => w[0] === "create");
const deletes = (fake) => fake.writesLog().filter((w) => w[0] === "delete").map((w) => w[1]);

test("R9 lanes: a drop on a bare Priority:: with a child value rewrites the child, not the attribute block", async () => {
  const { fake, session } = setup([card("x", "Task X", 20, 40, [{ uid: "x1", string: "Priority::", children: [{ uid: "x1a", string: "High" }] }])]);
  assert.equal(session.board.items.get("x").laneMark.label, "High", "the child value is the card's value");
  await session.commitMove(["x"], 200, 0);
  await fake.flush();
  assert.equal(fake.block("x1").string, "Priority::");
  assert.equal(fake.block("x1a").string, "Low");
  assert.deepEqual(creates(fake), []);
  assert.equal(session.board.items.get("x").laneMark.label, "Low");
});

test("R9 lanes: a page card reads Priority:: on the page and a drop rewrites the page's block, no new block", async () => {
  const { fake, session } = setup([card("p", "[[Apollo]]", 20, 40)], {
    pages: [{ title: "Apollo", uid: "pgApollo", children: [{ uid: "ap1", string: "Priority:: High" }, { uid: "ap2", string: "notes" }] }],
  });
  assert.equal(session.board.items.get("p").laneMark.label, "High");
  await session.commitMove(["p"], 200, 0);
  await fake.flush();
  assert.equal(fake.block("ap1").string, "Priority:: Low");
  assert.deepEqual(creates(fake), [], "nothing created under the card or the page");
  assert.deepEqual(fake.children("p"), []);
  assert.equal(session.board.items.get("p").laneMark.label, "Low", "the mark follows at once");
});

test("R9 lanes: none deletes a leaf value child; a ref card's mark follows at once", async () => {
  const { fake, session } = setup([card("r", "((T))", 20, 40)], {
    pages: [{ title: "Src", uid: "SRC", children: [{ uid: "T", string: "Target", children: [{ uid: "T1", string: "Priority::", children: [{ uid: "T1a", string: "[[High]]" }] }] }] }],
  });
  assert.equal(session.board.items.get("r").laneMark.label, "High");
  await session.commitMove(["r"], 400, 0);
  await fake.flush();
  assert.deepEqual(deletes(fake), ["T1a"]);
  assert.equal(fake.block("T1").string, "Priority::", "the attribute block stays");
  assert.equal(session.board.items.get("r").laneMark.none, true);
});

test("R9 lanes: none on an inline tail with children writes nothing", async () => {
  const { fake, session } = setup([card("y", "Task Y", 20, 40, [{ uid: "y1", string: "Priority:: High", children: [{ uid: "y1a", string: "why it is high" }] }])]);
  await session.commitMove(["y"], 400, 0);
  await fake.flush();
  assert.equal(fake.block("y1").string, "Priority:: High");
  assert.deepEqual(updates(fake).filter((u) => u === "y1" || u === "y1a"), []);
  assert.deepEqual(deletes(fake), []);
});

test("R9 lanes: a big drag into none deletes a value child and undo creates it again with the same uid", async () => {
  const many = Array.from({ length: 30 }, (_, i) => card(`m${i}`, `M${i}`, 10 + (i % 5) * 30, 10 + Math.floor(i / 5) * 40,
    i === 0 ? [{ uid: "v0", string: "Priority::", children: [{ uid: "v0a", string: "High" }] }] : i % 2 ? [{ uid: `v${i}`, string: "Priority:: High" }] : []));
  const { fake, session } = setup(many);
  fake.trackUndo = true;
  await session.commitMove(many.map((c) => c.uid), 400, 0);
  await fake.flush();
  assert.equal(fake.has("v0a"), false, "the leaf value child is deleted");
  assert.equal(fake.block("v1").string, "Priority::");
  await session.undo();
  await fake.flush();
  assert.equal(fake.block("v0a")?.string, "High");
  assert.equal(fake.block("v0a").parent, "v0");
  assert.equal(fake.block("v1").string, "Priority:: High");
});

test("R9 lanes: laneKids takes a uid or a ref, reads host.attrKids, falls back to pullTree", () => {
  let api = null;
  const off = extendSession((_s, a) => { api = a; });
  const seen = [];
  try {
    const { host } = setup([card("c", "Task", 20, 40)], {
      pages: [{ title: "Src", uid: "SRC", children: [{ uid: "T", string: "Target", children: [{ uid: "T1", string: "Priority::", children: [{ uid: "T1a", string: "Low" }] }] }] }],
    });
    const fallback = api.laneKids("T");
    assert.deepEqual(fallback.map((k) => k.uid), ["T1"]);
    assert.deepEqual(fallback[0].children.map((k) => k.uid), ["T1a"], "the fallback reads value children too");
    host.attrKids = (ref) => { seen.push(ref); return [{ uid: "z", string: "Priority:: High" }]; };
    assert.deepEqual(api.laneKids("T").map((k) => k.uid), ["z"]);
    assert.deepEqual(api.laneKids({ title: "Src", uid: "SRC" }).map((k) => k.uid), ["z"]);
    assert.deepEqual(seen, [{ uid: "T" }, { title: "Src", uid: "SRC" }]);
  } finally { off(); }
});

test("R9 lanes: a build reads the bound lane's members with one attrKidsMany call", () => {
  const calls = [];
  const { session } = setup([card("r", "((T))", 20, 40), card("p", "[[Apollo]]", 220, 40), card("n", "Note", 420, 40)], {
    hostPatch: (host) => {
      host.passThroughNames = () => new Set(["roam/meta"]);
      host.attrKidsMany = (refs) => {
        calls.push(refs);
        return new Map(refs.map((r) => [r.title ? `t:${r.title}` : `u:${r.uid}`, r.uid === "T" ? [{ uid: "T1", string: "Priority:: Low" }] : [{ uid: "ap1", string: "Priority:: High" }]]));
      };
      host.attrKids = () => { throw new Error("attrKids must not run when the batch answered"); };
    },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map((r) => r.title || r.uid).sort(), ["Apollo", "T"]);
  assert.equal(session.board.items.get("r").laneMark.label, "Low");
  assert.equal(session.board.items.get("p").laneMark.label, "High");
});
