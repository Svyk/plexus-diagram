// Margin notes round, unit BFA item 0: a fit test against the copied shared core. For one table of note trees and
// requests (link, unlink, relabel), the Diagram's own path (session.addEdge, session.removeGraphLink, session.updateEdge
// over a fake Roam) and the core's plans (planLink, planUnlink, planRelabel, applied with applyOps) must leave the same
// note tree: same strings, same shape, the same old blocks kept. New uids are compared as "new".
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createHost } from "../src/host/roam.js";
import { setAttrOptions } from "../src/model/attr-model.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { applyOps, planLink, planRelabel, planUnlink, readLinks } from "../src/vendor/margin/core/index.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";

afterEach(() => {
  resetSessions();
  setAttrOptions({ commaRefs: false, remoteProxies: false });
});

const HL1 = "hl0000001";
const HL2 = "hl0000002";
const BLK = "blk000001";
const CARD = { [HL1]: "hlcard001", [HL2]: "hlcard002", [BLK]: "blkcard01" };

function seed(children) {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedPage({ title: "Essay on tea", uid: "teapage01", children: [
    { uid: "note00001", string: "A note on bridges", children },
    { uid: BLK, string: "Green tea wants ^^water below boiling^^ and a ^^short steep^^." },
  ] });
  fake.seedPage({ title: "tea.pdf", uid: "pdfpage01", children: [
    { uid: HL1, string: "steeping time #h/yellow" },
    { uid: HL2, string: "leaf grade #h/yellow" },
    { uid: "hl0000003", string: "water hardness #h/yellow" },
  ] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "hlcard001", string: `((${HL1}))`, props: { plexus: { x: 0, y: 300, w: 200, h: 100 } } },
    { uid: "hlcard002", string: `((${HL2}))`, props: { plexus: { x: 400, y: 300, w: 200, h: 100 } } },
    { uid: "blkcard01", string: `((${BLK}))`, props: { plexus: { x: 400, y: 0, w: 300, h: 100 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  return { fake, session };
}

function treeOf(fake, uid) {
  const b = fake.block(uid);
  return { uid, string: b.string, children: fake.children(uid).map((k, i) => ({ ...treeOf(fake, k), order: i })) };
}
// The tree without order fields, new uids as "new".
function shape(node, old) {
  return { uid: old.has(node.uid) ? node.uid : "new", string: node.string, children: (node.children || []).map((c) => shape(c, old)) };
}
function uidsOf(node, out = new Set()) {
  out.add(node.uid);
  for (const c of node.children || []) uidsOf(c, out);
  return out;
}

let n = 0;
const newUid = () => `core${String((n += 1)).padStart(5, "0")}`;
const edgeEnd = (target, quote) => ({ to: CARD[target], ...(quote ? { toBlock: target, toQuote: quote } : {}) });
const findLink = (tree, label, target, quote) => readLinks(tree).find((l) => l.label === label && l.target === target && (l.quote ?? "") === (quote || ""));

// Run one request on both sides; return { diagram, core } trees as shapes.
async function both(c) {
  if (c.opts) setAttrOptions(c.opts);
  const { fake, session } = seed(c.kids);
  const start = treeOf(fake, "note00001");
  const old = uidsOf(start);
  let core = start;
  const r = c.req;
  if (r.link) {
    const { target, label = "", quote = "" } = r.link;
    await session.addEdge({ from: "notecard1", label, graphLink: true, ...edgeEnd(target, quote) });
    const plan = planLink(core, { target, label: label || "about", quote: quote || null, newUid });
    if (plan.ok) core = applyOps(core, plan.ops);
  } else if (r.unlink) {
    const { target, label = "about", quote = "" } = r.unlink;
    await session.removeGraphLink({ from: "notecard1", kind: "attr", labels: [label], ...edgeEnd(target, quote) });
    const link = findLink(core, label, target, quote);
    const plan = link ? planUnlink(core, link) : { ok: false };
    if (plan.ok) core = applyOps(core, plan.ops);
  } else if (r.relabel) {
    const { target, from = "about", to, quote = "" } = r.relabel;
    const id = await session.addEdge({ from: "notecard1", label: from, graphLink: true, ...edgeEnd(target, quote) });
    const add = planLink(core, { target, label: from, quote: quote || null, newUid });
    if (add.ok) core = applyOps(core, add.ops);
    await session.updateEdge(id, { label: to });
    const link = findLink(core, from, target, quote);
    const plan = link ? planRelabel(core, link, to, { newUid }) : { ok: false };
    if (plan.ok) core = applyOps(core, plan.ops);
  }
  return { diagram: shape(treeOf(fake, "note00001"), old), core: shape(core, old) };
}

const at = (uid, string, children) => ({ uid, string, ...(children ? { children } : {}) });

// Cases that differed on the code before BFA (feat/marginalia-int 992d5940) are marked `before: "differs"`.
export const FIT_CASES = [
  { name: "link: no attribute yet", kids: [], req: { link: { target: HL1 } } },
  { name: "link: same label with a refs-only tail", kids: [at("at0000001", `about:: ((${HL2}))`)], req: { link: { target: HL1 } } },
  { name: "link: same label bare with ref children", kids: [at("at0000001", "about::", [at("v00000001", `((${HL2}))`)])], req: { link: { target: HL1 } } },
  { name: "link: same label with a text tail", kids: [at("at0000001", "about:: tea leaves")], req: { link: { target: HL1 } } },
  { name: "link: a comma tail", kids: [at("at0000001", `about:: ((${HL2})), ((hl0000003))`)], req: { link: { target: HL1 } } },
  { name: "link: a comma tail, commaRefs on", opts: { commaRefs: true }, kids: [at("at0000001", `about:: ((${HL2})), ((hl0000003))`)], req: { link: { target: HL1 } }, before: "differs" },
  { name: "link: a span link block with only its quote:: child, whole-block link", kids: [at("at0000001", `about:: ((${BLK}))`, [at("q00000001", "quote:: short steep")])], req: { link: { target: BLK } } },
  { name: "link: an attribute under a roam/meta:: child", kids: [at("meta00001", "roam/meta::", [at("at0000001", `about:: ((${HL2}))`)])], req: { link: { target: HL1 } } },
  { name: "link: a second label on the same target", kids: [at("at0000001", `about:: ((${HL1}))`)], req: { link: { target: HL1, label: "supports" } } },
  { name: "unlink: refs-only tail of two", kids: [at("at0000001", `about:: ((${HL1})) ((${HL2}))`)], req: { unlink: { target: HL1 } } },
  { name: "unlink: bare with ref children", kids: [at("at0000001", "about::", [at("v00000001", `((${HL1}))`), at("v00000002", `((${HL2}))`)])], req: { unlink: { target: HL1 } } },
  { name: "unlink: a span link block with only its quote:: child", kids: [at("at0000001", `about:: ((${BLK}))`, [at("q00000001", "quote:: short steep")])], req: { unlink: { target: BLK, quote: "short steep" } } },
  { name: "unlink: a span link block with a quote:: child and one more child", kids: [at("at0000001", `about:: ((${BLK}))`, [at("q00000001", "quote:: short steep"), at("rmk000001", "a remark on the steep")])], req: { unlink: { target: BLK, quote: "short steep" } }, before: "differs" },
  { name: "unlink: a tail with one reference and a refs-only child", kids: [at("at0000001", `about:: ((${HL1}))`, [at("c00000001", `((${HL2}))`)])], req: { unlink: { target: HL1 } }, before: "differs" },
  { name: "unlink: an attribute under a roam/meta:: child", kids: [at("meta00001", "roam/meta::", [at("at0000001", `about:: ((${HL1}))`)])], req: { unlink: { target: HL1 } } },
  { name: "unlink: the last reference of a block that has other children", kids: [at("at0000001", `about:: ((${HL1}))`, [at("rmk000001", "a remark on water")])], req: { unlink: { target: HL1 } } },
  { name: "unlink: the last reference child of a bare block with a text child", kids: [at("at0000001", "about::", [at("v00000001", `((${HL1}))`), at("rmk000001", "a remark on water")])], req: { unlink: { target: HL1 } } },
  { name: "relabel: no attribute yet", kids: [], req: { relabel: { target: HL1, to: "supports" } } },
  { name: "relabel: refs-only tail of two", kids: [at("at0000001", `about:: ((${HL1})) ((${HL2}))`)], req: { relabel: { target: HL1, to: "supports" } } },
  { name: "relabel: a span link block with only its quote:: child", kids: [at("at0000001", `about:: ((${BLK}))`, [at("q00000001", "quote:: short steep")])], req: { relabel: { target: BLK, quote: "short steep", to: "questions" } } },
  { name: "relabel: a span link block with a quote:: child and one more child", kids: [at("at0000001", `about:: ((${BLK}))`, [at("q00000001", "quote:: short steep"), at("rmk000001", "a remark on the steep")])], req: { relabel: { target: BLK, quote: "short steep", to: "questions" } }, before: "differs" },
  { name: "relabel: a tail with one reference and a refs-only child", kids: [at("at0000001", `about:: ((${HL1}))`, [at("c00000001", `((${HL2}))`)])], req: { relabel: { target: HL1, to: "supports" } }, before: "differs" },
  { name: "relabel: a second label on the same target already there", kids: [at("at0000001", `about:: ((${HL1}))`), at("at0000002", `supports:: ((${HL1}))`)], req: { relabel: { target: HL1, to: "supports" } } },
  { name: "relabel: the last reference of a block that has other children", kids: [at("at0000001", `about:: ((${HL1}))`, [at("rmk000001", "a remark on water")])], req: { relabel: { target: HL1, to: "supports" } } },
];

for (const c of FIT_CASES) {
  test(`fit: ${c.name}`, async () => {
    const { diagram, core } = await both(c);
    assert.deepEqual(diagram, core, `${c.name}\ndiagram: ${JSON.stringify(diagram)}\ncore:    ${JSON.stringify(core)}`);
  });
}
