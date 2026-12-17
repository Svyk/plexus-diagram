// R11 HEP-10: the Pen's live layer. While the Pen is armed a transparent overlay above the board world takes primary
// presses: mouse, trackpad and Apple Pencil (pressure from PointerEvents). Live strokes draw as SVG paths in world
// units under one camera transform, so a camera move rewrites one attribute. Strokes drawn within INK_GROUP_MS of each
// other are one group and one ink item: the group commits after that idle time, on a tool switch, Done or Escape.
// The eraser (toggle, the E key, or a stylus's eraser end) removes live strokes and marks the board's ink items it
// touches; they go in one write on release. Space and the middle button pass through to the board (pan); the wheel
// is never taken. No setPointerCapture (it retargets dblclick): the stroke follows document listeners.
import {
  INK_DEFAULT_WIDTH,
  INK_ERASER_RADIUS,
  INK_GROUP_MS,
  decimate,
  eraserTrail,
  inkColor,
  inkSample,
  inkWidth,
  isPenEraser,
  strokePath,
  strokesHitByEraser,
} from "../model/ink.js";
import { cssColor } from "../model/schema.js";

const SVG_NS = "http://www.w3.org/2000/svg";
// Samples closer than this many screen pixels are dropped while drawing.
const SAMPLE_PX = 0.75;

export function createInkLayer({
  doc = globalThis.document,
  root,
  toWorld,
  toClient,
  onCommit = () => null,
  eraseCandidates = () => [],
  onErase = () => {},
  markErasing = () => {},
  isLocked = () => false,
  onLocked = () => {},
  spaceHeld = () => false,
  // Called before a stroke starts and when the layer arms: the board re-reads its own box there.
  prepare = () => {},
  later = null,
  frame = null,
  now = () => Date.now(),
} = {}) {
  const win = doc?.defaultView || globalThis;
  const schedule = typeof later === "function"
    ? later
    : (fn, ms) => { const id = (win.setTimeout || setTimeout)(fn, ms); return () => (win.clearTimeout || clearTimeout)(id); };
  const raf = typeof frame === "function"
    ? frame
    : (fn) => (typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : (win.setTimeout || setTimeout)(fn, 16));

  const el = doc.createElement("div");
  el.className = "pxd-ink-layer";
  el.setAttribute("aria-hidden", "true");
  el.hidden = true;
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "pxd-ink-layer__svg");
  const g = doc.createElementNS(SVG_NS, "g");
  g.setAttribute("class", "pxd-ink-layer__strokes");
  svg.append(g);
  el.append(svg);
  root?.append?.(el);

  let armed = false;
  let disposed = false;
  let eraser = false;
  let pen = { color: "", width: INK_DEFAULT_WIDTH };
  let group = null; // { color, width, strokes: [{ points, node }] }
  let committing = [];
  let active = null; // { kind: "draw" | "erase", pointerId, stroke?, trail?, hits? }
  let cancelCommit = null;
  let framePending = false;
  let lastCam = "";
  let lastAt = 0;
  let box = { left: 0, top: 0 };
  const offs = [];
  // Layout is read only here (a press, arming), never per pointer move.
  const refreshBox = () => {
    try { prepare(); } catch { /* host */ }
    try {
      const r = el.getBoundingClientRect?.();
      if (r) box = { left: r.left || 0, top: r.top || 0 };
    } catch { /* detached */ }
  };

  const fillOf = (color) => cssColor(color, "line") || "var(--pxd-ink-default, currentColor)";

  const camera = () => {
    const o = toClient({ x: 0, y: 0 });
    const u = toClient({ x: 1, y: 0 });
    const z = (u?.x ?? 1) - (o?.x ?? 0) || 1;
    return { tx: (o?.x ?? 0) - (box.left || 0), ty: (o?.y ?? 0) - (box.top || 0), z };
  };
  const zoom = () => camera().z;

  const paintCamera = () => {
    const c = camera();
    const key = `${c.tx},${c.ty},${c.z}`;
    if (key === lastCam) return;
    lastCam = key;
    g.setAttribute("transform", `translate(${c.tx} ${c.ty}) scale(${c.z})`);
  };

  const paintStroke = (s, width) => {
    s.node.setAttribute("d", strokePath(s.points, width) || "");
  };

  const flush = () => {
    framePending = false;
    if (disposed) return;
    paintCamera();
    if (active?.kind === "draw" && group) paintStroke(active.stroke, group.width);
  };
  const request = () => {
    if (framePending || disposed) return;
    framePending = true;
    raf(flush);
  };

  const clearCommitTimer = () => {
    if (cancelCommit) { try { cancelCommit(); } catch { /* gone */ } }
    cancelCommit = null;
  };

  const syncLayerHidden = () => {
    el.hidden = !armed && !committing.length;
    el.style.pointerEvents = armed ? "" : "none";
  };

  // The group's strokes stay drawn until the write resolves: the card then draws them.
  const commitNow = () => {
    clearCommitTimer();
    const done = group;
    group = null;
    if (!done || !done.strokes.length) return Promise.resolve(null);
    committing.push(done);
    syncLayerHidden();
    const strokes = done.strokes.map((s) => ({ points: s.points }));
    let out;
    try { out = Promise.resolve(onCommit({ strokes, color: done.color, width: done.width })); } catch (err) { out = Promise.reject(err); }
    const drop = () => {
      committing = committing.filter((c) => c !== done);
      syncLayerHidden();
      raf(() => { for (const s of done.strokes) s.node.remove(); });
    };
    return out.then((v) => { drop(); return v; }, () => { drop(); return null; });
  };

  const scheduleCommit = () => {
    clearCommitTimer();
    cancelCommit = schedule(() => { cancelCommit = null; void commitNow(); }, INK_GROUP_MS);
  };

  const sample = (ev) => inkSample(ev, toWorld(ev.clientX || 0, ev.clientY || 0));
  const coalesced = (ev) => {
    try {
      const list = typeof ev.getCoalescedEvents === "function" ? ev.getCoalescedEvents() : null;
      if (list && list.length) return list;
    } catch { /* not supported */ }
    return [ev];
  };

  const eraseAt = (points) => {
    const trail = eraserTrail(points, INK_ERASER_RADIUS / zoom());
    if (!trail.length) return;
    const radius = INK_ERASER_RADIUS / zoom();
    // Live strokes the eraser touches go at once; they were never written.
    if (group?.strokes.length) {
      const hit = new Set(strokesHitByEraser(group.strokes, trail, radius));
      if (hit.size) {
        group.strokes = group.strokes.filter((s, i) => {
          if (hit.has(i)) { s.node.remove(); return false; }
          return true;
        });
        if (!group.strokes.length) { clearCommitTimer(); group = null; }
      }
    }
    let grew = false;
    for (const uid of eraseCandidates(trail, radius) || []) {
      if (!active.hits.has(uid)) { active.hits.add(uid); grew = true; }
    }
    if (grew) markErasing([...active.hits]);
  };

  const onMove = (ev) => {
    if (!active || (ev.pointerId != null && active.pointerId != null && ev.pointerId !== active.pointerId)) return;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    if (active.kind === "erase") {
      const pts = coalesced(ev).map((e) => toWorld(e.clientX || 0, e.clientY || 0));
      const from = active.trail[active.trail.length - 1];
      active.trail.push(...pts);
      eraseAt(from ? [from, ...pts] : pts);
      return;
    }
    const min = SAMPLE_PX / zoom();
    const pts = active.stroke.points;
    for (const e of coalesced(ev)) {
      const s = sample(e);
      const last = pts[pts.length - 1];
      if (last && (s.x - last.x) ** 2 + (s.y - last.y) ** 2 < min * min) continue;
      pts.push(s);
    }
    request();
  };

  const stopFollow = () => {
    while (offs.length) { try { offs.pop()(); } catch { /* gone */ } }
  };

  const finish = (ev, cancelled = false) => {
    if (!active || (ev?.pointerId != null && active.pointerId != null && ev.pointerId !== active.pointerId)) return;
    ev?.preventDefault?.();
    ev?.stopPropagation?.();
    const done = active;
    active = null;
    stopFollow();
    lastAt = now();
    if (done.kind === "erase") {
      const uids = [...done.hits];
      markErasing([]);
      if (!cancelled && uids.length) onErase(uids);
      if (group?.strokes.length) scheduleCommit();
      return;
    }
    if (cancelled) {
      done.stroke.node.remove();
      if (group) group.strokes = group.strokes.filter((s) => s !== done.stroke);
    } else if (group) {
      done.stroke.points = decimate(done.stroke.points, SAMPLE_PX / zoom());
      paintStroke(done.stroke, group.width);
    }
    if (group?.strokes.length) scheduleCommit();
    else group = null;
  };

  const follow = () => {
    const opts = { capture: true };
    const move = (ev) => onMove(ev);
    const up = (ev) => finish(ev);
    const cancel = (ev) => finish(ev, true);
    const win = doc?.defaultView || null;
    doc.addEventListener("pointermove", move, opts);
    doc.addEventListener("pointerup", up, opts);
    doc.addEventListener("pointercancel", cancel, opts);
    win?.addEventListener?.("blur", cancel);
    offs.push(
      () => doc.removeEventListener("pointermove", move, opts),
      () => doc.removeEventListener("pointerup", up, opts),
      () => doc.removeEventListener("pointercancel", cancel, opts),
      () => win?.removeEventListener?.("blur", cancel),
    );
  };

  const onDown = (ev) => {
    if (!armed || disposed || active) return;
    // Pan stays the board's: Space or the middle button bubble to it.
    if (ev.button === 1 || spaceHeld()) return;
    const penErase = isPenEraser(ev);
    if (ev.button !== 0 && !penErase) return;
    ev.stopPropagation();
    ev.preventDefault();
    if (isLocked()) { onLocked(); return; }
    clearCommitTimer();
    refreshBox();
    if (eraser || penErase) {
      active = { kind: "erase", pointerId: ev.pointerId ?? null, trail: [], hits: new Set() };
      const w = toWorld(ev.clientX || 0, ev.clientY || 0);
      active.trail.push(w);
      eraseAt([w]);
      follow();
      return;
    }
    if (group && (group.color !== pen.color || group.width !== pen.width)) void commitNow();
    if (!group) group = { color: pen.color, width: pen.width, strokes: [] };
    const node = doc.createElementNS(SVG_NS, "path");
    node.setAttribute("class", "pxd-ink-layer__stroke");
    node.setAttribute("style", `fill: ${fillOf(group.color)}`);
    g.append(node);
    const stroke = { points: [sample(ev)], node };
    group.strokes.push(stroke);
    active = { kind: "draw", pointerId: ev.pointerId ?? null, stroke };
    paintCamera();
    paintStroke(stroke, group.width);
    follow();
  };
  // A stylus barrel button would open the board menu; the pen keeps it.
  const onMenu = (ev) => { if (armed && active) { ev.preventDefault(); ev.stopPropagation(); } };
  let listenersOn = false;
  const setListeners = (on) => {
    const next = Boolean(on);
    if (next === listenersOn) return;
    listenersOn = next;
    if (next) {
      el.addEventListener("pointerdown", onDown);
      el.addEventListener("contextmenu", onMenu);
    } else {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("contextmenu", onMenu);
    }
  };

  const paintMode = () => {
    el.classList.toggle("pxd-ink-layer--eraser", eraser);
  };

  return {
    el,
    arm(on) {
      const next = Boolean(on) && !disposed;
      if (next === armed) return;
      armed = next;
      root?.classList?.toggle?.("pxd-root--inking", armed);
      if (!armed) {
        setListeners(false);
        if (active) finish(null, active.kind === "draw" ? false : true);
        void commitNow();
        eraser = false;
        paintMode();
        syncLayerHidden();
      } else {
        syncLayerHidden();
        setListeners(true);
        refreshBox();
        lastCam = "";
        paintCamera();
      }
    },
    isArmed: () => armed,
    setPen({ color, width } = {}) {
      const next = {
        color: color === undefined ? pen.color : inkColor(color),
        width: width === undefined ? pen.width : inkWidth(width),
      };
      if (group && !active && (next.color !== group.color || next.width !== group.width)) void commitNow();
      pen = next;
    },
    pen: () => ({ ...pen }),
    setEraser(on) {
      eraser = Boolean(on);
      if (eraser && group && !active) void commitNow();
      paintMode();
    },
    toggleEraser() {
      this.setEraser(!eraser);
      return eraser;
    },
    isEraser: () => eraser,
    commitNow,
    // Strokes drawn and not yet written (the open group), and groups being written.
    pendingStrokes: () => (group ? group.strokes.length : 0) + committing.reduce((n, c) => n + c.strokes.length, 0),
    isDrawing: () => Boolean(active),
    lastStrokeAt: () => lastAt,
    // The camera moved: one transform write.
    redraw() {
      if (!armed && !group && !committing.length) return;
      request();
    },
    dispose() {
      if (disposed) return;
      if (active?.kind === "draw") finish(null);
      void commitNow();
      disposed = true;
      clearCommitTimer();
      stopFollow();
      setListeners(false);
      root?.classList?.remove?.("pxd-root--inking");
      el.remove();
    },
  };
}
