// R8 M1-c: a toast at the bottom of the map or a board can sit under another extension's fixed bar (a Plexus
// toolbar portal: z-index 1001, about 1133×39 at the bottom of the window), which then takes the clicks meant for
// Undo. Raising the map over it would also put the map over Roam's own popovers, so the toast moves up instead:
// on show and on resize, ask the document what is on top at the toast's buttons and edges, and lift the toast
// clear of anything that is not ours. A cover taller than a third of the window (a dialog) is left alone.

const GAP = 8;
const TRIES = 3;

function samplePoints(el) {
  const pts = [];
  const r = el.getBoundingClientRect?.();
  if (!r || !(r.width > 0) || !(r.height > 0)) return pts;
  const y = r.bottom - Math.min(4, r.height / 2);
  for (const x of [r.left + Math.min(8, r.width / 2), r.left + r.width / 2, r.right - Math.min(8, r.width / 2)]) pts.push([x, y]);
  for (const b of el.querySelectorAll?.("button") || []) {
    const br = b.getBoundingClientRect?.();
    if (br && br.width > 0 && br.height > 0) pts.push([br.left + br.width / 2, br.top + br.height / 2]);
  }
  return pts;
}

// The highest top edge of a foreign element drawn over `el` at one of its sample points, or null when every point
// reaches the toast. `scope` is the extension's own surface: its layers over the toast (a menu) are not covers.
export function coverTop(el, doc, scope = null) {
  if (!el || typeof doc?.elementsFromPoint !== "function") return null;
  const vh = Number(doc.defaultView?.innerHeight) || 0;
  let top = null;
  for (const [x, y] of samplePoints(el)) {
    let list;
    try { list = doc.elementsFromPoint(x, y) || []; } catch { continue; }
    for (const hit of list) {
      if (hit === el || el.contains?.(hit)) break;
      if (scope && (hit === scope || scope.contains?.(hit))) continue;
      const hr = hit.getBoundingClientRect?.();
      if (!hr || !(hr.height > 0)) continue;
      if (vh && hr.height > vh / 3) continue;
      if (top == null || hr.top < top) top = hr.top;
      break;
    }
  }
  return top;
}

// Lift `el` (bottom-anchored) clear of foreign covers, at most `maxLift` px. Returns the lift used.
export function liftClearOfCovers(el, doc, { scope = null, maxLift = Infinity } = {}) {
  if (!el?.style) return 0;
  if (el.style.marginBottom) el.style.marginBottom = "";
  let lift = 0;
  for (let i = 0; i < TRIES; i++) {
    const top = coverTop(el, doc, scope);
    if (top == null) break;
    const r = el.getBoundingClientRect();
    const need = r.bottom - top + GAP;
    if (!(need > 0)) break;
    const next = Math.min(maxLift, lift + need);
    if (next <= lift) break;
    lift = next;
    el.style.marginBottom = `${Math.round(lift)}px`;
  }
  return lift;
}
