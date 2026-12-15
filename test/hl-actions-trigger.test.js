// Poster P7 item 2: what starts a highlight action. A highlight of a ruled colour made on screen (the reader), written
// by the photo lift (P4 Apply), or "Run highlight actions" on cards. Never at board open, never for a highlight that
// has its result card, never twice at once. Each run is one undo step; a failed run leaves no card and one quiet toast.
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { readFileSync } from "node:fs";

import { createHost } from "../src/host/roam.js";
import { acquireSession, resetSessions } from "../src/session.js";
import { createFreshHighlights, hlRuledRows, hlColorOf, liftedHighlightRows } from "../src/model/hl-rules.js";
import { createHlRunner } from "../src/view/hl-actions.js";
import { createFakeRoam } from "./fixtures/fake-roam.js";
import { tick } from "./fixtures/own-clock.js";

afterEach(() => resetSessions());

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the first look at a PDF only notes what is there; a highlight made after it is fresh once, for 20 s", () => {
  let t = 0;
  const fresh = createFreshHighlights({ now: () => t });
  assert.deepEqual(fresh.see("pdf1", [{ uid: "h1", color: "green" }]), [], "opening the reader starts nothing");
  t = 1000;
  assert.deepEqual(fresh.see("pdf1", [{ uid: "h1", color: "green" }, { uid: "h2", color: "green" }]).map((r) => r.uid), ["h2"]);
  t = 2000;
  assert.deepEqual(fresh.see("pdf1", [{ uid: "h1", color: "green" }, { uid: "h2", color: "green" }]), [], "reported once");
  t = 3000;
  assert.deepEqual(fresh.see("pdf1", [{ uid: "h2", color: "purple" }]).map((r) => r.color), ["purple"], "a recolour within the window counts");
  t = 30000;
  assert.deepEqual(fresh.see("pdf1", [{ uid: "h2", color: "red" }]), [], "after 20 s a recolour is not a new highlight");
  fresh.baseline("pdf1", [{ uid: "h3", color: "green" }]);
  t = 31000;
  assert.deepEqual(fresh.see("pdf1", [{ uid: "h3", color: "green" }]), [], "baseline takes what is shown as seen");
});

test("the lift's create ops name the highlights that landed, their PDF and a lifted note; pen notes are not highlights", () => {
  const hl = (uid, color) => ({ type: "create", parentUid: "page1", uid, string: `text #h/${color}`, props: { ":pdf-highlight": { position: {} } } });
  const ops = [
    hl("h1", "green"),
    { type: "create", parentUid: "h1", uid: "n1", string: "Is this the right dose?" },
    hl("h2", "purple"),
    { type: "create", parentUid: "h2", uid: "ink", string: "", props: { "plexus-ink": {} } },
    hl("h3", "red"),
  ];
  const rows = liftedHighlightRows(ops, ["h1", "n1", "h2", "ink"], () => "pdf9");
  assert.deepEqual(rows, [{ uid: "h1", color: "green", pdfUid: "pdf9", note: "Is this the right dose?" }]);
  assert.equal(hlColorOf("x #h/Blue"), "blue");
  assert.equal(hlColorOf("plain"), "yellow");
  assert.deepEqual(hlRuledRows([{ color: "green", action: "ask" }], [{ uid: "a", color: "green" }, { uid: "b", color: "red" }]).map((r) => r.uid), ["a"]);
  assert.deepEqual(hlRuledRows([], [{ uid: "a", color: "green" }]), [], "no rules: nothing");
});

test("the reader reports fresh highlights only when its rules are on and the user pressed in it; the lift fires after Apply", () => {
  const pane = src("src/view/read-pane.js");
  assert.match(pane, /onNewHighlights = null,/);
  assert.match(pane, /hlArmed = null,/);
  assert.match(pane, /try \{ noticeFresh\(\); \} catch/);
  assert.match(pane, /listen\(pane, "pointerdown", stampUser, true\)/);
  assert.match(pane, /armHighlights/);
  const lift = src("src/view/lift-dialog.js");
  assert.match(lift, /liftedHighlightRows\(spec\.external, res\.landed/);
  assert.match(lift, /ctx\.onLifted\?\.\(rows\)/);
  const view = src("src/view/board-view.js");
  assert.match(view, /onLifted: \(rows\) => \{ hlTrigger\(rows\); \}/);
  assert.match(view, /hlArmed: \(\) => hlRulesNow\(\)\.length > 0/);
  assert.match(view, /case "hl-run":/);
});

const HL_PROPS = (text, page = 1) => ({
  ":pdf-highlight": {
    position: { boundingRect: { x1: 10, y1: 10, x2: 90, y2: 20, width: 100, height: 100, pageNumber: page }, rects: [] },
    content: { text },
  },
});

async function board() {
  const fake = createFakeRoam();
  const host = createHost({ api: fake.api, storage: fake.storage, graph: "g" });
  fake.seedBoard({ uid: "b1", props: { plexus: { v: 2, hlRules: [{ color: "purple", action: "ask" }, { color: "green", action: "find-cited" }] } }, children: [{ uid: "card1", string: "((hl1))", props: { plexus: { x: 0, y: 0, w: 200, h: 80 } } }] });
  const session = acquireSession("b1", { host, linkDelay: 0 });
  await session.ready;
  return { fake, host, session };
}

function runnerFor(session, { ask, toasts = [], hl = { hl1: "Spores survive drying [2]." } } = {}) {
  const sent = [];
  const reads = [];
  const runner = createHlRunner({
    session,
    host: {
      blockProps: (uid) => { reads.push(uid); return hl[uid] ? { props: HL_PROPS(hl[uid]), string: `x #h/purple`, pageTitle: "Paper" } : null; },
      pullTree: () => [],
    },
    toast: (m) => toasts.push(m),
    rules: () => session.hlRules(),
    pageText: async () => null,
    pageCount: async () => 0,
    pdfOf: () => "pdf1",
    anchorOf: () => "card1",
    place: (_a, _s, i) => ({ x: 300, y: 200 * i }),
    libraryRows: () => [],
    titleOf: () => "Paper",
    ai: { ready: () => true, model: () => "m", ask: ask || (async (req) => { sent.push(req); return { ok: true, text: "An answer.\n\n- point" }; }) },
  });
  return { runner, sent, reads, toasts };
}

const cardsOf = (host) => {
  const out = [];
  const walk = (nodes) => { for (const n of nodes || []) { if (host.pullProps(n.uid)?.plexus?.hlAct) out.push(n.uid); walk(n.children); } };
  walk(host.pullTree("b1", 4, 400));
  return out;
};
const settle = async (session, uid) => { for (let i = 0; i < 200 && !session.hlResultFor(uid); i += 1) await tick(2); };

test("a run writes its card and arrow as ONE undo step; the same highlight never runs again; unruled colours are not read", async () => {
  const { host, session } = await board();
  const { runner, sent, reads, toasts } = runnerFor(session);
  const before = host.stats.writes;
  const [res, dup] = await Promise.all([
    runner.run([{ uid: "hl1", color: "purple" }]).then((r) => r[0]),
    runner.run([{ uid: "hl1", color: "purple" }]).then((r) => r[0]),
  ]);
  assert.equal(res.status, "done");
  assert.equal(dup.status, "running", "never twice at once");
  assert.equal(sent.length, 1);
  assert.ok(host.stats.writes - before >= 3, "card, its rows and the arrow");
  assert.equal(host.stats.lastAction.writes, host.stats.writes - before, "one write group");
  await settle(session, "hl1");
  assert.ok(session.hlResultFor("hl1"));
  const again = await runner.run([{ uid: "hl1", color: "purple" }]);
  assert.equal(again[0].status, "has-result");
  assert.equal(sent.length, 1, "a highlight with its result card sends nothing");
  reads.length = 0;
  const none = await runner.run([{ uid: "hl9", color: "blue" }]);
  assert.deepEqual(none, []);
  assert.deepEqual(reads, [], "a colour with no rule is not even read");
  assert.deepEqual(toasts, []);
  const manual = await runner.run([{ uid: "hl1", color: "purple" }], { manual: true });
  assert.equal(manual[0].status, "has-result");
  assert.deepEqual(toasts, ["That highlight has its result card already"]);
});

test("a failed write leaves no card and one quiet toast", async () => {
  const { host, session } = await board();
  const { runner, toasts } = runnerFor(session);
  const real = host.createBlock.bind(host);
  let n = 0;
  host.createBlock = async (args) => { n += 1; if (n === 3) throw new Error("boom"); return real(args); };
  const [res] = await runner.run([{ uid: "hl1", color: "purple" }]);
  host.createBlock = real;
  assert.equal(res.status, "failed");
  for (let i = 0; i < 20; i += 1) await tick(2);
  assert.deepEqual(cardsOf(host), []);
  assert.equal(session.hlResultFor("hl1"), "");
  assert.deepEqual(toasts, ["Ask with context could not add its card"]);
});

test("a failed AI call writes nothing and says so once", async () => {
  const { host, session } = await board();
  const { runner, toasts } = runnerFor(session, { ask: async () => ({ ok: false, error: "rate limited" }) });
  const before = host.stats.writes;
  const [res] = await runner.run([{ uid: "hl1", color: "purple" }]);
  assert.equal(res.status, "failed");
  assert.equal(host.stats.writes, before);
  assert.deepEqual(toasts, ["Ask with context did not finish: rate limited"]);
});

test("Run highlight actions on a card whose colour has no rule says so", async () => {
  const { session } = await board();
  const { runner, toasts } = runnerFor(session);
  await runner.run([{ uid: "hl1", color: "yellow" }], { manual: true });
  assert.deepEqual(toasts, ["No highlight action for that colour on this board"]);
});

test("opening a board starts no highlight action", () => {
  const view = src("src/view/board-view.js");
  const calls = [...view.matchAll(/hlTrigger\(/g)].length;
  // The definition, the reader callback, the lift callback and Run highlight actions: nothing in mount or open code.
  assert.ok(calls <= 4, `hlTrigger is called from ${calls} places`);
  assert.doesNotMatch(view, /ensureHlRunner\(\);\s*\n\s*\/\/ open/);
});
