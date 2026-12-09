// R6 F1b S4: warm a board's open while the pointer rests on its map tile or finder row. The board's snapshot records
// (main and full screen) are read from IndexedDB into the store's memory, their pictures decoded, and the board block
// read into the host cache (one unwatched pull). One board at a time: another board, or null, cancels the one before.
// No pull watch, no write.
import { snapThumbKeys } from "./model/boardsnap.js";

export function createBoardWarm({
  snaps, // { load(key) → Promise<snap|null>, thumb(key) → dataUrl|null }
  keys = (uid) => [uid, `${uid}@fullscreen`], // the snapshot records an open may paint from
  prefetch = () => {}, // the unwatched top read
  Image = globalThis.Image,
  active = () => true,
} = {}) {
  let warming = null; // { uid, cancelled, pics }

  function cancel() {
    if (warming) {
      warming.cancelled = true;
      warming.pics = [];
      const drop = warming.dropRead;
      warming.dropRead = null;
      if (typeof drop === "function") { try { drop(); } catch { /* already ran */ } }
    }
    warming = null;
  }

  function decode(w, snap) {
    if (!snap || w.cancelled) return;
    let list = [];
    try { list = [...snapThumbKeys(snap)]; } catch { list = []; }
    for (const key of list) {
      if (w.cancelled) return;
      const url = snaps?.thumb?.(key);
      if (!url || typeof Image !== "function") continue;
      try {
        const img = new Image();
        img.src = url;
        w.pics.push(img);
        void Promise.resolve(img.decode?.()).catch(() => {});
      } catch { /* a picture that cannot decode paints late, as before */ }
    }
  }

  // Resolves when the warm is done or dropped.
  function warm(uid) {
    if (warming && warming.uid === uid) return warming.done;
    cancel();
    if (typeof uid !== "string" || !uid) return Promise.resolve();
    try { if (active() === false) return Promise.resolve(); } catch { return Promise.resolve(); }
    const w = { uid, cancelled: false, pics: [], done: null, dropRead: null };
    warming = w;
    // `prefetch` may return a cancel (a read queued for idle time): leaving the tile drops it.
    try { w.dropRead = prefetch(uid) ?? null; } catch { /* the open reads it then */ }
    // The first record's read starts now, so the IndexedDB round trip overlaps the rest of the hover.
    const read = (key) => {
      try { return Promise.resolve(w.cancelled ? null : snaps?.load?.(key)); } catch (e) { return Promise.reject(e); }
    };
    const [first, ...rest] = keys(uid);
    let chain = read(first).then((snap) => decode(w, snap));
    for (const key of rest) chain = chain.then(() => read(key)).then((snap) => decode(w, snap));
    w.done = chain.catch(() => {});
    return w.done;
  }

  return {
    warm,
    cancel,
    current: () => (warming && !warming.cancelled ? warming.uid : null),
    pictures: () => (warming ? warming.pics.length : 0),
  };
}

// The board read for a warm: queued for idle time through the background budget (a job the user asked for, so the gate
// does not hold it), never in the hover's own timer, and not at all with the `prefetch` speed flag off. Returns the
// queued job's cancel, or null.
export function warmPrefetch({ enabled = () => true, idle, read } = {}) {
  return (uid) => {
    try { if (enabled() === false) return null; } catch { return null; }
    if (typeof idle !== "function" || typeof read !== "function") return null;
    return idle(() => { try { read(uid); } catch { /* the open reads it then */ } }, { label: "warm", direct: true });
  };
}
