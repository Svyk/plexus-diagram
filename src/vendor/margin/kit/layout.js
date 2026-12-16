// Pure placement of margin notes. No DOM.
//
// Each note wants to sit at y (the top of its first anchor). Notes keep the
// input order, never overlap (gap between them), stay inside [top, bottom],
// and the total displacement sum(|placed - wanted|) is minimal.
//
// Substitute z_i = y_i - offset_i, where offset_i is the stacked height of the
// notes before i. Non-overlap becomes "z is non-decreasing", so the problem is
// L1 isotonic regression on t_i = wanted_i - offset_i: pool adjacent clusters
// and put each cluster at the median of its targets. The bounds clip the
// result.

function median(sorted) {
  const n = sorted.length;
  const mid = n >> 1;
  return n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mergeSorted(a, b) {
  const out = new Array(a.length + b.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < b.length) out[k++] = a[i] <= b[j] ? a[i++] : b[j++];
  while (i < a.length) out[k++] = a[i++];
  while (j < b.length) out[k++] = b[j++];
  return out;
}

export function placeNotes(items, { top = 0, bottom = Infinity, gap = 0 } = {}) {
  const n = items?.length || 0;
  if (!n) return [];
  const space = Number.isFinite(gap) && gap > 0 ? gap : 0;
  const offsets = new Array(n);
  const targets = new Array(n);
  let stacked = 0;
  for (let i = 0; i < n; i += 1) {
    const height = Math.max(0, Number(items[i].height) || 0);
    offsets[i] = stacked;
    const wanted = items[i].y == null ? NaN : Number(items[i].y);
    targets[i] = Number.isFinite(wanted)
      ? wanted - stacked
      : (i ? targets[i - 1] : (Number.isFinite(top) ? top : 0));
    stacked += height + space;
  }
  const total = stacked - space;

  const blocks = [];
  for (let i = 0; i < n; i += 1) {
    let block = { start: i, values: [targets[i]], value: targets[i] };
    while (blocks.length && blocks[blocks.length - 1].value > block.value) {
      const previous = blocks.pop();
      const values = mergeSorted(previous.values, block.values);
      block = { start: previous.start, values, value: median(values) };
    }
    blocks.push(block);
  }

  const low = Number.isFinite(top) ? top : -Infinity;
  const high = Number.isFinite(bottom) ? bottom - total : Infinity;
  const out = new Array(n);
  for (let b = 0; b < blocks.length; b += 1) {
    const end = b + 1 < blocks.length ? blocks[b + 1].start : n;
    let z = blocks[b].value;
    if (high < low) z = low;
    else if (z < low) z = low;
    else if (z > high) z = high;
    for (let i = blocks[b].start; i < end; i += 1) out[i] = { id: items[i].id, y: z + offsets[i] };
  }
  return out;
}

export function totalDisplacement(items, placed) {
  let sum = 0;
  for (let i = 0; i < items.length; i += 1) sum += Math.abs(placed[i].y - items[i].y);
  return sum;
}
