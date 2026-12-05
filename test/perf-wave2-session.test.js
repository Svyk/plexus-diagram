// WS7: the optimistic model is copy-on-write (a write copies the path from the board root to the block it changes, so
// the tree the board was built from is never written and untouched subtrees keep their identity), and the structural
// patch covers sections (made empty or with new blocks, deleted, retitled, recoloured, folded) and auto-placed
// siblings. Every patched board equals the full build.
import assert from "node:assert/strict";
import test from "node:test";
import { bigBoardTree } from "../src/model/stress-board.js";
import { createHost } from "../src/host/roam.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { noteSpeedFlags } from "../src/settings.js";
import { acquireSession, extendSession, resetSessions } from "../src/session.js";

const UID = ":block/uid";
const KIDS = ":block/children";
const toSeed = (n) => ({ uid: n[UID], string: n[":block/string"], props: n[":block/props"] ? { plexus: n[":block/props"].plexus } : undefined, heading: n[":block/heading"], open: n[":block/open"], children: (n[KIDS] || []).map(toSeed) });
const SMALL = { cards: 120, sections: 6, edges: 160, nested: 2, nestedCards: 6, nestedKids: 2, kids: 2 };

function open(flags) {
  noteSpeedFlags(flags);
  const fake = createFakeRoam({ echoDelay: 0 });
  const seed = toSeed(bigBoardTree(SMALL));
  // A root card with no stored place: buildBoard auto-places it right of the placed root items.
  seed.children.unshift({ uid: "loose1", string: "Loose card", props: { plexus: { type: "card" } }, children: [] });
  fake.seedBoard({ uid: seed.uid, string: seed.string, props: seed.props, children: seed.children });
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  let api = null;
  const off = extendSession((_session, a) => { api = a; });
  const session = acquireSession(seed.uid, { host, linkDelay: 0 });
  off();
  return { fake, host, session, api, uid: seed.uid };
}

function close(run) {
  run.session.release?.();
  resetSessions();
  noteSpeedFlags(null);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function shape(board) {
  const body = (nodes) => (nodes || []).map((n) => [n[UID], n[":block/string"] ?? "", n[":block/open"] !== false, body(n[KIDS])]);
  const items = [...board.items.entries()].map(([id, item]) => {
    const { content, ...rest } = item;
    return [id, rest, body(content)];
  });
  const edges = [...board.edges.entries()].map(([id, edge]) => {
    const { homeFrom, homeTo, ...rest } = edge;
    return [id, rest];
  });
  const { items: _i, edges: _e, outsides: _o, ...top } = board;
  return { top, items, edges };
}

function nodesOf(root) {
  const out = new Map();
  const walk = (n) => {
    out.set(n[UID], n);
    for (const k of n[KIDS] ?? []) walk(k);
  };
  if (root) walk(root);
  return out;
}

// The session's index must be the index of the tree it holds: same block objects, same parent objects.
function checkIndex(api, label) {
  const fresh = new Map();
  const walk = (n, p) => {
    fresh.set(n[UID], { node: n, parent: p });
    for (const k of n[KIDS] ?? []) walk(k, n);
  };
  walk(api.rawNode(api.uid), null);
  const ix = api.ix();
  assert.equal(ix.size, fresh.size, `${label}: index size`);
  for (const [id, hit] of fresh) {
    const got = ix.get(id);
    assert.ok(got && got.node === hit.node, `${label}: index node of ${id}`);
    assert.ok(got.parent === hit.parent, `${label}: index parent of ${id}`);
  }
}

async function look(session) {
  let last = "";
  for (let quiet = 0, guard = 0; quiet < 3 && guard < 200; guard += 1) {
    await settle();
    const now = JSON.stringify(shape(session.board));
    quiet = now === last ? quiet + 1 : 0;
    last = now;
  }
  return shape(session.board);
}

// One operation: the board right after the optimistic commit (before any echo) and once settled, and how many
// structural patches the commit itself took.
async function run(flags) {
  const r = open(flags);
  const { session, api } = r;
  const shots = [];
  const hits = new Map();
  const step = async (label, fn) => {
    api.ix();
    const before = session.structuralPatchHits();
    const root0 = api.rawNode(api.uid);
    const json0 = JSON.stringify(root0);
    const out = fn();
    hits.set(label, session.structuralPatchHits() - before);
    assert.equal(JSON.stringify(root0), json0, `${label}: the tree the board was built from was written`);
    checkIndex(api, label);
    shots.push([`${label} (optimistic)`, shape(session.board)]);
    const value = await out;
    shots.push([label, await look(session)]);
    return value;
  };
  try {
    shots.push(["open", await look(session)]);
    const far = await step("create empty section", () => session.createSection({ rect: { x: 30000, y: 30000, w: 900, h: 700 }, title: "Far" }));
    const looseX = session.board.items.get("loose1").x;
    await step("create card in section", () => session.createCard({ x: 30100, y: 30100, string: "inside" }));
    await step("retitle section", () => session.setString(far, "Far renamed"));
    await step("recolour section", () => session.setColor([far], "teal"));
    await step("fold section", () => session.setCollapsed(far, true));
    await step("unfold section", () => session.setCollapsed(far, false));
    const pasted = await step("section with new blocks", () => api.txn((t) => {
      const s = t.create({ parent: api.uid, string: "Pasted", plexus: { type: "section", x: 40000, y: 30000, w: 900, h: 700 } });
      t.create({ parent: s, string: "pasted one", plexus: { x: 20, y: 40 } });
      const inner = t.create({ parent: s, string: "Inner", plexus: { type: "section", x: 300, y: 40, w: 400, h: 300 } });
      t.create({ parent: inner, string: "pasted deep", plexus: { x: 10, y: 30 } });
      return s;
    }));
    await step("delete section with contents", () => session.deleteItems([pasted], { withContents: true }));
    await step("delete section, members stay", () => session.deleteItems([far]));
    const lane = await step("bound lane", () => api.txn((t) => t.create({
      parent: api.uid, string: "Lane", plexus: { type: "section", look: "lane", axis: "horizontal", attr: "Status", bands: ["todo", "done"], x: 50000, y: 30000, w: 900, h: 400 },
    })));
    await step("retitle bound lane", () => session.setString(lane, "Lane 2"));
    await step("delete bound lane", () => session.deleteItems([lane], { withContents: true }));
    const roots = session.board.roots.filter((id) => session.board.items.get(id).type === "card" && id !== "loose1").slice(0, 2);
    await step("wrap in section", () => session.wrapInSection(roots));
    return { shots, hits, looseX, far, pasted, lane, stats: { items: session.board.items.size } };
  } finally {
    close(r);
  }
}

test("WS7: section edits patch the board, reparenting and bound lanes build it, and every board equals the full build", { timeout: 120000 }, async () => {
  const on = await run(null);
  const off = await run({ fastStructuralPatch: false });
  for (const label of ["create empty section", "create card in section", "retitle section", "recolour section", "fold section",
    "unfold section", "section with new blocks", "delete section with contents"]) {
    assert.ok(on.hits.get(label) >= 1, `${label}: patched (${on.hits.get(label)})`);
  }
  for (const label of ["delete section, members stay", "bound lane", "retitle bound lane", "delete bound lane", "wrap in section"]) {
    assert.equal(on.hits.get(label), 0, `${label}: built in full`);
  }
  for (const v of off.hits.values()) assert.equal(v, 0, "the flag off never patches structure");
  assert.ok(on.looseX > 30000, `the loose root card moved right of the new section (${on.looseX})`);
  assert.equal(on.shots.length, off.shots.length);
  for (let i = 0; i < on.shots.length; i += 1) {
    const [label, a] = on.shots[i];
    const [labelOff, b] = off.shots[i];
    assert.equal(label, labelOff);
    assert.deepStrictEqual(a.top, b.top, `${label}: board fields`);
    assert.deepStrictEqual(a.items.map((r) => r[0]), b.items.map((r) => r[0]), `${label}: item order`);
    assert.deepStrictEqual(a.items, b.items, `${label}: items`);
    assert.deepStrictEqual(a.edges, b.edges, `${label}: connections`);
  }
});

test("WS7: writes copy only the path to the block they change; the built tree is never written", { timeout: 60000 }, async () => {
  const r = open(null);
  const { session, api } = r;
  try {
    await look(session);
    const sections = [...session.board.items.values()].filter((it) => it.type === "section" && it.parentUid === api.uid).map((it) => it.uid);
    assert.ok(sections.length >= 3);
    const [sa, sb, sc] = sections;
    const card = session.board.items.get(sa).members[0];
    const cases = [
      ["create card", () => session.createCard({ x: 20000, y: 20000, string: "cow" }), [sb, sc]],
      ["move card", () => session.commitMove([card], 15, 10), [sb, sc]],
      ["edit string", () => session.setString(card, "cow edited"), [sb, sc]],
      ["create section", () => session.createSection({ rect: { x: 60000, y: 60000, w: 600, h: 400 }, title: "Cow" }), [sa, sb, sc]],
      ["fold card", () => session.setBlockOpen(card, api.rawNode(card)[":block/open"] === false), [sb, sc]],
      ["delete card", () => session.deleteItems([card]), [sb, sc]],
    ];
    for (const [label, fn, kept] of cases) {
      api.ix();
      const root0 = api.rawNode(api.uid);
      const json0 = JSON.stringify(root0);
      const nodes0 = nodesOf(root0);
      const out = fn();
      const root1 = api.rawNode(api.uid);
      assert.notEqual(root1, root0, `${label}: the root was copied`);
      assert.equal(JSON.stringify(root0), json0, `${label}: the old tree is unchanged`);
      checkIndex(api, label);
      for (const id of kept) {
        assert.equal(api.rawNode(id), nodes0.get(id), `${label}: untouched section ${id} is the same object`);
        for (const m of nodesOf(nodes0.get(id)).keys()) assert.equal(api.ix().get(m)?.node, nodes0.get(m), `${label}: ${m} kept`);
      }
      let same = 0;
      for (const [id, n] of nodes0) if (api.ix().get(id)?.node === n) same += 1;
      // The copied path (root, section, card) and the root's renumbered containers; everything else is shared.
      assert.ok(nodes0.size - same <= 12, `${label}: ${nodes0.size - same} of ${nodes0.size} blocks copied`);
      await out;
      await look(session);
    }
  } finally {
    close(r);
  }
});

test("WS7: a transaction of many writes copies each path once", { timeout: 60000 }, async () => {
  const r = open(null);
  const { session, api } = r;
  try {
    await look(session);
    const sec = [...session.board.items.values()].find((it) => it.type === "section" && it.members.length >= 4);
    const ids = sec.members.slice(0, 4);
    api.ix();
    const root0 = api.rawNode(api.uid);
    const roots = new Set();
    const out = api.txn((t) => {
      for (const id of ids) {
        t.props(id, api.itemPlexus(id, { x: 1 }));
        roots.add(api.rawNode(api.uid));
      }
      t.string(ids[0], "many");
      roots.add(api.rawNode(api.uid));
    });
    assert.equal(roots.size, 1, "one root copy for the whole transaction");
    assert.notEqual([...roots][0], root0);
    checkIndex(api, "many");
    await out;
  } finally {
    close(r);
  }
});
