// Margin notes round, unit BFA: one board for the graph-link tests. Two notes, two PDF highlights (highlight cards), a
// block with two ^^spans^^, and a page card. Made-up text only.
import { createHost } from "../../src/host/roam.js";
import { acquireSession } from "../../src/session.js";
import { createFakeRoam } from "./fake-roam.js";

export const HL1 = "hl0000001";
export const HL2 = "hl0000002";
export const BLK = "blk000001";

const pdfHl = (uid, string, y) => ({
  uid,
  string,
  props: { "pdf-highlight": { type: "text", content: { text: string }, position: { boundingRect: { x1: 100, y1: y, x2: 300, y2: y + 20, width: 1000, height: 1000, pageNumber: 2 }, rects: [], pageNumber: 2 } } },
});

// kids: the first note's children. opts.hostWrap(host) may replace host methods before the session opens.
export function openBoard(kids = [], { hostWrap, kids2 = [] } = {}) {
  const fake = createFakeRoam({ echoDelay: 0 });
  fake.trackUndo = true;
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  if (hostWrap) hostWrap(host);
  fake.seedPage({ title: "Essay on tea", uid: "teapage01", children: [
    { uid: "note00001", string: "A note on bridges", children: kids },
    { uid: "note00002", string: "A second note on bridges", children: kids2 },
    { uid: BLK, string: "Green tea wants ^^water below boiling^^ and a ^^short steep^^." },
  ] });
  fake.seedPage({ title: "tea.pdf", uid: "pdfpage01", children: [
    pdfHl(HL1, "steeping time #h/yellow", 10),
    pdfHl(HL2, "leaf grade #h/yellow", 60),
  ] });
  fake.seedPage({ title: "Tea", uid: "teapage02", children: [] });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2 } }, children: [
    { uid: "notecard1", string: "((note00001))", props: { plexus: { x: 0, y: 0, w: 200, h: 100 } } },
    { uid: "notecard2", string: "((note00002))", props: { plexus: { x: 0, y: 600, w: 200, h: 100 } } },
    { uid: "hlcard001", string: `((${HL1}))`, props: { plexus: { x: 0, y: 300, w: 200, h: 100 } } },
    { uid: "hlcard002", string: `((${HL2}))`, props: { plexus: { x: 400, y: 300, w: 200, h: 100 } } },
    { uid: "blkcard01", string: `((${BLK}))`, props: { plexus: { x: 400, y: 0, w: 300, h: 100 } } },
    { uid: "pagecard1", string: "[[Tea]]", props: { plexus: { x: 800, y: 0, w: 200, h: 100 } } },
  ] });
  fake.setQ(() => []);
  const session = acquireSession("b1", { host, raf: (fn) => fn(), linkDelay: 0 });
  const toasts = [];
  session.on?.("toast", (e) => toasts.push(String(e?.message ?? "")));
  return { fake, host, session, toasts };
}

export function treeOf(fake, uid) {
  const b = fake.block(uid);
  return { uid, string: b.string, children: fake.children(uid).map((k) => treeOf(fake, k)) };
}
export const kidStrings = (fake, uid) => fake.children(uid).map((k) => fake.block(k).string);
