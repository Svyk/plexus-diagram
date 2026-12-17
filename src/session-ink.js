// R11 HEP-10: session writes for the Pen. A stroke group is one ink item (a frameless text block with `plexus.ink`) in
// one transaction, so one undo step; the eraser deletes the ink items it touched in one transaction. On a locked board
// neither writes. "Open in Excalidraw" turns an ink item into a roam-plexus drawing it can keep editing.
// Registers itself with extendSession; extension.js imports it.
import { containerAt, toRelative } from "./model/board.js";
import { drawingRefString } from "./model/drawing-card.js";
import { INK_STRING, inkToExcalidrawElements, inkWorldStrokes, normalizeInkItem } from "./model/ink.js";
import { LOCKED_TOAST, isBoardLocked, isItemLocked } from "./model/lock.js";
import { serializeItemLayout } from "./model/schema.js";
import { extendSession } from "./session.js";

// roam-plexus 10 creates a drawing without opening it and adds elements to the scene it opens.
export const INK_DRAWING_API = 10;

export function inkDrawingApi(win = globalThis.window ?? globalThis) {
  try {
    const api = win?.RoamPlexus ?? globalThis.RoamPlexus ?? null;
    if (!api || typeof api !== "object") return null;
    if (!(Number(api.apiVersion) >= INK_DRAWING_API)) return null;
    if (typeof api.create !== "function" || typeof api.open !== "function" || typeof api.whenOpen !== "function") return null;
    if (typeof api.isAvailable === "function" && api.isAvailable() !== true) return null;
    return api;
  } catch {
    return null;
  }
}

extendSession((session, api) => {
  const board = () => api.board();
  const rects = () => api.rects();
  const locked = () => isBoardLocked(board());

  Object.assign(session, {
    // strokes: [{ points: [{ x, y, p }] }] in world units. Returns the new item's uid, or null (nothing to draw, locked).
    commitInkGroup({ strokes, color = "", width, string } = {}) {
      if (locked()) {
        api.emit("toast", { message: LOCKED_TOAST });
        return Promise.resolve(null);
      }
      const made = normalizeInkItem(strokes, { color, width });
      if (!made) return Promise.resolve(null);
      const b0 = board();
      const r0 = rects();
      const { rect: rect0 } = made;
      const parent0 = containerAt(b0, { x: rect0.x + rect0.w / 2, y: rect0.y + rect0.h / 2 }, { rects: r0 });
      const parentItem = parent0 && parent0 !== b0?.uid ? b0?.items?.get?.(parent0) : null;
      if (parentItem && isItemLocked(parentItem, b0)) {
        api.emit("toast", { message: LOCKED_TOAST });
        return Promise.resolve(null);
      }
      return api.txn((t) => {
        const b = board();
        const r = rects();
        const { rect, ink } = made;
        const parent = containerAt(b, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, { rects: r });
        const rel = toRelative(b, parent, { x: rect.x, y: rect.y }, r);
        const id = t.create({
          parent,
          string: typeof string === "string" && string.trim() ? string.trim() : INK_STRING,
          plexus: serializeItemLayout({ type: "text", x: api.round1(rel.x), y: api.round1(rel.y), w: rect.w, h: rect.h, fixedH: true, ink }),
        });
        api.applyFit(t, [id]);
        return id;
      }).then((id) => id || null);
    },

    // Updates an ink item's text-side string (e.g. `![Ink sketch](url)`). `fold: true` folds this follow-up write into
    // `foldMark` (or the ink's own last undo entry) only while that entry is still on top, so one Cmd+Z reverts both
    // together without ever folding into an unrelated later action.
    setInkSnapshot(uid, string, { fold = false, foldMark = null } = {}) {
      const b = board();
      const item = b?.items.get(uid);
      if (!item?.ink) return Promise.resolve(false);
      if (locked() || isItemLocked(item, b)) return Promise.resolve(false);
      if (fold && item.pinned) return Promise.resolve(false);
      const next = typeof string === "string" && string.trim() ? string.trim() : INK_STRING;
      if (item.string === next) return Promise.resolve(true);
      if (typeof api.writeInkSnapshot === "function") {
        return api.writeInkSnapshot(uid, next, { fold, foldMark });
      }
      return api.txn((t) => {
        t.string(uid, next);
        return true;
      }, fold ? { fold: true, foldMark, label: "ink-snapshot" } : null).then((ok) => Boolean(ok));
    },

    // The ink items among uids that may go: not pinned, not locked, on an unlocked board.
    erasableInk(uids) {
      const b = board();
      if (!b || isBoardLocked(b)) return [];
      return [...new Set(uids)].filter((id) => {
        const it = b.items.get(id);
        return Boolean(it?.ink) && !it.pinned && !isItemLocked(it, b);
      });
    },

    // Deletes ink items in one undo step. Returns the count, or 0 (locked board or nothing erasable).
    eraseInk(uids) {
      if (locked()) {
        api.emit("toast", { message: LOCKED_TOAST });
        return Promise.resolve(0);
      }
      const list = session.erasableInk(uids);
      if (!list.length) return Promise.resolve(0);
      return Promise.resolve(session.deleteItems(list)).then(() => list.length);
    },

    canInkToDrawing: (uid) => Boolean(board()?.items.get(uid)?.ink) && inkDrawingApi() !== null,

    // The ink item becomes a ((drawing)) ref card in place: same uid, so its arrows stay. The drawing block is made
    // without elements (create would open it), then opened and filled. Resolves to the drawing uid, or null.
    async inkToDrawing(uid) {
      const plexusApi = inkDrawingApi();
      const b = board();
      const item = b?.items.get(uid);
      if (!plexusApi || !item?.ink) return null;
      if (isItemLocked(item, b)) {
        api.emit("toast", { message: LOCKED_TOAST });
        return null;
      }
      const rect = rects().get(uid) || { x: item.x, y: item.y, w: item.w, h: item.h };
      const elements = inkToExcalidrawElements(inkWorldStrokes(item.ink, rect), { color: item.color || item.ink.color, width: item.ink.width });
      if (!elements.length) return null;
      const host = api.host;
      let drawingUid = null;
      const run = async () => {
        let made = null;
        try { made = await plexusApi.create({ parentUid: api.uid, where: "last" }); } catch { return; }
        drawingUid = typeof made === "string" ? made : made?.uid || null;
        if (!drawingUid) return;
        host?.adoptCreated?.(drawingUid);
        const ref = drawingRefString(drawingUid);
        if (!ref) return;
        await api.txn((t) => {
          t.string(uid, ref);
          t.props(uid, api.itemPlexus(uid, { type: "card", ink: undefined, fixedH: undefined }));
        });
      };
      await (host?.group ? host.group(run) : run());
      if (!drawingUid || api.isGone()) return drawingUid;
      try {
        plexusApi.open(drawingUid);
        const scene = await plexusApi.whenOpen(drawingUid);
        scene?.add?.(elements, { select: false, at: "keep" });
      } catch { /* the drawing is there; it opens empty */ }
      return drawingUid;
    },
  });
});
