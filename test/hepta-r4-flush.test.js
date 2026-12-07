// Fix R4 must-fix 1: an edit exit waits for Roam's own save before Plexus writes the typed text. That wait must never
// write over a newer edit or an Undo, must land before the same card opens again, and must not be lost on dispose.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetSessions } from "../src/session.js";
import { mount, settleEdit, show } from "./fixtures/ux4-b.js";
import { FLUSH_RECHECK_MS } from "../src/view/cards.js";

afterEach(() => resetSessions());

const WAIT = FLUSH_RECHECK_MS.reduce((a, b) => a + b, 0) + 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A Roam stand-in: one stored string, a block editor that records what it rendered, and an optional save on blur.
function roam({ start = "Draft", saveOnBlurMs = null } = {}) {
  const r = { stored: start, writes: [], renders: [], saveOnBlurMs };
  r.host = {
    renderBlock(el, uid) {
      r.renders.push(r.stored);
      const doc = el.ownerDocument || globalThis.document;
      const ta = doc.createElement("textarea");
      ta.className = "rm-block__input";
      ta.id = `block-input-WIN1-body-outline-page0001-${uid}`;
      ta.setSelectionRange = () => {};
      ta.value = r.stored;
      const blur = ta.blur;
      ta.blur = () => {
        blur?.call(ta);
        const v = ta.value;
        if (r.saveOnBlurMs != null) setTimeout(() => { r.stored = v; }, r.saveOnBlurMs);
      };
      el.append(ta);
    },
    blockString: () => r.stored,
    updateString: (uid, value) => { r.writes.push(value); r.stored = value; return Promise.resolve(); },
  };
  return r;
}

async function openCard(f, uid) {
  const card = f.view.root.querySelector(`[data-uid=${uid}]`);
  f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), true, "editing");
  return card;
}

async function typeAndExit(f, card, text) {
  const ta = card.querySelector(".pxd-item__editor textarea");
  ta.focus?.();
  ta.value = text;
  f.stub.dispatch(ta, "input", {});
  f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), false, "edit closed");
}

const cards = [{ uid: "cardFL001", string: "Draft", plexus: { ":h": 120, ":fixedH": true } }];

test("Fix R4: re-entering after Roam saved inside the wait, then typing again, is never overwritten by the first text", async () => {
  const r = roam({ saveOnBlurMs: 40 });
  const f = mount({ cards, host: r.host });
  try {
    await show(f);
    let card = await openCard(f, "cardFL001");
    await typeAndExit(f, card, "Draft 1");
    await sleep(55); // Roam's save landed after the 30 ms check
    assert.equal(r.stored, "Draft 1");
    card = await openCard(f, "cardFL001");
    r.saveOnBlurMs = 0;
    await typeAndExit(f, card, "Draft 2");
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.equal(r.stored, "Draft 2", "the newer edit stays");
    assert.deepEqual(r.writes.filter((w) => w === "Draft 1"), [], "the first text is never written again");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R4: re-entering while Roam has not saved writes the typed text first, so the editor opens on it", async () => {
  const r = roam({ saveOnBlurMs: null });
  const f = mount({ cards, host: r.host });
  try {
    await show(f);
    let card = await openCard(f, "cardFL001");
    await typeAndExit(f, card, "Draft 1");
    assert.deepEqual(r.writes, [], "still waiting for Roam's own save");
    card = await openCard(f, "cardFL001");
    assert.deepEqual(r.writes, ["Draft 1"], "the waiting text landed at once");
    assert.equal(r.renders.at(-1), "Draft 1", "the editor rendered the typed text, not the old one");
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.deepEqual(r.writes, ["Draft 1"], "no late write under the open editor");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R4: an Undo inside the wait is never rewritten", async () => {
  const r = roam({ saveOnBlurMs: 40 });
  const f = mount({ cards, host: r.host });
  // Roam's own undo, on the document after the window capture phase.
  f.stub.document.addEventListener("keydown", (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && String(ev.key).toLowerCase() === "z") r.stored = "Draft";
  });
  try {
    await show(f);
    const card = await openCard(f, "cardFL001");
    await typeAndExit(f, card, "Draft 1");
    await sleep(55);
    assert.equal(r.stored, "Draft 1", "Roam saved after the first check");
    f.stub.dispatch(f.stub.document.body, "keydown", { key: "z", metaKey: true });
    assert.equal(r.stored, "Draft", "undone");
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.equal(r.stored, "Draft", "the undo stays");
    assert.deepEqual(r.writes, [], "Plexus wrote nothing");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R4: a text that moved away from the exit string (another writer) is never overwritten", async () => {
  const r = roam({ saveOnBlurMs: null });
  const f = mount({ cards, host: r.host });
  try {
    await show(f);
    const card = await openCard(f, "cardFL001");
    await typeAndExit(f, card, "Draft 1");
    await sleep(40);
    r.stored = "Other";
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.equal(r.stored, "Other");
    assert.deepEqual(r.writes, []);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R4: disposing the board inside the wait writes the typed text at once", async () => {
  const r = roam({ saveOnBlurMs: null });
  const f = mount({ cards, host: r.host });
  try {
    await show(f);
    const card = await openCard(f, "cardFL001");
    await typeAndExit(f, card, "Draft 1");
    assert.deepEqual(r.writes, []);
    f.view.dispose();
    assert.deepEqual(r.writes, ["Draft 1"], "written synchronously on dispose");
    await sleep(WAIT);
    assert.deepEqual(r.writes, ["Draft 1"], "and only once");
  } finally {
    f.restore();
  }
});

test("Fix R4: when Roam never saves, the typed text lands once after the wait", async () => {
  const r = roam({ saveOnBlurMs: null });
  const f = mount({ cards, host: r.host });
  try {
    await show(f);
    const card = await openCard(f, "cardFL001");
    await typeAndExit(f, card, "Draft 1");
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.deepEqual(r.writes, ["Draft 1"]);
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix R4 (L1 kept): Roam saving inside the wait leaves two undo steps, layout after text, and no Plexus text write", async () => {
  const r = roam({ saveOnBlurMs: 40 });
  const order = [];
  const update = r.host.updateString;
  r.host.updateString = (uid, value) => { order.push("updateString"); return update(uid, value); };
  const f = mount({
    cards: [{ uid: "cardFL002", string: "Draft", plexus: { ":h": 120, ":fixedH": false } }],
    host: r.host,
    session: { growToFit: (...args) => { order.push(`growToFit@${r.stored}`); return Promise.resolve(); } },
  });
  try {
    await show(f);
    const card = await openCard(f, "cardFL002");
    const editor = card.querySelector(".pxd-item__editor");
    Object.defineProperty(editor, "scrollHeight", { configurable: true, get: () => 400 });
    const body = card.querySelector(".pxd-item__body");
    Object.defineProperty(body, "scrollHeight", { configurable: true, get: () => 420 });
    await typeAndExit(f, card, "Draft\nwith\nmany\nlines");
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.deepEqual(order, ["growToFit@Draft\nwith\nmany\nlines"], "Roam's save is the text step, the layout follows it");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
