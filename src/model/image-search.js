// Search over images: graph images and parsed-PDF figures. Words match the name, caption, page title, and any text read from
// the image. Colour words (red, #1e90ff) rank by palette. Pure: records come from the host image index.

import { COLOR_MIN_SCORE, colorQuery, colorScore, paletteDistance } from "./color.js";
import { parsePageRange, queryTerms } from "./library.js";
import { partSnippet } from "./parts-search.js";

// { words, colors } from a query. A quoted phrase stays a word.
export function splitImageQuery(text) {
  const words = [];
  const colors = [];
  const raw = String(text ?? "");
  const quoted = new Set();
  for (const m of raw.matchAll(/"([^"]*)"/g)) quoted.add(m[1].replace(/\s+/g, " ").trim().toLowerCase());
  for (const term of queryTerms(raw)) {
    const target = quoted.has(term) ? null : colorQuery(term);
    if (target) colors.push(target); else words.push(term);
  }
  return { words, colors };
}

// The query without its colour tokens, for a host query that only knows words.
export function stripColorWords(text) {
  return splitImageQuery(text).words.map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(" ");
}

export const IMAGE_MEANING_FLOOR = 0.20;
export const IMAGE_MEANING_WINDOW = 0.05;
export const SIMILAR_LIMIT = 40;

function attachSize(row, item, rec) {
  const w = Number(rec?.w) > 0 ? Number(rec.w) : (Number(item?.w) > 0 ? Number(item.w) : 0);
  const h = Number(rec?.h) > 0 ? Number(rec.h) : (Number(item?.h) > 0 ? Number(item.h) : 0);
  if (w > 0 && h > 0) {
    row.w = w;
    row.h = h;
  }
  return row;
}

function pureCosine(a, b, bOff, dim) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < dim; i += 1) {
    const x = a[i];
    const y = b[bOff + i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 && Number.isFinite(denom) ? dot / denom : NaN;
}

function scoreEligibleRows(vectors, queryVector, eligibleByRow, minScore, rank) {
  if (!eligibleByRow.size) return [];
  const matrix = typeof vectors.matrix === "function" ? vectors.matrix() : null;
  if (!matrix || !matrix.length) return [];
  const dim = Number(vectors.dim) || queryVector.length || 512;
  if (typeof rank?.topRows === "function") {
    return rank.topRows(matrix, queryVector, {
      k: eligibleByRow.size,
      dim,
      minScore,
      exclude: (idx) => !eligibleByRow.has(idx),
    });
  }
  const scored = [];
  for (const idx of eligibleByRow.keys()) {
    const score = pureCosine(queryVector, matrix, idx * dim, dim);
    if (Number.isFinite(score) && score >= minScore) scored.push({ index: idx, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored;
}

function scoreNearestRows(vectors, sourceRow, eligibleByRow, rank) {
  if (!eligibleByRow.size) return [];
  const matrix = typeof vectors.matrix === "function" ? vectors.matrix() : null;
  if (!matrix || !matrix.length) return [];
  const dim = Number(vectors.dim) || 512;
  if (typeof rank?.nearestRows === "function") {
    const all = rank.nearestRows(matrix, sourceRow, { k: matrix.length / dim, dim, includeSelf: false });
    return all.filter((hit) => eligibleByRow.has(hit.index));
  }
  const sourceVec = matrix.subarray(sourceRow * dim, (sourceRow + 1) * dim);
  const scored = [];
  for (const idx of eligibleByRow.keys()) {
    const score = pureCosine(sourceVec, matrix, idx * dim, dim);
    if (Number.isFinite(score)) scored.push({ index: idx, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored;
}

// items: [{ key, hay (lowercased name/caption), page?, ...passthrough }]. records: Map key -> index record.
// Ranked by colour score, then word hits, then input order. Each result gets palette (top 3 hex), colorScore, and w/h when known.
export function searchImages(items, records, { text = "", pages = "" } = {}, limit = 40) {
  const { words, colors } = splitImageQuery(text);
  const range = parsePageRange(pages);
  const hits = [];
  let seq = 0;
  for (const item of Array.isArray(items) ? items : []) {
    seq += 1;
    if (range && !(item.page >= range.from && item.page <= range.to)) continue;
    const rec = records?.get?.(item.key) || null;
    const ok = Boolean(rec) && !rec.failed;
    let score = 0;
    if (colors.length) {
      if (!ok || !rec.palette) continue;
      let all = true;
      for (const c of colors) {
        const s = colorScore(rec.palette, c);
        if (s < COLOR_MIN_SCORE) { all = false; break; }
        score += s;
      }
      if (!all) continue;
    }
    let source = "";
    if (words.length) {
      source = ok && rec.text ? `${item.hay}\n${String(rec.text)}` : item.hay;
      const hay = source.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    hits.push({ item, rec: ok ? rec : null, score, seq, palette: ok ? rec.palette : null, source });
  }
  hits.sort((a, b) => b.score - a.score || a.seq - b.seq);
  return hits.slice(0, Math.max(1, Math.floor(Number(limit) || 40))).map(({ item, rec, palette, score, source }) => {
    const row = attachSize({
      ...item,
      palette: palette ? palette.slice(0, 3).map((p) => p.hex) : [],
      colorScore: score,
    }, item, rec);
    if (source) {
      const snip = partSnippet(source, words.join(" "));
      const shown = `${snip.before}${snip.hit}${snip.after}`.trim();
      if (shown) row.snippet = shown;
    }
    return row;
  });
}

// Meaning matches for a query vector: scores every item with a stored vector that passes the other filters
// (pages, colours) and is not already in excludeKeys. Applies floor and window below best score.
export function searchImagesByMeaning(
  items,
  records,
  {
    text = "",
    pages = "",
    queryVector = null,
    vectors = null,
    rank = null,
    excludeKeys = null,
    floor = IMAGE_MEANING_FLOOR,
    window = IMAGE_MEANING_WINDOW,
  } = {},
  limit = 40,
) {
  const { words, colors } = splitImageQuery(text);
  if (!words.length || !queryVector || !vectors || typeof vectors.rowIndex !== "function") return [];
  const excluded = excludeKeys instanceof Set ? excludeKeys : new Set(Array.isArray(excludeKeys) ? excludeKeys : []);
  const range = parsePageRange(pages);
  const eligibleByRow = new Map();
  let seq = 0;
  for (const item of Array.isArray(items) ? items : []) {
    seq += 1;
    if (!item?.key || excluded.has(item.key)) continue;
    if (range && !(item.page >= range.from && item.page <= range.to)) continue;
    const rowIdx = vectors.rowIndex(item.key);
    if (rowIdx < 0) continue;
    const rec = records?.get?.(item.key) || null;
    const ok = Boolean(rec) && !rec.failed;
    let colorTotal = 0;
    if (colors.length) {
      if (!ok || !rec.palette) continue;
      let all = true;
      for (const c of colors) {
        const s = colorScore(rec.palette, c);
        if (s < COLOR_MIN_SCORE) { all = false; break; }
        colorTotal += s;
      }
      if (!all) continue;
    }
    if (!eligibleByRow.has(rowIdx)) {
      eligibleByRow.set(rowIdx, { item, rec: ok ? rec : null, palette: ok ? rec.palette : null, colorScore: colorTotal, seq });
    }
  }
  if (!eligibleByRow.size) return [];

  const scored = scoreEligibleRows(vectors, queryVector, eligibleByRow, floor, rank);
  if (!scored.length) return [];
  const best = scored[0].score;
  const cutoff = Math.max(floor, best - window);
  const kept = [];
  for (const hit of scored) {
    if (hit.score < cutoff) continue;
    const entry = eligibleByRow.get(hit.index);
    if (entry) kept.push({ ...entry, score: hit.score });
  }
  kept.sort((a, b) => (b.score - a.score) || (a.seq - b.seq));
  const cap = Math.max(1, Math.floor(Number(limit) || 40));
  return kept.slice(0, cap).map(({ item, rec, palette, colorScore: cScore, score }) => attachSize({
    ...item,
    palette: palette ? palette.slice(0, 3).map((p) => p.hex) : [],
    colorScore: cScore,
    meaningScore: score,
    semantic: true,
  }, item, rec));
}

// "More like this": when the source has a vector, candidates with a vector rank first by cosine (best first),
// followed by candidates without a vector ranked by palette distance. When the source has no vector, palette
// distance is used unchanged. Returns { ok: false, rows: [] } when the source has neither.
export function similarImages(items, records, sourceKey, limit = SIMILAR_LIMIT, { vectors = null, rank = null } = {}) {
  const source = records?.get?.(sourceKey) || null;
  const sourceHasPalette = Boolean(source && !source.failed && Array.isArray(source.palette) && source.palette.length);
  const sourceRow = vectors && typeof vectors.rowIndex === "function" ? vectors.rowIndex(sourceKey) : -1;
  const sourceHasVector = sourceRow >= 0;
  if (!sourceHasVector && !sourceHasPalette) return { ok: false, rows: [] };

  const cap = Math.max(1, Math.floor(Number(limit) || SIMILAR_LIMIT));
  const vecEligible = new Map();
  const palHits = [];
  let seq = 0;

  for (const item of Array.isArray(items) ? items : []) {
    seq += 1;
    if (!item?.key || item.key === sourceKey) continue;
    const rec = records?.get?.(item.key) || null;
    const ok = Boolean(rec) && !rec.failed;
    const hasPalette = Boolean(ok && Array.isArray(rec.palette) && rec.palette.length);
    if (sourceHasVector) {
      const rowIdx = vectors.rowIndex(item.key);
      if (rowIdx >= 0) {
        if (!vecEligible.has(rowIdx)) {
          vecEligible.set(rowIdx, { item, rec: ok ? rec : null, palette: hasPalette ? rec.palette : null, seq });
        }
        continue;
      }
    }
    if (sourceHasPalette && hasPalette) {
      const distance = paletteDistance(source.palette, rec.palette);
      if (Number.isFinite(distance)) {
        palHits.push({ item, rec, distance, seq, palette: rec.palette });
      }
    }
  }

  const out = [];
  if (sourceHasVector && vecEligible.size) {
    const scored = scoreNearestRows(vectors, sourceRow, vecEligible, rank);
    const rankedVec = scored
      .map((hit) => ({ ...vecEligible.get(hit.index), score: hit.score }))
      .sort((a, b) => (b.score - a.score) || (a.seq - b.seq));
    for (const { item, rec, palette, score } of rankedVec) {
      out.push(attachSize({
        ...item,
        palette: palette ? palette.slice(0, 3).map((p) => p.hex) : [],
        similarity: score,
      }, item, rec));
    }
  }

  palHits.sort((a, b) => a.distance - b.distance || a.seq - b.seq);
  for (const { item, rec, palette, distance } of palHits) {
    out.push(attachSize({
      ...item,
      palette: palette.slice(0, 3).map((p) => p.hex),
      distance,
    }, item, rec));
  }

  return { ok: true, rows: out.slice(0, cap) };
}
