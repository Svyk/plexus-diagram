// Convert all, the dialog (docs/spec-plexus-atlas.md section 9 steps 2, 4 and 5). It opens while the plan is read,
// shows the counts, the writes and the time it will take, then becomes the progress display with Stop, then the
// result. Lives in the Atlas piece: its classes are spelled only here, so its rules load with the piece.
import { convertSummary, describeSeconds } from "../model/convert-run.js";
import { markFloat } from "./float-surface.js";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function createConvertDialog({ doc = globalThis.document, mount = null, onConvert = () => {}, onStop = () => {}, onClose = () => {} } = {}) {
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

  const root = el("div", "pxd-atlas-convert pxd-tokens");
  root.setAttribute("role", "dialog");
  markFloat(root, { modal: true });
  root.setAttribute("aria-label", "Convert Roam diagrams to Plexus boards");
  // The last place focus can rest in the dialog while no control takes it (Stopping: Stop is disabled).
  root.tabIndex = -1;
  const box = el("div", "pxd-atlas-convert__box", root);
  el("div", "pxd-atlas-convert__title", box, "Convert Roam diagrams to Plexus boards");
  const body = el("div", "pxd-atlas-convert__body", box);
  const lines = el("div", "pxd-atlas-convert__lines", body);
  const bar = el("div", "pxd-atlas-convert__bar", body);
  const fill = el("div", "pxd-atlas-convert__fill", bar);
  bar.style.display = "none";
  const actions = el("div", "pxd-atlas-convert__actions", box);
  const cancelBtn = el("button", "pxd-atlas-convert__btn", actions, "Cancel");
  cancelBtn.type = "button";
  const goBtn = el("button", "pxd-atlas-convert__btn pxd-atlas-convert__btn--primary", actions, "Convert");
  goBtn.type = "button";
  goBtn.disabled = true;

  let phase = "plan"; // plan, ready, running, stopping, done
  let closed = false;
  const setLines = (texts) => {
    lines.replaceChildren();
    for (const t of texts.filter(Boolean)) el("p", "pxd-atlas-convert__line", lines, t);
  };
  setLines(["Reading the diagrams…"]);

  // Focus stays on a visible control inside the dialog while it is open, so its keys never reach what is behind it.
  const usable = (btn) => btn.style.display !== "none" && !btn.disabled;
  const keepFocus = () => {
    if (closed) return;
    const active = doc.activeElement;
    if ((active === goBtn || active === cancelBtn) && usable(active)) return;
    const next = [goBtn, cancelBtn].find(usable) || root;
    try { next.focus?.(); } catch { /* focus */ }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    for (const off of offs.splice(0)) {
      try { off(); } catch { /* gone */ }
    }
    try { root.remove(); } catch { /* gone */ }
    onClose();
  };

  on(cancelBtn, "click", () => {
    if (phase === "running") {
      phase = "stopping";
      cancelBtn.disabled = true;
      cancelBtn.textContent = "Stopping…";
      keepFocus();
      onStop();
      return;
    }
    if (phase === "stopping") return;
    close();
  });
  on(goBtn, "click", () => {
    if (phase !== "ready") return;
    phase = "running";
    goBtn.style.display = "none";
    cancelBtn.textContent = "Stop";
    bar.style.display = "";
    keepFocus();
    onConvert();
  });
  on(root, "keydown", (event) => {
    event.stopPropagation?.();
    if (event.key === "Escape" && (phase === "plan" || phase === "ready" || phase === "done")) {
      event.preventDefault?.();
      close();
    }
  });
  // Esc anywhere while the dialog is open is the dialog's (capture: before a board or the Atlas behind it).
  const win = doc.defaultView || globalThis.window;
  if (win) {
    on(win, "keydown", (event) => {
      if (event.key !== "Escape" || !(phase === "plan" || phase === "ready" || phase === "done")) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      close();
    }, true);
  }
  // A press on the dialog's own background keeps focus where it is.
  on(root, "mousedown", (event) => {
    if (!event.target?.closest?.("button")) event.preventDefault?.();
  });
  (mount || doc.body).append(root);
  keepFocus();

  return {
    root,
    phase: () => phase,
    isOpen: () => !closed,
    setPlan(plan) {
      if (closed) return;
      const s = convertSummary(plan);
      if (!s.count) {
        phase = "done";
        setLines([
          "Every diagram is already a Plexus board.",
          s.restored ? `${plural(s.restored, "diagram")} restored to Roam's diagram ${s.restored === 1 ? "stays" : "stay"} as ${s.restored === 1 ? "it is" : "they are"}.` : "",
        ]);
        cancelBtn.textContent = "Close";
        goBtn.style.display = "none";
        keepFocus();
        return;
      }
      phase = "ready";
      goBtn.disabled = false;
      setLines([
        `${plural(s.count, "diagram")}: ${s.shapes} with Roam shapes, ${s.empty} empty.`,
        `${plural(s.writes, "write")} to the graph, ${describeSeconds(s.seconds)}.`,
        s.restored ? `Skipped: ${plural(s.restored, "diagram")} restored to Roam's diagram on purpose.` : "",
        s.unreadable ? `Skipped: ${plural(s.unreadable, "diagram")} that could not be read.` : "",
        "Roam's own diagram data is not touched. Restore native diagram still works on each board.",
      ]);
      try { goBtn.focus?.(); } catch { /* focus */ }
    },
    progress({ index = 0, total = 0 } = {}) {
      if (closed || (phase !== "running" && phase !== "stopping")) return;
      const n = Math.min(index + 1, total);
      setLines([phase === "stopping" ? `Stopping after ${n} of ${total}…` : `Converting ${n} of ${total}`]);
      fill.style.width = `${total ? Math.round((index / total) * 100) : 0}%`;
    },
    finish({ converted = [], failed = [], left = [], skipped = 0 } = {}) {
      if (closed) return;
      phase = "done";
      fill.style.width = "100%";
      setLines([
        `Converted ${plural(converted.length, "diagram")}.`,
        left.length ? `Stopped: ${plural(left.length, "diagram")} left as ${left.length === 1 ? "it was" : "they were"}.` : "",
        skipped ? `Skipped ${plural(skipped, "diagram")}.` : "",
        failed.length ? `${plural(failed.length, "diagram")} failed and ${failed.length === 1 ? "stays" : "stay"} as ${failed.length === 1 ? "it was" : "they were"}.` : "",
      ]);
      cancelBtn.disabled = false;
      cancelBtn.textContent = "Close";
      keepFocus();
    },
    fail(message) {
      if (closed) return;
      phase = "done";
      setLines([String(message || "Convert all could not start.")]);
      cancelBtn.disabled = false;
      cancelBtn.textContent = "Close";
      goBtn.style.display = "none";
      keepFocus();
    },
    close,
  };
}
