// HEP-9: Flashcard study deck, SM-2 scheduling, Roam Memo compatibility, study modal UI & keys, and single-undo-step writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildStudyDeck, planReviewWrites, readCardSchedule, scheduleReview } from "../src/model/flashcards.js";
import { openStudyModal } from "../src/view/study-modal.js";
import { buildMenu, flattenMenu } from "../src/view/menu-model.js";
import { createCommandSheet, registerBoardCommands } from "../src/view/command-sheet.js";
import { floatOwnsKeys } from "../src/view/float-surface.js";
import { createDomStub } from "./fixtures/dom-stub.js";

const NOW = new Date(2026, 11, 12, 10, 0, 0).getTime(); // Dec 12th, 2026

function makeStudyBoard({ withTrail = false } = {}) {
  const items = new Map([
    ["c1", {
      uid: "c1", type: "card", kind: "note", title: "What is SM-2?",
      string: "What is SM-2?",
      x: 0, y: 0, w: 240, h: 120, parentUid: "b1", members: [],
      content: [
        { ":block/uid": "c1a", ":block/string": "SuperMemo 2 spaced repetition algorithm", ":block/order": 0 },
        { ":block/uid": "c1d", ":block/string": "Next review:: [[December 20th, 2026]]", ":block/order": 1 },
        { ":block/uid": "c1i", ":block/string": "Interval:: 6", ":block/order": 2 },
        { ":block/uid": "c1e", ":block/string": "Ease:: 2.5", ":block/order": 3 },
      ],
    }],
    ["c2", {
      uid: "c2", type: "card", kind: "note", title: "Multiline prompt",
      string: "Multiline prompt\nLine two answer\nLine three answer",
      x: 300, y: 0, w: 240, h: 120, parentUid: "b1", members: [],
      content: [],
    }],
    ["c3", {
      uid: "c3", type: "card", kind: "block", title: "Memo block",
      string: "((blkMemo))", target: { kind: "block", uid: "blkMemo" },
      x: 0, y: 200, w: 240, h: 120, parentUid: "b1", members: [],
      content: [],
    }],
    ["c4", {
      uid: "c4", type: "card", kind: "page", title: "Hippocampus",
      string: "[[Hippocampus]]", target: { kind: "page", uid: "pgHippo", title: "Hippocampus" },
      x: 300, y: 200, w: 240, h: 120, parentUid: "b1", members: [],
      content: [],
    }],
    ["c-empty", {
      uid: "c-empty", type: "card", kind: "note", title: "Empty card",
      string: "No back content here",
      x: 600, y: 0, w: 200, h: 80, parentUid: "b1", members: [],
      content: [
        { ":block/uid": "ce1", ":block/string": "Next review:: [[December 12th, 2026]]", ":block/order": 0 },
      ],
    }],
  ]);
  return {
    uid: "b1",
    title: "Neuroscience",
    roots: ["c1", "c2", "c3", "c4", "c-empty"],
    order: ["c1", "c2", "c3", "c4", "c-empty"],
    items,
    edges: new Map(),
    trails: withTrail ? [{ uid: "tr1", name: "Exam path", stops: [{ ref: "c4" }, { ref: "c2" }] }] : [],
  };
}

const RESOLVE = (uid) => (uid === "blkMemo" ? "Define LTP #[[memo]]" : "");
const CHILDREN_OF = (uid) => {
  if (uid === "blkMemo") {
    return [
      { ":block/uid": "mAns", ":block/string": "Long-term potentiation strengthens synapses", ":block/order": 0 },
      { ":block/uid": "mInt", ":block/string": "interval:: 4", ":block/order": 1 },
      { ":block/uid": "mFac", ":block/string": "factor:: 250", ":block/order": 2 },
      { ":block/uid": "mDue", ":block/string": "next-review:: [[December 10th, 2026]]", ":block/order": 3 },
    ];
  }
  if (uid === "pgHippo") {
    return [
      { ":block/uid": "p1", ":block/string": "Consolidates short-term memory into long-term memory", ":block/order": 0 },
    ];
  }
  return [];
};

test("HEP-9 model: buildStudyDeck orders by reading order or first Trail, skips empty backs, and parses Plexus & Memo schedules", () => {
  // Without trail: reading order c1, c2, c3, c4; c-empty skipped because it has only SRS metadata and no answer.
  const deck = buildStudyDeck(makeStudyBoard({ withTrail: false }), { resolve: RESOLVE, childrenOf: CHILDREN_OF, now: NOW });
  assert.equal(deck.orderedBy, "reading");
  assert.deepEqual(deck.cards.map((c) => c.uid), ["c1", "c2", "c3", "c4"]);
  assert.equal(deck.skipped, 1);
  assert.deepEqual(deck.skippedUids, ["c-empty"]);
  assert.equal(deck.total, 4);
  assert.equal(deck.dueCount, 3, "c1 is future (Dec 20), c2/c4 new (due), c3 overdue (Dec 10)");

  // c1: non-due Plexus schedule, SRS children stripped from back.
  const c1 = deck.cards.find((c) => c.uid === "c1");
  assert.equal(c1.due, false);
  assert.equal(c1.memoMode, false);
  assert.equal(c1.intervalDays, 6);
  assert.equal(c1.ease, 2.5);
  assert.deepEqual(c1.back.map((n) => n.text), ["SuperMemo 2 spaced repetition algorithm"]);

  // c2: multiline note card.
  const c2 = deck.cards.find((c) => c.uid === "c2");
  assert.equal(c2.front, "Multiline prompt");
  assert.deepEqual(c2.back.map((n) => n.text), ["Line two answer", "Line three answer"]);

  // c3: Roam Memo auto-detected on target block, #[[memo]] stripped from front display, factor 250 -> 2.5.
  const c3 = deck.cards.find((c) => c.uid === "c3");
  assert.equal(c3.front, "Define LTP");
  assert.equal(c3.memoMode, true);
  assert.equal(c3.writeUid, "blkMemo");
  assert.equal(c3.due, true);
  assert.equal(c3.intervalDays, 4);
  assert.equal(c3.ease, 2.5);
  assert.equal(c3.factorScale, 100);
  assert.deepEqual(c3.back.map((n) => n.text), ["Long-term potentiation strengthens synapses"]);

  // c4: page card uses page title as front and page blocks as back.
  const c4 = deck.cards.find((c) => c.uid === "c4");
  assert.equal(c4.front, "Hippocampus");
  assert.equal(c4.back[0].text, "Consolidates short-term memory into long-term memory");

  // dueOnly filters out future c1 while keeping total=4, dueCount=3.
  const dueDeck = buildStudyDeck(makeStudyBoard({ withTrail: false }), { resolve: RESOLVE, childrenOf: CHILDREN_OF, now: NOW, dueOnly: true });
  assert.deepEqual(dueDeck.cards.map((c) => c.uid), ["c2", "c3", "c4"]);
  assert.equal(dueDeck.total, 4);
  assert.equal(dueDeck.dueCount, 3);

  // With a Trail: trail stops come first in exact trail order, followed by remaining board cards.
  const trailDeck = buildStudyDeck(makeStudyBoard({ withTrail: true }), { resolve: RESOLVE, childrenOf: CHILDREN_OF, now: NOW });
  assert.equal(trailDeck.orderedBy, "trail");
  assert.equal(trailDeck.trailName, "Exam path");
  assert.deepEqual(trailDeck.cards.map((c) => c.uid), ["c4", "c2", "c1", "c3"]);
});

test("HEP-9 model: scheduleReview implements SM-2 cleanly across again/hard/good/easy", () => {
  // New card (reps=0).
  const rAgain = scheduleReview({}, "again", NOW);
  const rHard = scheduleReview({}, "hard", NOW);
  const rGood = scheduleReview({}, "good", NOW);
  const rEasy = scheduleReview({}, "easy", NOW);
  assert.equal(rAgain.intervalDays, 1);
  assert.equal(rAgain.reps, 0);
  assert.equal(rAgain.ease, 2.3);
  assert.equal(rAgain.nextDateTitle, "December 13th, 2026");

  assert.equal(rHard.intervalDays, 1);
  assert.equal(rHard.reps, 1);
  assert.equal(rHard.ease, 2.35);

  assert.equal(rGood.intervalDays, 1);
  assert.equal(rGood.reps, 1);
  assert.equal(rGood.ease, 2.5);

  assert.equal(rEasy.intervalDays, 4);
  assert.equal(rEasy.reps, 1);
  assert.equal(rEasy.ease, 2.65);
  assert.equal(rEasy.nextDateTitle, "December 16th, 2026");

  // Second review (reps=1, interval=1, ease=2.5) -> Good gives 6 days.
  const secondGood = scheduleReview({ intervalDays: 1, ease: 2.5, reps: 1 }, "good", NOW);
  assert.equal(secondGood.intervalDays, 6);
  assert.equal(secondGood.reps, 2);
  assert.equal(secondGood.nextDateTitle, "December 18th, 2026");

  // Mature card (reps=2, interval=6, ease=2.5): Again < Hard < Good < Easy.
  const mature = { intervalDays: 6, ease: 2.5, reps: 2 };
  const mAgain = scheduleReview(mature, "again", NOW);
  const mHard = scheduleReview(mature, "hard", NOW);
  const mGood = scheduleReview(mature, "good", NOW);
  const mEasy = scheduleReview(mature, "easy", NOW);
  assert.ok(mAgain.intervalDays < mHard.intervalDays && mHard.intervalDays < mGood.intervalDays && mGood.intervalDays < mEasy.intervalDays);
  assert.equal(mGood.intervalDays, 15);
  assert.equal(mAgain.reps, 0);

  // Ease floor stays at 1.3.
  const low = scheduleReview({ intervalDays: 1, ease: 1.35, reps: 1 }, "again", NOW);
  assert.equal(low.ease, 1.3);
});

test("HEP-9 model: planReviewWrites produces minimal create/update ops and never mutates Roam Memo cards", () => {
  // Fresh Plexus card -> 3 creates.
  const sched = scheduleReview({}, "good", NOW);
  const freshOps = planReviewWrites([], sched, { memoMode: false, parentUid: "c2" });
  assert.deepEqual(freshOps, [
    { op: "create", parentUid: "c2", order: "last", string: "Next review:: [[December 13th, 2026]]" },
    { op: "create", parentUid: "c2", order: "last", string: "Interval:: 1" },
    { op: "create", parentUid: "c2", order: "last", string: "Ease:: 2.5" },
  ]);

  // Existing Plexus attributes where Ease didn't change -> only 2 updates (skips unchanged Ease!).
  const existingPlexus = [
    { ":block/uid": "u1", ":block/string": "Next review:: [[December 12th, 2026]]" },
    { ":block/uid": "u2", ":block/string": "Interval:: 1" },
    { ":block/uid": "u3", ":block/string": "Ease:: 2.5" },
  ];
  const second = scheduleReview({ intervalDays: 1, ease: 2.5, reps: 1 }, "good", NOW);
  const updateOps = planReviewWrites(existingPlexus, second, { memoMode: false });
  assert.deepEqual(updateOps, [
    { op: "update", uid: "u1", string: "Next review:: [[December 18th, 2026]]" },
    { op: "update", uid: "u2", string: "Interval:: 6" },
  ]);

  // Roam Memo (#memo) cards produce 0 writes so real Roam Memo answers are never polluted.
  const memoKids = CHILDREN_OF("blkMemo");
  const memoState = readCardSchedule("Define LTP #[[memo]]", memoKids, NOW);
  const memoNext = scheduleReview(memoState, "easy", NOW);
  const memoOps = planReviewWrites(memoKids, memoNext, { memoMode: true });
  assert.deepEqual(memoOps, [], "Memo cards are rated in session only with zero graph writes");

  // Never emits forbidden attribute namespaces.
  for (const op of [...freshOps, ...updateOps]) {
    assert.doesNotMatch(op.string, /:harc\/|BT_attr|:diagram\//);
  }
});

test("HEP-9 modal: floating modal swallows keys, writes nothing until rated, commits in one undo group, and reaches summary", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const doc = stub.document;
  const boardRoot = doc.createElement("div");
  boardRoot.className = "pxd-root";
  const priorFocus = doc.createElement("button");
  boardRoot.append(priorFocus);
  doc.body.append(boardRoot);
  priorFocus.focus();

  const boardKeysSeen = [];
  boardRoot.addEventListener("keydown", (e) => boardKeysSeen.push(e.key));

  const groups = [];
  const opsLog = [];
  const host = {
    blockString: RESOLVE,
    pullTree: (uid) => CHILDREN_OF(uid),
    async group(fn, label) {
      groups.push(label);
      return await fn();
    },
    async updateString(uid, string) { opsLog.push({ op: "update", uid, string }); },
    async createBlock(spec) { opsLog.push({ op: "create", ...spec }); },
  };

  const wentTo = [];
  const modal = openStudyModal({
    doc,
    win: stub.window,
    root: boardRoot,
    board: makeStudyBoard({ withTrail: false }),
    boardTitle: "Neuroscience",
    host,
    now: () => NOW,
    initialDueOnly: true,
    onGoToCard: (uid) => wentTo.push(uid),
  });
  t.after(() => modal.close());

  // Modal is marked with markFloat({ modal: true }) and owns keys outside the board root.
  assert.equal(modal.el.hasAttribute("data-pxd-float"), true);
  assert.equal(modal.el.getAttribute("aria-modal"), "true");
  assert.equal(floatOwnsKeys(boardRoot, boardRoot, doc.body), true);

  // Zero writes on open!
  assert.equal(opsLog.length, 0);
  assert.equal(groups.length, 0);
  assert.equal(modal.el.querySelector(".pxd-study__progress").textContent, "1 of 3 · 3 due");
  assert.equal(modal.el.querySelector(".pxd-study__front").textContent, "Multiline prompt");

  // Unrelated board keys are completely swallowed!
  stub.dispatch(boardRoot, "keydown", { key: "Delete" });
  stub.dispatch(boardRoot, "keydown", { key: "a" });
  assert.deepEqual(boardKeysSeen, [], "board behind receives zero keys while study modal is open");

  // Space reveals answer (still zero writes!).
  stub.dispatch(modal.el, "keydown", { key: " " });
  assert.equal(opsLog.length, 0);
  assert.ok(modal.el.querySelector(".pxd-study__back").textContent.includes("Line two answer"));
  const rateBtns = modal.el.querySelectorAll(".pxd-study__rate");
  assert.equal(rateBtns.length, 4);
  assert.match(rateBtns[2].textContent, /^3 Good · 1d$/);

  // Key "3" rates Good and commits in ONE undo group.
  stub.dispatch(modal.el, "keydown", { key: "3" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(groups.length, 1, "single host.group undo step");
  assert.equal(opsLog.length, 3, "created Next review, Interval, Ease");
  assert.equal(modal.el.querySelector(".pxd-study__progress").textContent, "2 of 3 · 2 due");
  assert.equal(modal.el.querySelector(".pxd-study__front").textContent, "Define LTP");
  assert.ok(modal.el.querySelector(".pxd-study__badge--memo"), "Memo badge shown on Memo card");

  // Reveal and rate remaining two cards to reach summary screen.
  // Memo card rates in session only (0 extra graph writes, toast notice).
  stub.dispatch(modal.el, "keydown", { key: "Enter" });
  stub.dispatch(modal.el, "keydown", { key: "4" }); // Easy on Memo card
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(groups.length, 1, "Memo card skips graph writes");

  stub.dispatch(modal.el, "keydown", { key: " " });
  stub.dispatch(modal.el, "keydown", { key: "2" }); // Hard on page card
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(groups.length, 2);

  const summary = modal.el.querySelector(".pxd-study__summary");
  assert.ok(summary, "summary screen shown when deck completes");
  assert.match(summary.textContent, /Reviewed 3 cards/);
  assert.match(summary.textContent, /Hard 1 · Good 1 · Easy 1/);

  // Escape closes and restores prior focus.
  stub.dispatch(modal.el, "keydown", { key: "Escape" });
  assert.equal(modal.isOpen(), false);
  assert.equal(doc.querySelector(".pxd-study"), null);
  assert.equal(doc.activeElement, priorFocus);

  // Open again and test "Go to card".
  const modal2 = openStudyModal({
    doc,
    win: stub.window,
    root: boardRoot,
    board: makeStudyBoard({ withTrail: false }),
    host,
    now: () => NOW,
    onGoToCard: (uid) => wentTo.push(uid),
  });
  modal2.el.querySelector(".pxd-study__goto").click();
  assert.equal(modal2.isOpen(), false);
  assert.deepEqual(wentTo, ["c1"]);
});

test("HEP-9 regression: Study again updates newly created schedule blocks without duplicating them", async (t) => {
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const doc = stub.document;
  const boardRoot = doc.createElement("div");
  boardRoot.className = "pxd-root";
  doc.body.append(boardRoot);

  const kidsByUid = new Map([
    ["n1", [{ ":block/uid": "ans1", ":block/string": "Answer line", ":block/order": 0 }]],
  ]);
  let seq = 0;
  const ops = [];
  const host = {
    generateUid: () => `gen-${++seq}`,
    pullTree: (uid) => (kidsByUid.get(uid) || []).map((k) => ({ ...k })),
    async group(fn) { return await fn(); },
    async createBlock({ parentUid, uid, string }) {
      const id = uid || `gen-${++seq}`;
      ops.push({ op: "create", parentUid, uid: id, string });
      const arr = kidsByUid.get(parentUid) || [];
      arr.push({ ":block/uid": id, ":block/string": string, ":block/order": arr.length });
      kidsByUid.set(parentUid, arr);
      return id;
    },
    async updateString(uid, string) {
      ops.push({ op: "update", uid, string });
      for (const arr of kidsByUid.values()) {
        for (const k of arr) if (k[":block/uid"] === uid) k[":block/string"] = string;
      }
    },
  };
  const b = {
    uid: "b1", title: "Fresh", roots: ["n1"], order: ["n1"],
    items: new Map([["n1", {
      uid: "n1", type: "card", kind: "note", title: "Question", string: "Question",
      x: 0, y: 0, w: 240, h: 100, parentUid: "b1", members: [],
      content: [{ ":block/uid": "ans1", ":block/string": "Answer line", ":block/order": 0 }],
    }]]),
    edges: new Map(), trails: [],
  };

  const modal = openStudyModal({ doc, win: stub.window, root: boardRoot, board: b, getBoard: () => b, host, now: () => NOW });
  t.after(() => modal.close());

  stub.dispatch(modal.el, "keydown", { key: " " });
  stub.dispatch(modal.el, "keydown", { key: "3" }); // Good -> creates 3 attrs
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ops.filter((o) => o.op === "create").length, 3);

  // Click "Study again" and rate Easy -> must update existing blocks, zero extra creates!
  modal.el.querySelector(".pxd-study__secondary").click();
  stub.dispatch(modal.el, "keydown", { key: " " });
  stub.dispatch(modal.el, "keydown", { key: "4" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ops.filter((o) => o.op === "create").length, 3, "no duplicate schedule blocks created on Study again");
  assert.ok(ops.filter((o) => o.op === "update").length >= 2, "existing schedule blocks updated in place");
});

test("HEP-9 entry points: board More menu (canStudy) and command sheet expose Study this board without breaking defaults", (t) => {
  // Backward-compatible default board-menu omits study-board; board-view passes canStudy: true.
  const base = flattenMenu(buildMenu("board-menu", {}));
  assert.equal(base.find((i) => i.id === "study-board"), undefined);
  const withStudy = flattenMenu(buildMenu("board-menu", { canStudy: true }));
  assert.equal(withStudy.find((i) => i.id === "study-board")?.label, "Study this board");

  // Command sheet includes registered board command and removes it on unregister.
  const stub = createDomStub();
  const restore = stub.install();
  t.after(restore);
  const doc = stub.document;
  const boardRoot = doc.createElement("div");
  boardRoot.className = "pxd-root";
  doc.body.append(boardRoot);
  let ran = 0;
  const off = registerBoardCommands(boardRoot, [["Study this board", () => { ran += 1; }]]);
  t.after(off);

  const sheet = createCommandSheet({
    doc,
    entries: [["Plexus Diagram: Enhance this diagram", () => {}]],
    onRun: (_label, fn) => fn(),
  });
  const rows = [...doc.querySelectorAll(".pxd-commands__row")];
  const studyRow = rows.find((r) => r.textContent === "Study this board");
  assert.ok(studyRow, "command sheet lists Study this board while board is active");
  studyRow.onclick?.();
  assert.equal(ran, 1);
  sheet.close();

  off();
  const sheetAfter = createCommandSheet({
    doc,
    entries: [["Plexus Diagram: Enhance this diagram", () => {}]],
    onRun: () => {},
  });
  assert.equal([...doc.querySelectorAll(".pxd-commands__row")].find((r) => r.textContent === "Study this board"), undefined);
  sheetAfter.close();
});

test("HEP-9 CSS: src/css/study.css has balanced braces and every rule is scoped under .pxd-study", () => {
  const css = readFileSync(new URL("../src/css/study.css", import.meta.url), "utf8");
  let depth = 0;
  for (const ch of css) {
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    assert.ok(depth >= 0, "no unmatched closing brace");
  }
  assert.equal(depth, 0, "balanced braces");
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const line of stripped.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("@") || t === "}" || (t.includes(":") && t.endsWith(";"))) continue;
    if (t.endsWith("{") || t.endsWith(",")) {
      assert.match(t, /^\.pxd-study(?:\b|__|--)/, `selector scoped under .pxd-study: ${t}`);
    }
  }
});
