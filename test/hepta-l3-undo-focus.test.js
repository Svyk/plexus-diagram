// Fix L3 F-L3-1: an undone card text edit was written back the next time any card entered edit.
// Roam keeps the block it last focused in its own state (:focused-block) after the DOM blur, with the typed text as
// its local copy. Its next focus change dispatches update-block for that block, which writes the local copy when it
// differs from the stored string: after an Undo, the undone text. Roam drops that focus on a document click outside
// any .dont-unfocus-block (route-app.js, the click listener bXb puts on document). The board stops clicks, so Roam
// never heard one; the exit now sends it.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetSessions } from "../src/session.js";
import { buildBoard, worldRects } from "../src/model/board.js";
import { mount, pulled, settleEdit, show } from "./fixtures/ux4-b.js";
import { FLUSH_RECHECK_MS } from "../src/view/cards.js";

afterEach(() => resetSessions());

const WAIT = FLUSH_RECHECK_MS.reduce((a, b) => a + b, 0) + 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A Roam stand-in with Roam's focus model: one focused block per app, a local string per focused block, update-block
// on every focus change, a document click listener that unfocuses, and its own save after a blur.
function roamFocus(strings, { saveOnBlurMs = 40 } = {}) {
  const r = { stored: { ...strings }, local: {}, focused: null, writes: [], seq: 0 };
  const updateBlock = (uid) => {
    const local = r.local[uid];
    if (typeof local === "string" && local !== r.stored[uid]) {
      r.stored[uid] = local;
      r.writes.push([uid, local]);
    }
  };
  const focusBlock = (uid, win) => {
    const prev = r.focused;
    if (prev && prev.uid === uid && prev.win === win) return;
    if (prev) updateBlock(prev.uid);
    r.focused = { uid, win };
    r.local[uid] = r.stored[uid];
  };
  r.unfocus = () => {
    const prev = r.focused;
    r.focused = null;
    if (prev) updateBlock(prev.uid);
  };
  // Roam's own Cmd+Z, on the document after the window capture phase (where Plexus flushes what still waits).
  r.listenUndo = (doc, uid, string) => {
    doc.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === "z") r.stored[uid] = string;
    });
  };
  r.listen = (doc) => {
    doc.addEventListener("click", (event) => {
      for (let node = event.target; node; node = node.parentNode) {
        const cls = String(node.className || "");
        if (cls.includes("dont-unfocus-block")) return;
        if (cls.includes("dont-focus-block")) break;
      }
      r.unfocus();
    });
  };
  r.host = {
    renderBlock(el, uid) {
      const doc = el.ownerDocument || globalThis.document;
      const win = `WIN${++r.seq}-body-outline-page0001`;
      const box = doc.createElement("div");
      box.className = "roam-block dont-unfocus-block";
      const ta = doc.createElement("textarea");
      ta.className = "rm-block-input dont-unfocus-block rm-block__input";
      ta.id = `block-input-${win}-${uid}`;
      ta.setSelectionRange = () => {};
      ta.value = r.stored[uid] ?? "";
      const focus = ta.focus;
      ta.focus = (...args) => { focus?.apply(ta, args); focusBlock(uid, win); };
      const blur = ta.blur;
      ta.blur = () => {
        blur?.call(ta);
        setTimeout(() => updateBlock(uid), saveOnBlurMs);
      };
      ta.addEventListener("input", () => { r.local[uid] = ta.value; });
      box.append(ta);
      el.append(box);
    },
    blockString: (uid) => r.stored[uid] ?? null,
    updateString: (uid, value) => { r.writes.push([uid, value, "plexus"]); r.stored[uid] = value; return Promise.resolve(); },
    api: { ui: { getFocusedBlock: () => (r.focused ? { "block-uid": r.focused.uid, "window-id": r.focused.win } : null) } },
  };
  return r;
}

const cards = [
  { uid: "cardEs001", string: "Escape card one", plexus: { ":h": 120, ":fixedH": true } },
  { uid: "cardEs002", string: "Escape card two", plexus: { ":h": 120, ":fixedH": true } },
];

async function openCard(f, uid) {
  const card = f.view.root.querySelector(`[data-uid=${uid}]`);
  f.stub.dispatch(card.querySelector(".pxd-item__string"), "dblclick", { clientX: 30, clientY: 10 });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), true, `editing ${uid}`);
  return card;
}

async function typeAndEscape(f, card, text) {
  const ta = card.querySelector(".pxd-item__editor textarea");
  ta.value = text;
  f.stub.dispatch(ta, "input", {});
  f.stub.dispatch(f.stub.document, "keydown", { key: "Escape" });
  await settleEdit(f.stub);
  assert.equal(card.classList.contains("pxd-item--editing"), false, "edit closed");
}

// Roam's undo landed: the session publishes the reverted string, as the board watch does.
function publish(f, r) {
  const next = buildBoard(pulled(cards.map((c) => ({ ...c, string: r.stored[c.uid] }))));
  f.session.board = next;
  f.session.rects = worldRects(next);
  f.session.listeners.change?.({ dirty: new Set(cards.map((c) => c.uid)), structural: false });
}

const shownText = (card) => card.querySelector(".pxd-item__string")?.textContent ?? null;

for (const [name, undoAfter] of [["1.5 s after Escape", WAIT], ["80 ms after Escape", 80]]) {
  test(`Fix L3 F-L3-1: an Undo ${name} is not written back when another card enters edit`, async () => {
    const r = roamFocus({ cardEs001: "Escape card one", cardEs002: "Escape card two" });
    const f = mount({ cards, host: r.host });
    r.listen(f.stub.document);
    r.listenUndo(f.stub.document, "cardEs002", "Escape card two");
    try {
      await show(f);
      const two = await openCard(f, "cardEs002");
      await typeAndEscape(f, two, "Escape card two w");
      await sleep(undoAfter);
      f.stub.dispatch(f.stub.document.body, "keydown", { key: "z", metaKey: true });
      assert.equal(r.stored.cardEs002, "Escape card two", "undone");
      await sleep(WAIT);
      await settleEdit(f.stub);
      publish(f, r);
      await show(f);
      assert.equal(shownText(two), "Escape card two", "the card shows the reverted text");
      const writesBefore = r.writes.length;
      await openCard(f, "cardEs001");
      await sleep(WAIT);
      await settleEdit(f.stub);
      assert.deepEqual(r.writes.slice(writesBefore).filter(([uid]) => uid === "cardEs002"), [], "no write to the first card's block");
      assert.equal(r.stored.cardEs002, "Escape card two", "the undo stays");
      assert.equal(shownText(two), "Escape card two");
    } finally {
      f.view.dispose();
      f.restore();
    }
  });
}

test("Fix L3 F-L3-1: the exit leaves Roam with no focused block from the closed editor, and its typed text saved once", async () => {
  const r = roamFocus({ cardEs001: "Escape card one", cardEs002: "Escape card two" }, { saveOnBlurMs: 10_000 });
  const f = mount({ cards, host: r.host });
  r.listen(f.stub.document);
  try {
    await show(f);
    const two = await openCard(f, "cardEs002");
    assert.equal(r.focused?.uid, "cardEs002");
    await typeAndEscape(f, two, "Escape card two w");
    assert.equal(r.focused, null, "Roam's focus is released at exit");
    await sleep(WAIT);
    await settleEdit(f.stub);
    assert.deepEqual(r.writes, [["cardEs002", "Escape card two w"]], "Roam's own save, and no second write from Plexus");
  } finally {
    f.view.dispose();
    f.restore();
  }
});

test("Fix L3 F-L3-1: a Roam block focused outside the card (the main page) is never unfocused by the exit", async () => {
  const r = roamFocus({ cardEs001: "Escape card one", cardEs002: "Escape card two", mainBlk01: "Main" });
  const f = mount({ cards, host: r.host });
  r.listen(f.stub.document);
  try {
    await show(f);
    const two = await openCard(f, "cardEs002");
    // The user moved Roam's focus to a block on the page before the card editor closed.
    r.focused = { uid: "mainBlk01", win: "MAIN-body-outline-page0002" };
    r.local.mainBlk01 = "Main typed";
    await typeAndEscape(f, two, "Escape card two w");
    assert.deepEqual(r.focused, { uid: "mainBlk01", win: "MAIN-body-outline-page0002" }, "that focus stays");
    assert.equal(r.stored.mainBlk01, "Main", "nothing written to it");
  } finally {
    f.view.dispose();
    f.restore();
  }
});
