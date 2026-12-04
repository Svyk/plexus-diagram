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

// Words to embed for meaning search: keeps colour words as typed, drops operators (#tag, -word, page ranges).
export function meaningPrompt(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) return "";
  const kept = [];
  const tokenRe = /-"[^"]*"|"([^"]*)"|#\[\[[^\]]*\]\]|\bp(?:ages?)?\.?\s*(?:\d+\s*[-\u2013]\s*\d*|\d+|[-\u2013]\s*\d+)\b|(\S+)/gi;
  for (const m of raw.matchAll(tokenRe)) {
    if (m[1] !== undefined) {
      const phrase = m[1].replace(/\s+/g, " ").trim();
      if (phrase) kept.push(phrase);
      continue;
    }
    const tok = m[2];
    if (!tok) continue;
    if (tok.startsWith("#")) continue;
    if (tok.length > 1 && tok.startsWith("-")) continue;
    if (/^\d+[-\u2013]\d*$/.test(tok)) continue;
    kept.push(tok);
  }
  return kept.join(" ");
}

export const IMAGE_MEANING_FLOOR = 0.20;
export const IMAGE_MEANING_WINDOW = 0.05;
export const SIMILAR_LIMIT = 40;
export const NEUTRAL_PROMPTS = Object.freeze(["", "a picture", "an image", "text", "a page", "something"]);
export const MEANING_BIAS_WEIGHT = 0.5;

// Mean of non-empty finite vectors (used for the neutral text embedding).
export function meanVector(vectors, dim = 512) {
  if (!Array.isArray(vectors) || !vectors.length) return null;
  const out = new Float32Array(dim);
  let count = 0;
  for (const vec of vectors) {
    if (!vec || vec.length !== dim) continue;
    let valid = true;
    for (let i = 0; i < dim; i += 1) {
      if (!Number.isFinite(vec[i])) { valid = false; break; }
    }
    if (!valid) continue;
    for (let i = 0; i < dim; i += 1) out[i] += vec[i];
    count += 1;
  }
  if (!count) return null;
  const inv = 1 / count;
  for (let i = 0; i < dim; i += 1) out[i] *= inv;
  return out;
}

function attachSize(row, item, rec) {
  const w = Number(rec?.w) > 0 ? Number(rec.w) : (Number(item?.w) > 0 ? Number(item.w) : 0);
  const h = Number(rec?.h) > 0 ? Number(rec.h) : (Number(item?.h) > 0 ? Number(item.h) : 0);
  if (w > 0 && h > 0) {
    row.w = w;
    row.h = h;
  }
  return row;
}

function normalizeQueryVector(vec, dim) {
  if (!vec || vec.length !== dim) return null;
  let sumSq = 0;
  for (let i = 0; i < dim; i += 1) {
    const x = vec[i];
    if (!Number.isFinite(x)) return null;
    sumSq += x * x;
  }
  const norm = Math.sqrt(sumSq);
  if (!(norm > 0) || !Number.isFinite(norm)) return null;
  const inv = 1 / norm;
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i += 1) out[i] = vec[i] * inv;
  return out;
}

const biasCache = new WeakMap();

function getMatrixBiases(vectors, matrix, rowCount, dim, neutralVector) {
  if (!neutralVector || neutralVector.length !== dim || !rowCount) return null;
  let cached = biasCache.get(vectors);
  if (cached && cached.count === rowCount && cached.dim === dim && cached.neutral === neutralVector) {
    return cached;
  }
  const biases = new Float32Array(rowCount);
  let sum = 0;
  for (let r = 0; r < rowCount; r += 1) {
    const off = r * dim;
    let dot = 0;
    for (let i = 0; i < dim; i += 1) dot += neutralVector[i] * matrix[off + i];
    biases[r] = dot;
    sum += dot;
  }
  cached = {
    count: rowCount,
    dim,
    neutral: neutralVector,
    biases,
    meanBias: sum / rowCount,
  };
  biasCache.set(vectors, cached);
  return cached;
}

function scoreEligibleRows(vectors, queryVector, eligibleByRow, minScore, neutralVector = null) {
  if (!eligibleByRow.size) return [];
  const matrix = typeof vectors.matrix === "function" ? vectors.matrix() : null;
  if (!matrix || !matrix.length) return [];
  const dim = Number(vectors.dim) || queryVector.length || 512;
  const q = normalizeQueryVector(queryVector, dim);
  if (!q) return [];
  const rowCount = Math.floor(matrix.length / dim);
  const biasInfo = neutralVector ? getMatrixBiases(vectors, matrix, rowCount, dim, neutralVector) : null;
  const biases = biasInfo ? biasInfo.biases : null;
  const meanBias = biasInfo ? biasInfo.meanBias : 0;
  const scored = [];
  for (const idx of eligibleByRow.keys()) {
    if (idx < 0 || idx >= rowCount) continue;
    const off = idx * dim;
    let dot = 0;
    for (let i = 0; i < dim; i += 1) dot += q[i] * matrix[off + i];
    const score = biases ? dot - MEANING_BIAS_WEIGHT * (biases[idx] - meanBias) : dot;
    if (score >= minScore) scored.push({ index: idx, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored;
}

function scoreNearestRows(vectors, sourceRow, eligibleByRow) {
  if (!eligibleByRow.size) return [];
  const matrix = typeof vectors.matrix === "function" ? vectors.matrix() : null;
  if (!matrix || !matrix.length) return [];
  const dim = Number(vectors.dim) || 512;
  const rowCount = Math.floor(matrix.length / dim);
  if (sourceRow < 0 || sourceRow >= rowCount) return [];
  const srcOff = sourceRow * dim;
  const scored = [];
  for (const idx of eligibleByRow.keys()) {
    if (idx < 0 || idx >= rowCount) continue;
    const off = idx * dim;
    let dot = 0;
    for (let i = 0; i < dim; i += 1) dot += matrix[srcOff + i] * matrix[off + i];
    scored.push({ index: idx, score: dot });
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
    hits.push({ item, rec: ok ? rec : null, failed: Boolean(rec?.failed), score, seq, palette: ok ? rec.palette : null, source });
  }
  hits.sort((a, b) => b.score - a.score || a.seq - b.seq);
  return hits.slice(0, Math.max(1, Math.floor(Number(limit) || 40))).map(({ item, rec, failed, palette, score, source }) => {
    const row = attachSize({
      ...item,
      palette: palette ? palette.slice(0, 3).map((p) => p.hex) : [],
      colorScore: score,
      ...(failed ? { failed: true } : {}),
    }, item, rec);
    if (source) {
      const snip = partSnippet(source, words.join(" "));
      const shown = `${snip.before}${snip.hit}${snip.after}`.trim();
      if (shown) row.snippet = shown;
    }
    return row;
  });
}

// Meaning matches for a query vector: scores every filter-passing item with a stored vector (including excluded literal
// matches so the window cutoff reflects the true best score), applies optional neutral-vector bias correction, then
// leaves excluded keys out of the returned list.
export function searchImagesByMeaning(
  items,
  records,
  {
    text = "",
    pages = "",
    queryVector = null,
    neutralVector = null,
    vectors = null,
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
    if (!item?.key) continue;
    const isFigure = item.kind === "figure" || item.page != null;
    if (range && isFigure && !(item.page >= range.from && item.page <= range.to)) continue;
    const rowIdx = vectors.rowIndex(item.key);
    if (rowIdx < 0) continue;
    const rec = records?.get?.(item.key) || null;
    if (rec?.failed) continue;
    const ok = Boolean(rec);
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

  const scored = scoreEligibleRows(vectors, queryVector, eligibleByRow, floor - 1e-7, neutralVector);
  if (!scored.length) return [];
  const best = scored[0].score;
  const cutoff = Math.max(floor, best - window) - 1e-7;
  const kept = [];
  for (const hit of scored) {
    if (hit.score < cutoff) break;
    const entry = eligibleByRow.get(hit.index);
    if (!entry || excluded.has(entry.item.key)) continue;
    kept.push({ ...entry, score: hit.score });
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
// distance is used unchanged. Returns { ok: false, failed: true, rows: [] } when the source record failed,
// or { ok: false, rows: [] } when the source has neither yet.
export function similarImages(items, records, sourceKey, limit = SIMILAR_LIMIT, { vectors = null } = {}) {
  const source = records?.get?.(sourceKey) || null;
  if (source?.failed) return { ok: false, failed: true, rows: [] };
  const sourceHasPalette = Boolean(source && Array.isArray(source.palette) && source.palette.length);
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
    if (rec?.failed) continue;
    const ok = Boolean(rec);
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
    const scored = scoreNearestRows(vectors, sourceRow, vecEligible);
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
