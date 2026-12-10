// R7 A1-a: the Delete board dialog. It says what goes (cards, sections, arrows, boards inside, then the block total),
// what stays (a pointer card's page or block), what breaks (references from outside, with Show) and what else shows
// the board. Cancel has the focus. A small board deletes on one click; anything larger is held: the button fills while
// pressed and a release before HOLD_MS cancels. Enter never deletes; holding Space or Enter on the focused button does.
// Lives in the Atlas piece: its classes are spelled only here, so its rules load with the piece.
import { HOLD_MS, SHOW_MAX, deleteLines, plural } from "../model/board-delete.js";
import { hostTone, markFloat } from "./float-surface.js";

export function createDeleteDialog({
  doc = globalThis.document,
  win = doc?.defaultView || globalThis.window,
  mount = null,
  plan: plan0,
  motion = true,
  later = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  onConfirm = async () => {},
  onClose = () => {},
} = {}) {
  const offs = [];
  const el = (tag, cls, parent, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const on = (node, type, fn, capture = false) => {
    node.addEventListener(type, fn, capture);
    offs.push(() => node.removeEventListener(type, fn, capture));
  };

  let plan = plan0;
  let name = plan?.title || "Untitled board";
  let hold = Boolean(plan?.hold);
  const root = el("div", "pxd-atlas-del pxd-tokens");
  const tone = hostTone(doc, win);
  if (tone) root.classList.add(`pxd-tokens--${tone}`);
  if (!motion) root.classList.add("pxd-atlas-del--still");
  root.setAttribute("role", "alertdialog");
  markFloat(root, { modal: true });
  root.setAttribute("aria-label", `Delete ${name}`);
  root.tabIndex = -1;
  const box = el("div", "pxd-atlas-del__box", root);
  const title = el("div", "pxd-atlas-del__title", box, `Delete "${name}"?`);
  title.id = `pxd-atlas-del-title-${Math.random().toString(36).slice(2, 8)}`;
  root.setAttribute("aria-labelledby", title.id);
  // R7 A3: the line that says the board changed while the dialog was open. Its own line under the title, so a press
  // (which clears the hint) never moves the button out from under the pointer.
  const noteEl = el("p", "pxd-atlas-del__note", box, "");
  noteEl.setAttribute("aria-live", "polite");
  noteEl.style.display = "none";
  const body = el("div", "pxd-atlas-del__lines", box);
  let showBtn = null;
  let showList = null;
  const hint = el("p", "pxd-atlas-del__hint", box, "");
  hint.setAttribute("aria-live", "polite");
  const actions = el("div", "pxd-atlas-del__actions", box);
  const cancelBtn = el("button", "pxd-atlas-del__btn", actions, "Cancel");
  cancelBtn.type = "button";
  const goBtn = el("button", "pxd-atlas-del__btn pxd-atlas-del__btn--danger", actions);
  goBtn.type = "button";
  const fill = el("span", "pxd-atlas-del__fill", goBtn);
  fill.setAttribute("aria-hidden", "true");
  const label = el("span", "pxd-atlas-del__label", goBtn, "");
  // The lines and the button for the plan shown (again after a fresh read found the board changed: R7 A3).
  const draw = () => {
    name = plan?.title || "Untitled board";
    hold = Boolean(plan?.hold);
    title.textContent = `Delete "${name}"?`;
    root.setAttribute("aria-label", `Delete ${name}`);
    body.replaceChildren();
    showList?.remove();
    showList = null;
    showBtn = null;
    for (const line of deleteLines(plan)) {
      const p = el("p", `pxd-atlas-del__line pxd-atlas-del__line--${line.key}`, body, line.text);
      p.dataset.key = line.key;
      if (line.key === "refs") {
        showBtn = el("button", "pxd-atlas-del__show", p, "Show");
        showBtn.type = "button";
        showBtn.setAttribute("aria-expanded", "false");
      }
    }
    goBtn.classList.toggle("pxd-atlas-del__btn--hold", hold);
    label.textContent = hold ? `Hold to delete ${plural(Number(plan?.summary?.blocks) || 0, "block")}` : "Delete";
    if (hold) goBtn.setAttribute("aria-description", `Press and hold for ${HOLD_MS / 1000} second`);
    else goBtn.removeAttribute?.("aria-description");
  };
  draw();

  let closed = false;
  let phase = "ready"; // ready, holding, deleting
  let holdOff = null;
  let holdKey = null;

  const close = () => {
    if (closed) return;
    closed = true;
    if (holdOff) { holdOff(); holdOff = null; }
    for (const off of offs.splice(0)) {
      try { off(); } catch { /* gone */ }
    }
    try { root.remove(); } catch { /* gone */ }
    onClose();
  };
  const cancel = () => { if (phase !== "deleting") close(); };

  const confirm = () => {
    if (closed || phase === "deleting") return;
    phase = "deleting";
    root.classList.add("pxd-atlas-del--busy");
    goBtn.disabled = true;
    cancelBtn.disabled = true;
    label.textContent = "Deleting…";
    Promise.resolve()
      .then(() => onConfirm())
      .catch(() => {})
      .then((res) => { if (res !== "changed") close(); });
  };
  // R7 A3: the board changed while the dialog was open: the new numbers in place, one line saying so, and the confirm
  // (the hold, when the new plan needs one) starts over.
  const update = (next, text = "") => {
    if (closed || !next) return;
    if (holdOff) { holdOff(); holdOff = null; }
    holdKey = null;
    plan = next;
    phase = "ready";
    root.classList.remove("pxd-atlas-del--busy");
    goBtn.classList.remove("pxd-atlas-del__btn--holding");
    goBtn.disabled = false;
    cancelBtn.disabled = false;
    draw();
    hint.textContent = "";
    noteEl.textContent = text;
    noteEl.style.display = text ? "" : "none";
  };

  const startHold = () => {
    if (!hold || phase !== "ready" || closed) return;
    phase = "holding";
    hint.textContent = "";
    goBtn.classList.add("pxd-atlas-del__btn--holding");
    holdOff = later(() => {
      holdOff = null;
      if (phase !== "holding") return;
      phase = "ready";
      goBtn.classList.remove("pxd-atlas-del__btn--holding");
      confirm();
    }, HOLD_MS);
  };
  const releaseHold = () => {
    if (phase !== "holding") return;
    phase = "ready";
    holdKey = null;
    if (holdOff) { holdOff(); holdOff = null; }
    goBtn.classList.remove("pxd-atlas-del__btn--holding");
    hint.textContent = "Released early. Hold until the button fills.";
  };

  const showRefs = () => {
    if (!showBtn) return;
    if (showList) {
      showList.remove();
      showList = null;
      showBtn.textContent = "Show";
      showBtn.setAttribute("aria-expanded", "false");
      return;
    }
    showList = el("ul", "pxd-atlas-del__refs");
    // R7 A6: the blocks elsewhere that link in (they are what the delete changes), with the page each is on.
    for (const r of (plan?.refs?.referrers || []).slice(0, SHOW_MAX)) {
      const li = el("li", "pxd-atlas-del__ref", showList);
      el("span", "pxd-atlas-del__ref-text", li, String(r.string || "").split("\n")[0].slice(0, 120) || "(empty block)");
      el("span", "pxd-atlas-del__ref-page", li, r.page ? `on ${r.page}` : "in a block");
    }
    const more = (plan?.refs?.referrers?.length || 0) - SHOW_MAX;
    if (more > 0) el("li", "pxd-atlas-del__ref pxd-atlas-del__ref--more", showList, `and ${more} more`);
    showBtn.parentElement.after(showList);
    showBtn.textContent = "Hide";
    showBtn.setAttribute("aria-expanded", "true");
  };

  on(cancelBtn, "click", cancel);
  on(goBtn, "click", (ev) => {
    ev.preventDefault?.();
    if (!hold) confirm();
  });
  on(goBtn, "pointerdown", (ev) => {
    if (ev.button != null && ev.button !== 0) return;
    startHold();
  });
  for (const type of ["pointerup", "pointerleave", "pointercancel"]) on(goBtn, type, releaseHold);
  // R7 A3: a hold never outlives the user's attention: the button losing focus, the window losing focus, or the tab
  // being hidden lets it go (a keyup there would never reach the dialog).
  on(goBtn, "blur", releaseHold);
  if (win) on(win, "blur", releaseHold);
  on(doc, "visibilitychange", () => { if (doc.visibilityState === "hidden" || doc.hidden === true) releaseHold(); });
  on(body, "click", (ev) => {
    if (!showBtn || !ev.target?.closest?.(".pxd-atlas-del__show")) return;
    ev.preventDefault?.();
    showRefs();
  });
  on(root, "keydown", (event) => {
    event.stopPropagation?.();
    const key = event.key;
    if (key === "Escape") {
      event.preventDefault?.();
      cancel();
      return;
    }
    if ((key === "Enter" || key === " ") && event.target === goBtn) {
      // Enter never deletes; a held Space or Enter does on a board that needs the hold.
      if (key === "Enter" || hold) event.preventDefault?.();
      if (hold && !event.repeat && phase === "ready") {
        holdKey = key;
        startHold();
      }
    }
  });
  on(root, "keyup", (event) => {
    event.stopPropagation?.();
    if (holdKey && event.key === holdKey) releaseHold();
  });
  // Esc anywhere while the dialog is open is the dialog's (capture: before a board or the Atlas behind it).
  if (win) {
    on(win, "keydown", (event) => {
      if (event.key !== "Escape" || closed) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      cancel();
    }, true);
  }
  // A press on the backdrop cancels; a press on the box's own background keeps focus where it is.
  on(root, "mousedown", (event) => {
    if (!event.target?.closest?.("button")) event.preventDefault?.();
  });
  on(root, "click", (event) => { if (event.target === root) cancel(); });
  (mount || doc.body).append(root);
  try { cancelBtn.focus?.({ preventScroll: true }); } catch { cancelBtn.focus?.(); }

  return {
    root,
    isOpen: () => !closed,
    phase: () => phase,
    holding: () => phase === "holding",
    // For tests and the live harness: the buttons.
    cancelButton: cancelBtn,
    deleteButton: goBtn,
    update,
    close,
  };
}
