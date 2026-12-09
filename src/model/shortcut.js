// R6 M1-c: whiteboard shortcuts. A shortcut card is an ordinary block whose text is a Roam embed of a board block,
// {{[[embed]]: ((boardUid))}}, so the same block shows the board when it is read in Roam's outline. Cards holding a
// plain ((boardUid)) keep working and look the same. Pure: strings in, data out.

// {{[[embed]]: ((uid))}}, {{embed: ((uid))}} and the embed-path forms, nothing else in the block.
const EMBED_ONE = /^\{\{\s*(?:\[\[)?embed(?:-path)?(?:\]\])?\s*:\s*\(\(([\w-]{6,64})\)\)\s*\}\}$/i;

export function embedRefUid(string) {
  const m = EMBED_ONE.exec(String(string ?? "").trim());
  return m ? m[1] : null;
}

export function shortcutString(boardUid) {
  return `{{[[embed]]: ((${boardUid}))}}`;
}

// "on Page › Parent board", or "" when nothing is known. The page is left out when it would repeat the parent.
export function shortcutPlace({ pageTitle = "", parentTitle = "" } = {}) {
  const page = String(pageTitle || "").trim();
  const parent = String(parentTitle || "").trim();
  if (page && parent) return `on ${page} › ${parent}`;
  if (page) return `on ${page}`;
  if (parent) return `in ${parent}`;
  return "";
}

const COLOR_CLASS = /(?:^|\s)pxd-c-([a-z]+)(?:\s|$)/;

// A board open snapshot (boardsnap-paint captureBoardSnap) as the layout thumbnail shape the map uses:
// { count, aspect, empty, rects: [{ x, y, w, h, type, color }] } with x, y, w, h as fractions of the bounds.
// Only top-level boxes: a nested item sits inside its section's frame already.
export function snapPreview(snap, { max = 400 } = {}) {
  const items = Array.isArray(snap?.items) ? snap.items : [];
  const boxes = [];
  for (const it of items) {
    if (!it || !(it.w > 0) || !(it.h > 0) || !Number.isFinite(it.x) || !Number.isFinite(it.y)) continue;
    boxes.push(it);
    if (boxes.length >= max) break;
  }
  if (!boxes.length) return { count: 0, aspect: 1, empty: true, rects: [], edges: [] };
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  const W = Math.max(1, x1 - x0);
  const H = Math.max(1, y1 - y0);
  const round = (n) => Math.round(n * 10000) / 10000;
  const rects = boxes
    .map((b) => {
      const cls = String(b.cls || "");
      const type = b.section ? "section" : cls.includes("pxd-item--text") ? "text" : "card";
      return {
        x: round((b.x - x0) / W),
        y: round((b.y - y0) / H),
        w: round(b.w / W),
        h: round(b.h / H),
        type,
        color: COLOR_CLASS.exec(cls)?.[1] || null,
      };
    })
    // Sections first so cards draw on top.
    .sort((a, b) => (a.type === "section" ? 0 : 1) - (b.type === "section" ? 0 : 1));
  return { count: boxes.length, aspect: round(W / H), empty: false, rects, edges: [] };
}

// Child boards of `uid` in an atlas index's entries, in outline order, with their own counts.
export function childBoards(entries, uid, { max = 24 } = {}) {
  if (!uid || !Array.isArray(entries)) return [];
  const kids = entries.filter((e) => e && e.parent === uid);
  const key = (e) => (Array.isArray(e.orderPath) ? e.orderPath : []);
  kids.sort((a, b) => {
    const ka = key(a); const kb = key(b);
    for (let i = 0; i < Math.max(ka.length, kb.length); i += 1) {
      const d = (ka[i] ?? -1) - (kb[i] ?? -1);
      if (d) return d;
    }
    return 0;
  });
  return kids.slice(0, max).map((e) => ({
    uid: e.uid,
    title: e.title || "Untitled board",
    subCount: Number(e.boards) || 0,
    cardCount: Number(e.cards) || 0,
  }));
}

// A shortcut to the board it sits on, or to one of that board's ancestors, shows no nested preview of itself.
export function selfShortcut(targetUid, trailUids = []) {
  return Boolean(targetUid) && Array.isArray(trailUids) && trailUids.includes(targetUid);
}
