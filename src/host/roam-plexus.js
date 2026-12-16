// R9 B1: roam-plexus drawings and library shapes for the library panel. Read-only: drawings and shapes are listed from
// graph data (one query per list per keep time, on idle), thumbnails and opening go through window.RoamPlexus
// (thumbnail, open). Never create, execute, drawingsOn or readDrawing. Unavailable means zero host calls, nothing thrown.
import {
  DRAWINGS_QUERY,
  LIBRARIES_QUERY,
  LIBRARY_FULL_PULL,
  LIBRARY_KIDS_PULL,
  SHAPE_KIDS_PULL,
  SHAPE_NAMES_PULL,
  decodeShapePayload,
  drawingRows,
  fillShapeRow,
  findPlexusCards,
  libraryNameOf,
  parseCoverKey,
  shapeRefModel,
  shapeRow,
  shapeRows,
} from "../model/plexus-library.js";
import { shapeSvg } from "../model/plexus-shape-svg.js";
import { createCoverSrcCache } from "../view/library-covers.js";

export const PX_DRAWINGS_KEEP_MS = 60000;
export const PX_SHAPES_KEEP_MS = 5 * 60000;
export const PX_SHAPES_FULL_MAX = 500;
export const PX_SHAPES_CHUNK = 300;
export const PX_COVER_WIDTH = 160;
export const PX_PICTURE_WIDTH = 960;
const SHAPE_REF_PULL = "[:block/uid :block/string {:block/page [:node/title]} {(limit :block/children nil) [:block/uid :block/string]}]";

function defaultIdle(win) {
  return (fn) => {
    if (typeof win?.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(() => fn(), { timeout: 500 });
      return () => { try { win.cancelIdleCallback?.(id); } catch { /* gone */ } };
    }
    const id = setTimeout(fn, 0);
    return () => clearTimeout(id);
  };
}

// deflate-raw through the browser's DecompressionStream, when there is one.
export function defaultInflate(win = globalThis) {
  const DS = win?.DecompressionStream || globalThis.DecompressionStream;
  const R = win?.Response || globalThis.Response;
  const B = win?.Blob || globalThis.Blob;
  if (typeof DS !== "function" || typeof R !== "function" || typeof B !== "function") return null;
  return async (bytes) => new Uint8Array(await new R(new B([bytes]).stream().pipeThrough(new DS("deflate-raw"))).arrayBuffer());
}

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(bin);
}

async function blobToDataUrl(blob) {
  if (typeof blob === "string") return blob.startsWith("data:image/") ? blob : null;
  if (!blob || typeof blob.arrayBuffer !== "function") return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!bytes.length) return null;
  const type = /^image\/[a-z0-9.+-]+$/i.test(String(blob.type || "")) ? blob.type : "image/png";
  return `data:${type};base64,${bytesToBase64(bytes)}`;
}

export const svgDataUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// A shape payload -> an SVG data URL, or null. Graph data only; usable without roam-plexus.
export async function shapeSvgSrc(payload, inflate) {
  const elements = await decodeShapePayload(payload, inflate);
  const svg = elements ? shapeSvg(elements) : null;
  return svg ? svgDataUrl(svg) : null;
}

export function createPlexusLibrary({
  win = globalThis.window ?? globalThis,
  host = null,
  setting = () => true,
  now = () => Date.now(),
  inflate = null,
  idle = null,
  busy = null,
} = {}) {
  const inflateFn = typeof inflate === "function" ? inflate : defaultInflate(win);
  const schedule = typeof idle === "function" ? idle : defaultIdle(win);
  const listeners = new Set();
  const counters = { queries: 0, pulls: 0, peeks: 0, makes: 0, decodes: 0 };
  const drawCovers = createCoverSrcCache(100);
  const shapeCovers = createCoverSrcCache(300);
  let disposed = false;
  let generation = 0;
  let drawings = null;
  let drawingsAt = -Infinity;
  let drawingsJob = null;
  let shapes = null;
  let shapesAt = -Infinity;
  let shapesJob = null;
  let chunks = [];
  let owned = new Set();
  let shapeByUid = new Map();
  let shapeByData = new Map();
  let decodeGen = 0;
  let decodeTail = Promise.resolve();

  const apiOf = () => {
    try {
      if (disposed || setting?.() !== true) return null;
      const api = win?.RoamPlexus;
      if (!api || typeof api !== "object") return null;
      if (!(Number(api.apiVersion) >= 6) || typeof api.thumbnail !== "function") return null;
      if (typeof api.isAvailable === "function" && api.isAvailable() !== true) return null;
      return api;
    } catch {
      return null;
    }
  };
  const available = () => apiOf() !== null;
  // A plain drawing from the drawings list (not a shape, a region or a frame).
  const isDrawing = (uid) => Boolean(drawings?.some?.((row) => row?.uid === uid));
  // The page or block uid the main window shows, from its hash.
  const mainRouteUid = () => {
    const m = /\/page\/([^/?#]+)\/?$/.exec(String(win?.location?.hash ?? ""));
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch { return m[1]; }
  };

  const reindex = () => {
    const own = new Set();
    const byUid = new Map();
    const byData = new Map();
    for (const row of drawings || []) own.add(row.uid);
    for (const row of shapes || []) {
      own.add(row.uid);
      for (const uid of row.kidUids || []) own.add(uid);
      if (row.dataUid) { own.add(row.dataUid); byData.set(row.dataUid, row); }
      byUid.set(row.uid, row);
    }
    owned = own;
    shapeByUid = byUid;
    shapeByData = byData;
  };

  const q = (query) => {
    counters.queries += 1;
    try { return host?.q?.(query) || []; } catch { return []; }
  };
  const pull = (pattern, uids) => {
    counters.pulls += 1;
    try { return host?.pullMany?.(pattern, uids) || []; } catch { return []; }
  };

  const ensureDrawings = () => {
    if (drawings && now() - drawingsAt < PX_DRAWINGS_KEEP_MS) return Promise.resolve(drawings);
    if (drawingsJob) return drawingsJob;
    const gen = generation;
    let done;
    const job = new Promise((resolve) => { done = resolve; });
    drawingsJob = job;
    schedule(() => {
      if (gen === generation && available()) {
        const rows = drawingRows(q(DRAWINGS_QUERY));
        if (gen === generation) { drawings = rows; drawingsAt = now(); reindex(); }
      }
      if (drawingsJob === job) drawingsJob = null;
      done(drawings || []);
    });
    return job;
  };

  // Above PX_SHAPES_FULL_MAX shapes a library's children come in chunks, one per idle slice; names search at once.
  const fillChunks = (gen) => {
    if (gen !== generation || !chunks.length) return;
    schedule(() => {
      if (gen !== generation || !chunks.length || !available()) return;
      const chunk = chunks.shift();
      const nodes = pull(SHAPE_KIDS_PULL, chunk.map((row) => row.uid));
      const byUid = new Map();
      for (const node of nodes) if (node?.[":block/uid"]) byUid.set(node[":block/uid"], node);
      const dropped = new Set();
      for (const row of chunk) {
        const node = byUid.get(row.uid);
        if (!node || !fillShapeRow(row, node)) dropped.add(row);
      }
      if (dropped.size) shapes = (shapes || []).filter((row) => !dropped.has(row));
      reindex();
      fillChunks(gen);
    });
  };

  const loadShapes = () => {
    const libs = [];
    const seen = new Set();
    for (const row of q(LIBRARIES_QUERY)) {
      const name = libraryNameOf(row?.[0]);
      const uid = typeof row?.[1] === "string" ? row[1] : "";
      if (!name || !uid || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      libs.push({ name, uid });
    }
    libs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    const rows = [];
    const later = [];
    for (const lib of libs) {
      const kids = pull(LIBRARY_KIDS_PULL, [lib.uid])[0]?.[":block/children"];
      const uids = (Array.isArray(kids) ? kids : []).map((k) => k?.[":block/uid"]).filter((u) => typeof u === "string" && u);
      if (!uids.length) continue;
      if (uids.length <= PX_SHAPES_FULL_MAX) {
        rows.push(...shapeRows(lib.name, pull(LIBRARY_FULL_PULL, [lib.uid])[0]));
        continue;
      }
      const named = pull(SHAPE_NAMES_PULL, uids)
        .map((node) => shapeRow(lib.name, node, { kids: false }))
        .filter(Boolean)
        .sort((a, b) => a.order - b.order);
      rows.push(...named);
      for (let i = 0; i < named.length; i += PX_SHAPES_CHUNK) later.push(named.slice(i, i + PX_SHAPES_CHUNK));
    }
    return { rows, later };
  };

  const ensureShapes = () => {
    if (shapes && now() - shapesAt < PX_SHAPES_KEEP_MS) return Promise.resolve(shapes);
    if (shapesJob) return shapesJob;
    const gen = generation;
    let done;
    const job = new Promise((resolve) => { done = resolve; });
    shapesJob = job;
    schedule(() => {
      if (gen === generation && available()) {
        const { rows, later } = loadShapes();
        if (gen === generation) {
          shapes = rows;
          shapesAt = now();
          chunks = later;
          reindex();
          fillChunks(gen);
        }
      }
      if (shapesJob === job) shapesJob = null;
      done(shapes || []);
    });
    return job;
  };

  const wantKinds = (kinds) => (Array.isArray(kinds) && kinds.length ? new Set(kinds) : new Set(["drawing", "shape"]));

  const drop = () => {
    generation += 1;
    drawings = null;
    shapes = null;
    drawingsAt = -Infinity;
    shapesAt = -Infinity;
    drawingsJob = null;
    shapesJob = null;
    chunks = [];
    reindex();
  };

  const emit = () => {
    for (const fn of [...listeners]) { try { fn(); } catch { /* listener */ } }
  };
  const onReady = () => { if (!disposed) emit(); };
  const onUnload = () => {
    if (disposed) return;
    drop();
    cancel();
    emit();
  };
  try {
    win?.addEventListener?.("roam-plexus:ready", onReady);
    win?.addEventListener?.("roam-plexus:unload", onUnload);
  } catch { /* no events */ }

  const thumbnailSrc = async (uid, opts) => {
    const api = apiOf();
    if (!api || !uid) return null;
    let blob = null;
    try { blob = await api.thumbnail(uid, opts); } catch { blob = null; }
    try { return await blobToDataUrl(blob); } catch { return null; }
  };

  // Shape decodes run one at a time; cancel() drops the queued ones.
  const decodeSvg = (payload) => {
    const gen = decodeGen;
    const run = decodeTail.then(() => {
      if (gen !== decodeGen || disposed) return null;
      counters.decodes += 1;
      return shapeSvgSrc(payload, inflateFn);
    }).catch(() => null);
    decodeTail = run;
    return run;
  };

  function cancel() {
    decodeGen += 1;
  }

  const peek = async (key) => {
    const parsed = parseCoverKey(key);
    if (!parsed) return null;
    if (parsed.kind === "drawing") {
      if (drawCovers.has(key)) return drawCovers.get(key);
      if (!available()) return null;
      counters.peeks += 1;
      const src = await thumbnailSrc(parsed.uid, { maxWidth: PX_COVER_WIDTH });
      if (src) drawCovers.set(key, src);
      return src || null;
    }
    if (shapeCovers.has(key)) return shapeCovers.get(key);
    const payload = shapeByData.get(parsed.uid)?.payload;
    if (!payload) return null;
    const src = await decodeSvg(payload);
    if (src) shapeCovers.set(key, src);
    return src || null;
  };

  const make = async (key) => {
    const parsed = parseCoverKey(key);
    if (!parsed) return null;
    if (parsed.kind === "shape") {
      const src = await peek(key);
      return src ? { src } : null;
    }
    if (!available()) return { busy: true };
    counters.makes += 1;
    const src = await thumbnailSrc(parsed.uid, { maxWidth: PX_COVER_WIDTH, render: true });
    if (!src) return null;
    drawCovers.set(key, src);
    return { src };
  };

  const drawingPicture = async (uid) => {
    if (!available()) return null;
    return (await thumbnailSrc(uid, { maxWidth: PX_PICTURE_WIDTH }))
      || (await thumbnailSrc(uid, { maxWidth: PX_PICTURE_WIDTH, render: true }));
  };

  return {
    available,
    onChange(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    warm() {
      if (!available()) return Promise.resolve();
      return Promise.all([ensureDrawings(), ensureShapes()]).then(() => {}, () => {});
    },
    find({ text = "", kinds = null, limit = Infinity } = {}) {
      if (!available()) return Promise.resolve([]);
      const want = wantKinds(kinds);
      const jobs = [want.has("drawing") ? ensureDrawings() : null, want.has("shape") ? ensureShapes() : null];
      return Promise.all(jobs).then(() => (available()
        ? findPlexusCards({ drawings: drawings || [], shapes: shapes || [], text, kinds: [...want], limit })
        : []), () => []);
    },
    // R10 X1: the drawing rows ({ uid, name, pageTitle, edited, texts }) for the map; the same list and keep time as find.
    drawings() {
      if (!available()) return Promise.resolve([]);
      return ensureDrawings().then((rows) => (available() ? rows.slice() : []), () => []);
    },
    owns: (uid) => typeof uid === "string" && owned.has(uid),
    cover: {
      peek,
      make,
      allow: (key) => typeof key === "string" && key.startsWith("rp:d:"),
      busy: () => { try { return busy?.() === true; } catch { return false; } },
      cancel,
    },
    // Quick look: a data URL for a drawing (roam-plexus's thumbnail) or a shape (graph data), else null.
    async picture({ kind, uid } = {}) {
      if (typeof uid !== "string" || !uid) return null;
      if (kind === "drawing") return drawingPicture(uid);
      if (kind !== "shape") return null;
      const row = shapeByUid.get(uid);
      if (row?.drawingUid) return drawingPicture(row.drawingUid);
      let payload = row?.payload || null;
      if (!payload && available()) {
        const node = pull(SHAPE_REF_PULL, [uid])[0];
        const page = Array.isArray(node?.[":block/page"]) ? node[":block/page"][0] : node?.[":block/page"];
        payload = shapeRefModel(node ? {
          string: node[":block/string"],
          pageTitle: page?.[":node/title"],
          children: node[":block/children"],
        } : null)?.payload || null;
      }
      return payload ? decodeSvg(payload) : null;
    },
    // NAV-2: a drawing opened in the main window opens its full-screen editor (whenOpen) when the installed roam-plexus
    // has it. A rejection never surfaces: when the main window did not reach the drawing's block, open() takes it there
    // as before; when it did, it stays. The sidebar, regions, frames and shapes keep open().
    open(uid, { sidebar = false } = {}) {
      const api = apiOf();
      if (!api || typeof api.open !== "function" || typeof uid !== "string" || !uid) return false;
      if (!sidebar && typeof api.whenOpen === "function" && isDrawing(uid)) {
        let pending = null;
        try { pending = api.whenOpen(uid); } catch { pending = null; }
        if (pending && typeof pending.then === "function") {
          pending.then(() => {}, () => {
            if (mainRouteUid() === uid || disposed) return;
            try { void Promise.resolve(api.open(uid, { sidebar: false })).catch(() => {}); } catch { /* roam-plexus */ }
          });
          return true;
        }
      }
      try { void Promise.resolve(api.open(uid, { sidebar: Boolean(sidebar) })).catch(() => {}); return true; } catch { return false; }
    },
    stats: () => ({
      available: available(),
      drawings: drawings ? drawings.length : null,
      shapes: shapes ? shapes.length : null,
      chunksLeft: chunks.length,
      queries: counters.queries,
      pulls: counters.pulls,
      peeks: counters.peeks,
      makes: counters.makes,
      decodes: counters.decodes,
      drawCovers: drawCovers.size,
      shapeCovers: shapeCovers.size,
    }),
    dispose() {
      if (disposed) return;
      drop();
      cancel();
      disposed = true;
      listeners.clear();
      drawCovers.clear();
      shapeCovers.clear();
      try {
        win?.removeEventListener?.("roam-plexus:ready", onReady);
        win?.removeEventListener?.("roam-plexus:unload", onUnload);
      } catch { /* gone */ }
    },
  };
}
