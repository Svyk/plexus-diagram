// W7 Q1 (speed flag quietAnims): endless CSS animations that cannot be seen are paused through the Web Animations API
// and played again when a sweep sees them. Fake animations and a fake root; every read is counted.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createQuietAnims } from "../src/view/quiet-anims.js";
import { mountBig, tick } from "./fixtures/big-mount.js";

function world() {
  const reads = { rects: 0, lists: 0, vis: 0 };
  const listeners = new Map();
  const all = [];
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const root = {
    rect: box(0, 0, 1000, 800),
    getBoundingClientRect() { reads.rects += 1; return this.rect; },
    contains: (el) => Boolean(el?.inRoot),
    getAnimations() { reads.lists += 1; return all.filter((a) => a.relevant()); },
    addEventListener(type, fn, opts) { listeners.set(type, { fn, opts }); },
    removeEventListener(type, fn) { if (listeners.get(type)?.fn === fn) listeners.delete(type); },
  };
  const shell = (left, top, w = 200, h = 150) => ({ rect: box(left, top, w, h), getBoundingClientRect() { reads.rects += 1; return this.rect; } });
  const element = ({ shellEl = null, left = 10, top = 10, w = 14, h = 14, inRoot = true, visible = true } = {}) => {
    const node = {
      inRoot, isConnected: true, visible, rect: shellEl ? box(shellEl.rect.left + left, shellEl.rect.top + top, w, h) : box(left, top, w, h),
      getBoundingClientRect() { reads.rects += 1; return this.rect; },
      closest: () => shellEl,
      checkVisibility() { reads.vis += 1; return node.visible; },
      getAnimations() { reads.lists += 1; return all.filter((a) => a.relevant() && a.effect.target === node); },
    };
    return node;
  };
  const anim = (target, { name = "ts-spin", iterations = Infinity, state = "running", pseudo = "::before", kind = "css" } = {}) => {
    const a = {
      effect: { target, pseudoElement: pseudo, getComputedTiming: () => ({ iterations }) },
      playState: state,
      pauses: 0,
      plays: 0,
      pause() { a.pauses += 1; a.playState = "paused"; },
      play() { a.plays += 1; a.playState = "running"; },
      relevant: () => target.isConnected && a.playState !== "idle",
    };
    if (kind === "css") a.animationName = name;
    if (kind === "transition") a.transitionProperty = "opacity";
    all.push(a);
    return a;
  };
  const jobs = [];
  const schedule = (fn) => { jobs.push(fn); return () => { const i = jobs.indexOf(fn); if (i >= 0) jobs.splice(i, 1); }; };
  const runJobs = () => { for (const fn of jobs.splice(0)) fn(); };
  return { reads, listeners, root, shell, element, anim, all, jobs, schedule, runJobs, box };
}

// 18 checkbox spins: 2 on cards in the board's box, 16 on cards attached in the margin outside it.
function bench(w, opts = {}) {
  const seen = [];
  const unseen = [];
  for (let i = 0; i < 9; i += 1) {
    const inside = i === 0;
    const s = w.shell(inside ? 100 : 1100 + i * 220, inside ? 100 : 900);
    const el = w.element({ shellEl: s });
    (inside ? seen : unseen).push(w.anim(el, { pseudo: "::before" }), w.anim(el, { name: "ts-breath", pseudo: "::after" }));
  }
  const q = createQuietAnims({ root: w.root, boardRect: () => w.root.rect, isBusy: opts.isBusy || (() => false), schedule: w.schedule });
  return { q, seen, unseen };
}

test("Q1: one sweep pauses the 16 endless animations off the board and leaves the 2 seen running; one getAnimations", () => {
  const w = world();
  const { q, seen, unseen } = bench(w);
  q.sweepNow();
  assert.equal(w.reads.lists, 1);
  assert.equal(unseen.filter((a) => a.playState === "paused").length, 16);
  assert.equal(seen.filter((a) => a.playState === "running").length, 2);
  const s = q.stats();
  assert.equal(s.known, 18);
  assert.equal(s.pausedByUs, 16);
  assert.equal(s.sweeps, 1);
  // Two animations on one owner, one shell: the owner and the shell are each measured once.
  assert.ok(w.reads.rects <= 1 + 9 * 2, `rect reads ${w.reads.rects}`);
});

test("Q1: a finite animation, a transition and a script animation are never paused, busy or not", () => {
  const w = world();
  const el = w.element({ left: 5000, top: 5000 }); // far off the board
  const finite = w.anim(el, { iterations: 3 });
  const transition = w.anim(el, { kind: "transition", pseudo: null });
  const script = w.anim(el, { kind: "script", pseudo: null });
  const outside = w.anim(w.element({ inRoot: false, left: 5000 }));
  let busy = false;
  const q = createQuietAnims({ root: w.root, boardRect: () => w.root.rect, isBusy: () => busy, schedule: w.schedule });
  q.sweepNow();
  busy = true;
  q.sweepNow();
  q.hush();
  w.listeners.get("animationstart").fn({ target: el });
  for (const a of [finite, transition, script, outside]) assert.equal(a.pauses, 0);
  assert.equal(q.stats().known, 0);
});

test("Q1: an animation someone else paused stays paused when seen; one this paused plays again when seen", () => {
  const w = world();
  const s = w.shell(100, 100);
  const el = w.element({ shellEl: s });
  const theirs = w.anim(el, { state: "paused" });
  const farShell = w.shell(2000, 100);
  const ours = w.anim(w.element({ shellEl: farShell }));
  const q = createQuietAnims({ root: w.root, boardRect: () => w.root.rect, schedule: w.schedule });
  q.sweepNow();
  assert.equal(ours.playState, "paused");
  assert.equal(theirs.pauses, 0);
  // The camera brings the far card into the box.
  farShell.rect = w.box(300, 100, 200, 150);
  ours.effect.target.rect = w.box(310, 110, 14, 14);
  q.sweepNow();
  assert.equal(ours.playState, "running");
  assert.equal(ours.plays, 1);
  assert.equal(theirs.playState, "paused");
  assert.equal(theirs.plays, 0);
  assert.equal(q.stats().resumed, 1);
  assert.equal(q.stats().pausedByUs, 0);
});

test("Q1: hush pauses every running known animation with no getAnimations and no rect read; the next sweep plays the seen ones", () => {
  const w = world();
  const { q, seen } = bench(w);
  q.sweepNow();
  const before = { ...w.reads };
  q.hush();
  assert.equal(w.reads.lists - before.lists, 0);
  assert.equal(w.reads.rects - before.rects, 0);
  assert.equal(w.reads.vis - before.vis, 0);
  assert.equal(q.stats().pausedByUs, 18);
  assert.equal(q.stats().hushes, 1);
  for (const a of seen) assert.equal(a.playState, "paused");
  q.sweepSoon();
  w.runJobs();
  for (const a of seen) assert.equal(a.playState, "running");
  assert.equal(q.stats().pausedByUs, 16);
});

test("Q1: animationstart pauses a new animation off the board, leaves a seen one running, and pauses any while busy", () => {
  const w = world();
  let busy = false;
  const inShell = w.shell(100, 100);
  const outShell = w.shell(3000, 100);
  w.anim(w.element({ shellEl: inShell }));
  w.anim(w.element({ shellEl: outShell }));
  const q = createQuietAnims({ root: w.root, boardRect: () => w.root.rect, isBusy: () => busy, schedule: w.schedule });
  q.sweepNow();
  const start = w.listeners.get("animationstart");
  assert.deepEqual({ capture: start.opts.capture, passive: start.opts.passive }, { capture: true, passive: true });
  const reads0 = w.reads.rects;
  const off = w.element({ shellEl: outShell, top: 40 });
  const offAnim = w.anim(off);
  start.fn({ target: off });
  assert.equal(offAnim.playState, "paused");
  const on = w.element({ shellEl: inShell, top: 40 });
  const onAnim = w.anim(on);
  start.fn({ target: on });
  assert.equal(onAnim.playState, "running");
  assert.equal(w.reads.rects, reads0, "the handler reads no layout");
  busy = true;
  const late = w.element({ shellEl: inShell, top: 60 });
  const lateAnim = w.anim(late);
  start.fn({ target: late });
  assert.equal(lateAnim.playState, "paused");
  // A card the last sweep never judged: left running, a sweep is asked.
  busy = false;
  const fresh = w.element({ shellEl: w.shell(4000, 100) });
  const freshAnim = w.anim(fresh);
  const asks = q.stats().asks;
  start.fn({ target: fresh });
  assert.equal(freshAnim.playState, "running");
  assert.equal(q.stats().asks, asks + 1);
  assert.equal(w.jobs.length, 1);
  w.runJobs();
  assert.equal(freshAnim.playState, "paused");
  assert.equal(q.stats().starts, 4);
});

test("Q1: sweepSoon coalesces, and a slot that comes while busy reads nothing", () => {
  const w = world();
  let busy = false;
  const { q } = bench(w, { isBusy: () => busy });
  q.sweepSoon();
  q.sweepSoon();
  q.sweepSoon();
  assert.equal(w.jobs.length, 1);
  busy = true;
  w.runJobs();
  assert.equal(w.reads.lists, 0);
  assert.equal(w.reads.rects, 0);
  assert.equal(q.stats().deferred, 1);
  busy = false;
  q.sweepSoon();
  w.runJobs();
  assert.equal(q.stats().sweeps, 1);
});

test("Q1: a removed target leaves the registry at the next sweep; dispose plays ours only and removes the listener", () => {
  const w = world();
  const far = w.shell(3000, 100);
  const gone = w.element({ shellEl: far });
  const goneAnim = w.anim(gone);
  const keepAnim = w.anim(w.element({ shellEl: far, top: 40 }));
  const theirs = w.anim(w.element({ shellEl: far, top: 80 }), { state: "paused" });
  const q = createQuietAnims({ root: w.root, boardRect: () => w.root.rect, schedule: w.schedule });
  q.sweepNow();
  assert.equal(q.stats().known, 3);
  assert.equal(q.stats().pausedByUs, 2);
  gone.isConnected = false;
  gone.inRoot = false;
  q.sweepNow();
  assert.equal(q.stats().known, 2);
  assert.equal(q.stats().pausedByUs, 1);
  q.dispose();
  assert.equal(w.listeners.has("animationstart"), false);
  assert.equal(keepAnim.playState, "running");
  assert.equal(goneAnim.plays, 0);
  assert.equal(theirs.plays, 0);
  assert.equal(theirs.playState, "paused");
  assert.deepEqual([q.stats().known, q.stats().pausedByUs], [0, 0]);
});

test("Q1: a zero-size target is not seen; a pseudo-element on a zero-size owner in the box counts by its position", () => {
  const w = world();
  const s = w.shell(100, 100);
  const flat = w.anim(w.element({ shellEl: s, w: 0, h: 0 }), { pseudo: null });
  const pseudo = w.anim(w.element({ shellEl: s, top: 30, w: 0, h: 0 }), { pseudo: "::after" });
  const hidden = w.anim(w.element({ shellEl: s, top: 60, visible: false }));
  const q = createQuietAnims({ root: w.root, boardRect: () => w.root.rect, schedule: w.schedule });
  q.sweepNow();
  assert.equal(flat.playState, "paused");
  assert.equal(pseudo.playState, "running");
  assert.equal(hidden.playState, "paused");
});

// The view: a wheel pan opens the background hold (one hush), its settle asks a sweep that runs in an idle slot.
async function wheelPan(flags) {
  const m = mountBig({ x: 300, y: 20, zoom: 0.5 }, { flags, virtualClock: true });
  try {
    await m.pump(300);
    await tick(700);
    await m.pump(50);
    const before = m.view.quietAnims?.();
    const root = m.view.root;
    for (let i = 0; i < 3; i += 1) {
      m.stub.dispatch(root, "wheel", { deltaX: 0, deltaY: 40, ctrlKey: false, metaKey: false, deltaMode: 0, clientX: 700, clientY: 450 });
      m.stub.flushFrames();
    }
    const during = m.view.quietAnims?.();
    for (let i = 0; i < 20; i += 1) { await tick(100); await m.pump(4); }
    return { before, during, after: m.view.quietAnims?.(), listeners: m.stub };
  } finally { m.done(); }
}

test("Q1 view: flag on, a wheel pan hushes once and its settle runs one sweep; flag off creates nothing", async () => {
  const on = await wheelPan({});
  assert.ok(on.before, "the probe is there with the flag on");
  assert.equal(on.during.hushes - on.before.hushes, 1, `one hush at the burst's start: ${JSON.stringify(on.during)}`);
  assert.equal(on.during.sweeps, on.before.sweeps, "no sweep inside the burst");
  assert.ok(on.after.asks > on.during.asks, `the settle asks a sweep: ${JSON.stringify(on.after)}`);
  assert.equal(on.after.sweeps - on.during.sweeps, 1, `one sweep after the settle: ${JSON.stringify(on.after)}`);
  assert.equal(on.after.hushes, on.during.hushes);
  const off = await wheelPan({ quietAnims: false });
  assert.equal(off.before, null);
  assert.equal(off.after, null);
});

test("Q1 view: a click on empty space that never moves asks no sweep and hushes nothing", async () => {
  const m = mountBig({ x: 300, y: 20, zoom: 0.5 }, { virtualClock: true });
  try {
    await m.pump(300); await tick(700); await m.pump(50);
    const before = m.view.quietAnims();
    const root = m.view.root;
    m.stub.dispatch(root, "pointerdown", { clientX: 5, clientY: 5, button: 0, buttons: 1, pointerId: 3 });
    m.stub.flushFrames();
    m.stub.dispatch(root, "pointerup", { clientX: 5, clientY: 5, button: 0, buttons: 0, pointerId: 3 });
    m.stub.flushFrames();
    for (let i = 0; i < 10; i += 1) { await tick(100); await m.pump(4); }
    const after = m.view.quietAnims();
    assert.equal(after.asks, before.asks, `a click asks no sweep: ${JSON.stringify(after)}`);
    assert.equal(after.hushes, before.hushes, "a click hushes nothing");
  } finally { m.done(); }
});

test("Q1 view: a board change (a card moved without a gesture) asks one sweep", async () => {
  const m = mountBig({ x: 300, y: 20, zoom: 0.5 }, { virtualClock: true });
  try {
    await m.pump(300); await tick(700); await m.pump(50);
    const before = m.view.quietAnims();
    const uid = [...m.board.items.values()].find((i) => i.type === "card").uid;
    await m.session.commitMove([uid], 40, 0);
    const asked = m.view.quietAnims();
    for (let i = 0; i < 10; i += 1) { await tick(100); await m.pump(4); }
    const after = m.view.quietAnims();
    assert.ok(asked.asks > before.asks, `the change asks a sweep: ${JSON.stringify(asked)}`);
    assert.equal(after.sweeps - before.sweeps, 1, `one sweep: ${JSON.stringify(after)}`);
    assert.equal(after.hushes, before.hushes, "a change is not a gesture");
  } finally { m.done(); }
});

test("Q1 view: the board's box changing size (fullscreen, a sidebar closing) asks a sweep", async () => {
  const m = mountBig({ x: 300, y: 20, zoom: 0.5 }, { virtualClock: true });
  try {
    await m.pump(300); await tick(700); await m.pump(50);
    const before = m.view.quietAnims();
    // The stub's resize observers (a mutation observer keeps `targets`).
    for (const obs of [...m.stub.observers]) if (obs.active && !("targets" in obs)) obs.cb([]);
    const asked = m.view.quietAnims();
    for (let i = 0; i < 10; i += 1) { await tick(100); await m.pump(4); }
    const after = m.view.quietAnims();
    assert.ok(asked.asks > before.asks, `the resize asks a sweep: ${JSON.stringify(asked)}`);
    assert.ok(after.sweeps > before.sweeps, `a sweep ran: ${JSON.stringify(after)}`);
    assert.equal(after.hushes, before.hushes, "a resize is not a gesture");
  } finally { m.done(); }
});
