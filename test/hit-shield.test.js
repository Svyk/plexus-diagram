// P5-A. The hit shield: a fixed layer at the top of the page during a wheel burst or a moved drag, so Chrome's
// per-event and hover hit tests stop at one element instead of walking the Roam page (12-15 ms on the PhD page).
import assert from "node:assert/strict";
import test from "node:test";

import { activeTextFieldInside, createHitShield, SHIELD_CLASS } from "../src/view/hit-shield.js";

const fakeEl = (doc, tag) => {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(), className: "", style: { cssText: "" }, attrs: {}, parentElement: null, children: [],
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { listeners.set(type, fn); },
    fire(type, event = {}) { return listeners.get(type)?.({ preventDefault() {}, stopPropagation() {}, ...event }); },
    append(child) { child.parentElement = this; this.children.push(child); },
    remove() { const p = this.parentElement; if (!p) return; p.children = p.children.filter((c) => c !== this); this.parentElement = null; },
    getBoundingClientRect() { return this.rect || { left: 0, top: 0, right: 0, bottom: 0 }; },
  };
  return el;
};
const setup = ({ rect = { left: 100, top: -50, right: 700, bottom: 500 }, pane = { left: 0, top: 40, right: 1000, bottom: 800 }, fullscreen = null } = {}) => {
  const doc = { fullscreenElement: fullscreen, defaultView: null, pressed: [] };
  doc.createElement = (tag) => fakeEl(doc, tag);
  doc.body = fakeEl(doc, "body");
  doc.documentElement = fakeEl(doc, "html");
  const scroller = fakeEl(doc, "div"); scroller.rect = pane; scroller.overflow = "auto"; scroller.parentElement = doc.body;
  const root = fakeEl(doc, "div"); root.rect = rect; root.parentElement = scroller;
  doc.defaultView = { innerWidth: 1200, innerHeight: 900, getComputedStyle: (n) => ({ overflowX: n.overflow || "visible", overflowY: n.overflow || "visible" }) };
  doc.elementFromPoint = () => root;
  const timers = [];
  const later = (fn) => { const t = { fn, live: true }; timers.push(t); return () => { t.live = false; }; };
  return { doc, root, timers, later };
};

test("the shield covers the board's visible rect at the top of the page and goes away on drop", () => {
  const { doc, root, later } = setup();
  const shield = createHitShield({ doc, root, later, onWheel: () => true });
  assert.equal(shield.raise(), true);
  const el = shield.element();
  assert.equal(el.className, SHIELD_CLASS);
  assert.equal(el.attrs["aria-hidden"], "true");
  assert.equal(doc.body.children.includes(el), true);
  // clipped to the scroll pane's top (40), not the root's (-50)
  assert.match(el.style.cssText, /position:fixed;left:100px;top:40px;width:600px;height:460px;z-index:2147483646/);
  assert.equal(shield.raise(), true, "raising again keeps the same layer");
  assert.equal(doc.body.children.length, 1);
  shield.drop();
  assert.equal(shield.isUp(), false);
  assert.equal(doc.body.children.length, 0);
});

test("the kill switch and fullscreen keep the shield down", () => {
  const off = setup();
  assert.equal(createHitShield({ ...off, enabled: () => false }).raise(), false);
  assert.equal(off.doc.body.children.length, 0);
  const fs = setup({ fullscreen: {} });
  assert.equal(createHitShield({ ...fs }).raise(), false);
  const hidden = setup({ rect: { left: 0, top: 900, right: 600, bottom: 1400 } });
  assert.equal(createHitShield({ ...hidden }).raise(), false, "a board scrolled out of the pane gets no shield");
});

test("wheel events on the shield go to the board; one it does not take drops the shield", () => {
  const { doc, root, later } = setup();
  let take = true;
  const seen = [];
  const shield = createHitShield({ doc, root, later, onWheel: (e) => { seen.push(e.deltaY); return take; } });
  shield.raise();
  shield.element().fire("wheel", { deltaY: 30 });
  assert.equal(shield.isUp(), true);
  take = false;
  shield.element().fire("wheel", { deltaY: 40 });
  assert.deepEqual(seen, [30, 40]);
  assert.equal(shield.isUp(), false);
});

test("a pointer move drops the shield, and a press is handed to the element under it", () => {
  const { doc, root, later } = setup();
  const pressed = [];
  const shield = createHitShield({ doc, root, later, onPress: (target, e) => pressed.push([target, e.clientX]) });
  shield.raise();
  shield.element().fire("pointermove");
  assert.equal(shield.isUp(), false);
  shield.raise();
  shield.element().fire("pointerdown", { clientX: 210, clientY: 120 });
  assert.equal(shield.isUp(), false);
  assert.deepEqual(pressed, [[root, 210]]);
});

test("a shield nobody drops goes away on its own", () => {
  const { doc, root, timers, later } = setup();
  const shield = createHitShield({ doc, root, later });
  shield.raise();
  const live = timers.filter((t) => t.live);
  assert.equal(live.length, 1);
  live[0].fn();
  assert.equal(shield.isUp(), false);
});

// verify 3.28: a drag raises the shield on every move (onDocMove) and each move landed on the shield and dropped it,
// so every drag move rebuilt the shield (ancestor style reads + append): C. botulinum drag p95 63 ms vs 9-13 ms.
test("a move with a button held (a drag) keeps the shield up; a plain move still drops it", () => {
  const { doc, root, later } = setup();
  const shield = createHitShield({ doc, root, later });
  shield.raise();
  shield.element().fire("pointermove", { buttons: 1 });
  assert.equal(shield.isUp(), true, "a drag move keeps it");
  shield.element().fire("pointermove", { buttons: 0 });
  assert.equal(shield.isUp(), false, "a hover move drops it");
});

// Rail clicks (2026-12-05): the real pointerdown lands on the shield, which the press removes, so the browser never
// sends the click to the chrome button under it. The shield delivers that click on release, once.
const chromeSetup = () => {
  const s = setup();
  const docListeners = new Map();
  s.doc.addEventListener = (type, fn) => { if (!docListeners.has(type)) docListeners.set(type, new Set()); docListeners.get(type).add(fn); };
  s.doc.removeEventListener = (type, fn) => { docListeners.get(type)?.delete(fn); };
  s.docFire = (type, event) => { for (const fn of [...(docListeners.get(type) || [])]) fn(event); };
  s.docCount = (type) => docListeners.get(type)?.size || 0;
  const mkNode = (cls, parent, tag = "div") => {
    const own = new Map();
    const node = {
      tagName: tag.toUpperCase(), cls, parent, isConnected: true, clicks: 0,
      matches(sel) {
        return sel.split(",").some((part) => {
          const p = part.trim();
          if (p === ".pxd-chrome") return cls.split(" ").includes("pxd-chrome");
          if (p.startsWith(".pxd-chrome ")) {
            const leaf = p.slice(".pxd-chrome ".length);
            let inChrome = false;
            for (let a = parent; a; a = a.parent) if (a.cls?.split(" ").includes("pxd-chrome")) inChrome = true;
            if (!inChrome) return false;
            if (leaf === "button") return tag === "button";
            if (leaf === "a") return tag === "a";
            return false;
          }
          return false;
        });
      },
      closest(sel) { for (let n = node; n; n = n.parent) if (n.matches?.(sel)) return n; return null; },
      contains(other) { for (let n = other; n; n = n.parent) if (n === node) return true; return false; },
      addEventListener(type, fn) { if (!own.has(type)) own.set(type, new Set()); own.get(type).add(fn); },
      removeEventListener(type, fn) { own.get(type)?.delete(fn); },
      listenerCount: (type) => own.get(type)?.size || 0,
      fireClick() { for (const fn of [...(own.get("click") || [])]) fn({ type: "click" }); },
      click() { node.clicks += 1; node.fireClick(); },
    };
    return node;
  };
  const rail = mkNode("pxd-rail pxd-chrome", null);
  const btn = mkNode("pxd-rail__btn", rail, "button");
  const icon = mkNode("pxd-icon", btn, "svg");
  const canvas = mkNode("pxd-viewport", null);
  return { ...s, rail, btn, icon, canvas };
};

test("a chrome button pressed through the shield is clicked once on release", () => {
  const s = chromeSetup();
  const pressed = [];
  const shield = createHitShield({ doc: s.doc, root: s.root, later: s.later, onPress: (t) => pressed.push(t) });
  s.doc.elementFromPoint = () => s.icon;
  shield.raise();
  shield.element().fire("pointerdown", { clientX: 1360, clientY: 30 });
  assert.equal(shield.isUp(), false);
  assert.deepEqual(pressed, [s.icon], "the press still reaches the element under the shield");
  assert.equal(s.btn.clicks, 0, "no click before the release");
  s.docFire("pointerup", { clientX: 1361, clientY: 31 });
  assert.equal(s.btn.clicks, 0, "the click waits for the release's own click to have its turn");
  for (const t of s.timers.filter((x) => x.live)) { t.live = false; t.fn(); }
  assert.equal(s.btn.clicks, 1);
  assert.equal(s.docCount("pointerup"), 0, "the release listener is gone");
  assert.equal(s.btn.listenerCount("click"), 0, "the click probe is gone");
  s.docFire("pointerup", { clientX: 1361, clientY: 31 });
  for (const t of s.timers.filter((x) => x.live)) { t.live = false; t.fn(); }
  assert.equal(s.btn.clicks, 1, "a later release clicks nothing");
});

test("a native click that does reach the chrome button is not doubled", () => {
  const s = chromeSetup();
  const shield = createHitShield({ doc: s.doc, root: s.root, later: s.later });
  s.doc.elementFromPoint = () => s.btn;
  shield.raise();
  shield.element().fire("pointerdown", { clientX: 1360, clientY: 30 });
  s.docFire("pointerup", { clientX: 1360, clientY: 30 });
  s.btn.fireClick();
  for (const t of s.timers.filter((x) => x.live)) { t.live = false; t.fn(); }
  assert.equal(s.btn.clicks, 0, "the browser's own click was the only one");
});

test("a release dragged off the chrome button, or a canvas press, clicks nothing", () => {
  const s = chromeSetup();
  const shield = createHitShield({ doc: s.doc, root: s.root, later: s.later });
  s.doc.elementFromPoint = () => s.btn;
  shield.raise();
  shield.element().fire("pointerdown", { clientX: 1360, clientY: 30 });
  s.doc.elementFromPoint = () => s.canvas;
  s.docFire("pointerup", { clientX: 1200, clientY: 300 });
  for (const t of s.timers.filter((x) => x.live)) { t.live = false; t.fn(); }
  assert.equal(s.btn.clicks, 0);
  s.doc.elementFromPoint = () => s.canvas;
  shield.raise();
  shield.element().fire("pointerdown", { clientX: 400, clientY: 300 });
  assert.equal(s.docCount("pointerup"), 0, "a canvas press arms no release listener");
  // A release that never comes is cleaned up by the safety timer.
  s.doc.elementFromPoint = () => s.btn;
  shield.raise();
  shield.element().fire("pointerdown", { clientX: 1360, clientY: 30 });
  assert.equal(s.docCount("pointerup"), 1);
  for (const t of s.timers.filter((x) => x.live)) { t.live = false; t.fn(); }
  assert.equal(s.docCount("pointerup"), 0);
  assert.equal(s.btn.listenerCount("click"), 0);
  assert.equal(s.btn.clicks, 0);
});

// Caret vs shield (2026-12-06): a shield over a focused field hides it from Roam Caret's elementFromPoint probe.
const focusSetup = () => {
  const s = setup();
  const inside = new Set();
  s.root.contains = (node) => inside.has(node);
  const field = (tag, attrs = {}) => {
    const el = fakeEl(s.doc, tag);
    el.getAttribute = (k) => (k in attrs ? attrs[k] : null);
    return el;
  };
  return { ...s, inside, field };
};

test("a focused text field inside the board keeps the shield down and drops one that is up", () => {
  const s = focusSetup();
  const shield = createHitShield({ doc: s.doc, root: s.root, later: s.later });
  const fields = [s.field("textarea"), s.field("input"), s.field("div", { contenteditable: "true" }), Object.assign(s.field("span"), { isContentEditable: true })];
  for (const f of fields) {
    s.doc.activeElement = null;
    assert.equal(shield.raise(), true);
    s.inside.add(f);
    s.doc.activeElement = f;
    assert.equal(activeTextFieldInside(s.doc, s.root), true, f.tagName);
    assert.equal(shield.raise(), false, `${f.tagName} focused: no shield`);
    assert.equal(shield.isUp(), false, "the raised shield is dropped");
    assert.equal(s.doc.body.children.length, 0);
  }
});

test("a shield move while a field inside the board has focus drops it, even with a button held", () => {
  const s = focusSetup();
  let swept = 0;
  const shield = createHitShield({ doc: s.doc, root: s.root, later: s.later, onSweep: () => { swept += 1; return true; } });
  shield.raise();
  const ta = s.field("textarea");
  s.inside.add(ta);
  s.doc.activeElement = ta;
  shield.element().fire("pointermove", { buttons: 1 });
  assert.equal(shield.isUp(), false);
  assert.equal(swept, 0, "no sweep runs");
});

test("a focused field outside the board, or a focused non-text element inside it, still raises", () => {
  const s = focusSetup();
  const shield = createHitShield({ doc: s.doc, root: s.root, later: s.later });
  s.doc.activeElement = s.field("textarea");
  assert.equal(shield.raise(), true, "Roam's own editor outside the board");
  shield.drop();
  const btn = s.field("button");
  s.inside.add(btn);
  s.doc.activeElement = btn;
  assert.equal(shield.raise(), true, "a focused button on the board");
  shield.drop();
  s.doc.activeElement = s.root;
  assert.equal(shield.raise(), true, "the focused board root");
  // A root with no contains (a bare stub) never counts a field as inside.
  const bare = setup();
  bare.doc.activeElement = fakeEl(bare.doc, "textarea");
  assert.equal(activeTextFieldInside(bare.doc, bare.root), false);
  assert.equal(createHitShield({ ...bare }).raise(), true);
});
