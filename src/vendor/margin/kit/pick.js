// Pick mode: the user clicks anchors to link them to one note. The host
// calls offer(anchorId) when an anchor is clicked. A small bar says what to
// do; Enter (on the focused Done button) or Done finishes, Escape cancels.
// The only global key listener is Escape, and only while pick mode is on.

import { button, checkMount, listenerBag, make, stopKeys } from "./dom.js";
import { applyTheme, resolveTheme } from "./theme.js";

const HELP = "Click highlights to link this note. Enter or Done to finish, Escape to cancel.";

export function createPick({
  root,
  owner,
  theme,
  barParent,
  isLinked,
  describe,
  onFinish,
  onCancel,
  onChange,
} = {}) {
  const allowed = checkMount(root, owner);
  if (!allowed.ok) return allowed;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const bag = listenerBag();
  let offEscape = null;

  const dock = make(doc, "div", { className: "mgn-root mgn-pick-dock" });
  const bar = make(doc, "div", { className: "mgn-pick-bar", attrs: { role: "group", "aria-label": "Pick mode" } });
  const text = make(doc, "span", { className: "mgn-pick-bar__text", text: HELP });
  const count = make(doc, "span", { className: "mgn-pick-bar__count" });
  const done = button(doc, "mgn-pick-bar__done", "Done: link the picked highlights", "Done");
  const stop = button(doc, "mgn-pick-bar__cancel", "Cancel pick mode", "Cancel");
  bar.append(text, count, done, stop);
  bar.hidden = true;
  const live = make(doc, "div", { className: "mgn-sr", attrs: { role: "status", "aria-live": "polite" } });
  dock.append(bar, live);
  applyTheme(dock, resolveTheme(root, theme));
  const parent = barParent || root;
  parent.insertBefore(dock, parent.firstChild || null);

  const state = { active: false, noteId: null, picks: [] };
  let returnTo = null;

  const announce = (message) => {
    live.textContent = "";
    live.textContent = message;
  };
  const emit = () => onChange?.({ active: state.active, noteId: state.noteId, picks: [...state.picks] });
  const nameOf = (anchorId) => (describe && describe(anchorId)) || "highlight";
  const renderCount = () => {
    const n = state.picks.length;
    count.textContent = n ? `${n} picked` : "";
  };

  const end = () => {
    state.active = false;
    state.picks = [];
    bar.hidden = true;
    dock.classList.remove("mgn-pick-dock--on");
    offEscape?.();
    offEscape = null;
    const target = returnTo;
    returnTo = null;
    if (target && target.isConnected && target.focus && bar.contains(doc.activeElement)) target.focus({ preventScroll: true });
  };

  const api = {
    ok: true,
    element: dock,
    get active() { return state.active; },
    get noteId() { return state.noteId; },
    get picks() { return [...state.picks]; },
    stateOf(anchorId) {
      if (!state.active) return null;
      if (state.picks.includes(anchorId)) return "picked";
      if (isLinked?.(state.noteId, anchorId)) return "linked";
      return null;
    },
    start(noteId) {
      if (noteId == null) return { ok: false, reason: "no-note" };
      if (state.active) api.cancel();
      const focused = doc.activeElement;
      returnTo = focused && focused !== doc.body ? focused : null;
      state.active = true;
      state.noteId = noteId;
      state.picks = [];
      bar.hidden = false;
      dock.classList.add("mgn-pick-dock--on");
      renderCount();
      offEscape = bag.on(win, "keydown", (e) => {
        if (e.key !== "Escape") return;
        if (e.target?.closest?.(".mgn-editor")) return;
        e.preventDefault();
        e.stopPropagation();
        api.cancel();
      }, true);
      done.focus({ preventScroll: true });
      announce(`Pick mode. ${HELP}`);
      emit();
      return { ok: true };
    },
    offer(anchorId) {
      if (!state.active) return { ok: false, reason: "inactive" };
      if (anchorId == null) return { ok: false, reason: "no-anchor" };
      if (isLinked?.(state.noteId, anchorId)) {
        announce(`Already linked: ${nameOf(anchorId)}.`);
        done.focus({ preventScroll: true });
        return { ok: false, reason: "linked" };
      }
      const at = state.picks.indexOf(anchorId);
      if (at >= 0) state.picks.splice(at, 1);
      else state.picks.push(anchorId);
      renderCount();
      announce(at >= 0 ? `Removed ${nameOf(anchorId)}.` : `Picked ${nameOf(anchorId)}. ${state.picks.length} picked.`);
      done.focus({ preventScroll: true });
      emit();
      return { ok: true, picked: at < 0 };
    },
    finish() {
      if (!state.active) return { ok: false, reason: "inactive" };
      const noteId = state.noteId;
      const picks = [...state.picks];
      end();
      announce(picks.length ? `Linked ${picks.length}.` : "Nothing picked.");
      emit();
      onFinish?.(noteId, picks);
      return { ok: true, noteId, picks };
    },
    cancel() {
      if (!state.active) return { ok: false, reason: "inactive" };
      const noteId = state.noteId;
      end();
      announce("Pick mode cancelled.");
      emit();
      onCancel?.(noteId);
      return { ok: true, noteId };
    },
    refreshTheme(explicit) {
      applyTheme(dock, resolveTheme(root, explicit ?? theme));
    },
    destroy() {
      if (state.active) end();
      bag.clear();
      dock.remove();
    },
  };

  bag.on(done, "click", (e) => { e.stopPropagation(); api.finish(); });
  bag.on(stop, "click", (e) => { e.stopPropagation(); api.cancel(); });
  for (const type of ["pointerdown", "mousedown"]) bag.on(dock, type, (e) => e.stopPropagation());
  stopKeys(bag, dock);
  return api;
}
