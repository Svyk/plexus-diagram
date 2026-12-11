// R9 Unit C: host.linkRows gives each row a sixth element, the attribute name when the row's card is the assertion's
// entity or the attribute block itself, else null. One extra pull_many only for sources that need a grandparent.
import test from "node:test";
import assert from "node:assert/strict";
import { createHost } from "../src/host/roam.js";
import { reduceLinks } from "../src/model/links.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

function routeRefs(fake, host, sources) {
  const strings = new Map(sources.map((u) => [u, fake.pull(u)?.[":block/string"] ?? ""]));
  return fake.onQuery(/:find \?b \?src :in \$ \[\?b \.\.\.\] :where \[\?src :block\/refs \?b\]/, (_q, targets) => {
    const out = [];
    for (const [u, s] of strings) {
      const src = host.resolveEid({ uid: u });
      const seen = new Set();
      for (const m of s.matchAll(/\[\[([^[\]]+)\]\]|\(\(([\w-]+)\)\)/g)) {
        const b = host.resolveEid(m[1] ? { title: m[1] } : { uid: m[2] });
        if (b == null || seen.has(b) || !targets.includes(b)) continue;
        seen.add(b);
        out.push([b, src]);
      }
    }
    return out;
  });
}

const card = (uid, string, x) => ({ uid, string, props: { plexus: { x, y: 0, w: 200, h: 100 } } });

function seedAttrs(fake) {
  fake.seedPage({ title: "A", uid: "pageA", children: [
    { uid: "sA1", string: "Status:: see [[B]]" },
    { uid: "sA2", string: "Owner::", children: [{ uid: "sA3", string: "see [[B]]" }] },
    { uid: "sA4", string: "Owner:: [[Jane]]", children: [{ uid: "sA5", string: "Role:: [[B]]" }] },
    { uid: "sA6", string: "roam/meta:: [[B]]" },
    { uid: "sA7", string: "roam/meta::", children: [{ uid: "sA8", string: "Status:: [[B]]" }] },
    { uid: "sA9", string: "outer", children: [{ uid: "sA10", string: "Kind:: [[B]]" }] },
    { uid: "sA11", string: "[[Status]]:: [[B]]" },
    { uid: "sA12", string: "Tags::", children: [{ uid: "sA13", string: "[[B]]" }] },
  ] });
  for (const t of ["B", "C", "Jane", "Status"]) fake.seedPage({ title: t, uid: `page${t}` });
  fake.seedPage({ title: "December 1st, 2026", uid: "12-01-2026", children: [
    { uid: "d1", string: "[[A]]", children: [{ uid: "d2", string: "Owner:: [[C]]" }] },
  ] });
  fake.seedBoard({
    uid: "brd1",
    props: { plexus: { v: 2 } },
    children: [card("c1", "[[A]]", 0), card("c2", "[[B]]", 300), card("c3", "[[C]]", 600), card("c4", "((sA9))", 900), card("c5", "[[Status]]", 1200)],
  });
  return ["sA1", "sA3", "sA5", "sA6", "sA8", "sA10", "sA11", "sA13", "d2"];
}

function setup(seedFn) {
  const fake = createFakeRoam({ pullMany: true });
  const sources = seedFn(fake);
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  routeRefs(fake, host, sources);
  return { fake, host };
}

const labelOf = (rows, a, b, su) => {
  const r = rows.find((x) => x[0] === a && x[1] === b && x[2] === su);
  return r ? r[5] : undefined;
};

test("linkRows labels only what Roam's model asserts, from the entity's card or the attribute block's card", () => {
  const { fake, host } = setup(seedAttrs);
  const e = (ref) => host.resolveEid(ref);
  const [A, B, C, O, S] = [e({ title: "A" }), e({ title: "B" }), e({ title: "C" }), e({ uid: "sA9" }), e({ title: "Status" })];
  const board = e({ uid: "brd1" });
  const eids = [A, B, C, O, S];
  fake.pullLog = [];
  const rows = host.linkRows(board, new Set(eids), eids);
  for (const r of rows) assert.equal(r.length, 6, "six elements");
  assert.equal(labelOf(rows, A, B, "sA1"), null, "text tail with a ref");
  assert.equal(labelOf(rows, A, B, "sA3"), null, "plain child under Owner::");
  assert.equal(labelOf(rows, A, B, "sA5"), null, "relationship attribute");
  assert.equal(labelOf(rows, A, B, "sA6"), null, "roam/meta tail");
  assert.equal(labelOf(rows, A, B, "sA8"), "Status", "under roam/meta:: the page is the entity");
  assert.equal(labelOf(rows, A, B, "sA10"), null, "two levels down: a mention from the page card");
  assert.equal(labelOf(rows, O, B, "sA10"), "Kind", "the parent block's card gets the label");
  assert.equal(labelOf(rows, A, S, "sA11"), null, "the name page as target");
  assert.equal(labelOf(rows, A, B, "sA11"), "Status");
  assert.equal(labelOf(rows, A, B, "sA13"), "Tags");
  assert.equal(labelOf(rows, A, C, "d2"), "Owner", "[[A]] on a daily note proxies A");
  assert.equal(fake.pullLog.filter((p) => p.many).length, 2, "one source pull plus one grandparent pull");

  const eidToItems = new Map([[A, ["c1"]], [B, ["c2"]], [C, ["c3"]], [O, ["c4"]], [S, ["c5"]]]);
  const links = reduceLinks(rows, { eidToItems });
  const lab = (from, to) => links.find((l) => l.from === from && l.to === to)?.labels;
  assert.deepEqual(lab("c1", "c3"), ["Owner"]);
  assert.deepEqual(lab("c1", "c5"), ["mentions"]);
  assert.deepEqual(lab("c4", "c2"), ["Kind"]);
  assert.deepEqual(lab("c1", "c2"), ["Status", "Tags", "mentions"]);
});

test("plain-mention sources cost one pull_many, no grandparent read", () => {
  const { fake, host } = setup((f) => {
    f.seedPage({ title: "A", uid: "pageA", children: [
      { uid: "m1", string: "see [[B]]" },
      { uid: "m2", string: "x", children: [{ uid: "m3", string: "also [[B]]" }] },
      { uid: "m4", string: "Note:: about [[B]]" },
    ] });
    f.seedPage({ title: "B", uid: "pageB" });
    f.seedBoard({ uid: "brd1", props: { plexus: { v: 2 } }, children: [card("c1", "[[A]]", 0), card("c2", "[[B]]", 300)] });
    return ["m1", "m3", "m4"];
  });
  const e = (ref) => host.resolveEid(ref);
  const [A, B] = [e({ title: "A" }), e({ title: "B" })];
  fake.pullLog = [];
  const rows = host.linkRows(e({ uid: "brd1" }), new Set([A, B]), [A, B]);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r[5] === null));
  assert.equal(fake.pullLog.filter((p) => p.many).length, 1);
});
