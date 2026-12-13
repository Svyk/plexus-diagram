// Search over images: graph images and parsed-PDF figures. Words match the name, caption, page title, and any text read from
// the image. Colour words (red, #1e90ff) rank by palette. Pure: records come from the host image index.

import { COLOR_MIN_SCORE, colorQuery, colorScore, paletteDistance } from "./color.js";
import { effectiveImageKind, normalizeImageKind } from "./image-kinds.js";
import { parsePageRange } from "./library.js";
import { partSnippet } from "./parts-search.js";

const IMAGE_QUERY_RE = /text:"([^"]*)"|-"([^"]*)"|"([^"]*)"|(?:text:|-)#\[\[[^\]]*\]\]|#\[\[[^\]]*\]\]|(\S+)/gi;
const TEXT_PREFIX_RE = /^text:(.*)$/i;
// IMG-1: kind:chart (or kind:charts) narrows pictures to one kind; an unknown kind stays an ordinary word.
const KIND_PREFIX_RE = /^kind:(.+)$/i;
const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|tiff?|heic)(?:\.enc)?$/i;
const DAY_MS = 86400000;

function parseImageTokens(text) {
  const raw = String(text ?? "");
  const tokens = [];
  for (const m of raw.matchAll(IMAGE_QUERY_RE)) {
    if (m[1] !== undefined) {
      const value = m[1].replace(/\s+/g, " ").trim().toLowerCase();
      if (value) tokens.push({ kind: "textOnly", value, raw: m[0], quoted: true });
      continue;
    }
    if (m[2] !== undefined) {
      const value = m[2].replace(/\s+/g, " ").trim().toLowerCase();
      if (value) tokens.push({ kind: "exclude", value, raw: m[0], quoted: true });
      continue;
    }
    if (m[3] !== undefined) {
      const orig = m[3].replace(/\s+/g, " ").trim();
      if (orig) tokens.push({ kind: "word", value: orig.toLowerCase(), raw: orig, quoted: true });
      continue;
    }
    if (m[4] === undefined) {
      const rawTag = m[0];
      const tm = TEXT_PREFIX_RE.exec(rawTag);
      if (tm) {
        const value = tm[1].trim().toLowerCase();
        if (value) tokens.push({ kind: "textOnly", value, raw: rawTag, quoted: false });
        continue;
      }
      if (rawTag.startsWith("-")) {
        const value = rawTag.slice(1).toLowerCase();
        if (value) tokens.push({ kind: "exclude", value, raw: rawTag, quoted: false });
        continue;
      }
      tokens.push({ kind: "tag", value: rawTag.toLowerCase(), raw: rawTag, quoted: false });
      continue;
    }
    const tok = m[4];
    const tm = TEXT_PREFIX_RE.exec(tok);
    if (tm) {
      const value = tm[1].trim().toLowerCase();
      if (value) tokens.push({ kind: "textOnly", value, raw: tok, quoted: false });
      continue;
    }
    const km = KIND_PREFIX_RE.exec(tok);
    const wantKind = km ? normalizeImageKind(km[1]) : "";
    if (wantKind) {
      tokens.push({ kind: "pictureKind", value: wantKind, raw: tok, quoted: false });
      continue;
    }
    if (/^-+$/.test(tok)) continue;
    if (tok.startsWith("-")) {
      const value = tok.slice(1).toLowerCase();
      if (value) tokens.push({ kind: "exclude", value, raw: tok, quoted: false });
      continue;
    }
    const lower = tok.toLowerCase();
    const target = colorQuery(lower);
    if (target) {
      tokens.push({ kind: "color", value: lower, raw: tok, target, quoted: false });
      continue;
    }
    tokens.push({ kind: "word", value: lower, raw: tok, quoted: false });
  }
  return tokens;
}

// Single token (or file path with extension) that looks like a file name: ends in an image extension,
// or holds an underscore with a digit, or holds at least two of -, _, . with 3+ consecutive digits.
export function isFileNameToken(token) {
  const s = String(token ?? "").trim();
  if (!s) return false;
  const base = s.split(/[?#]/)[0];
  if (IMAGE_FILE_EXT_RE.test(base)) return true;
  if (/\s/.test(s)) return false;
  if (/_/.test(s) && /\d/.test(s)) return true;
  if (/\d{3,}/.test(s)) {
    const seps = s.match(/[-_.]/g);
    if (seps && seps.length >= 2) return true;
  }
  return false;
}

// { words, colors, exclude, textOnly, kind? } from a query. Quoted phrases stay single terms.
// IMG-1: kind is set only when the query holds kind:<name> (the last one wins).
export function splitImageQuery(text) {
  const words = [];
  const colors = [];
  const exclude = [];
  const textOnly = [];
  let kind = "";
  for (const tok of parseImageTokens(text)) {
    if (tok.kind === "word" || tok.kind === "tag") words.push(tok.value);
    else if (tok.kind === "color") colors.push(tok.target);
    else if (tok.kind === "exclude") exclude.push(tok.value);
    else if (tok.kind === "textOnly") textOnly.push(tok.value);
    else if (tok.kind === "pictureKind") kind = tok.value;
  }
  return kind ? { words, colors, exclude, textOnly, kind } : { words, colors, exclude, textOnly };
}

// IMG-1: the query with its kind:<name> tokens toggled to `kind` ("" removes them). Used by the panel's kind chips.
export function withImageKind(text, kind) {
  const want = normalizeImageKind(kind);
  const kept = String(text ?? "").split(/\s+/).filter((t) => t && !(KIND_PREFIX_RE.test(t) && normalizeImageKind(t.slice(5))));
  if (want) kept.push(`kind:${want}`);
  return kept.join(" ");
}

// The query without its colour tokens, exclusions or text: terms.
export function stripColorWords(text) {
  return splitImageQuery(text).words.map((w) => (/\s/.test(w) ? `"${w}"` : w)).join(" ");
}

// Positive tokens (including colour words, excluding -word and text:word) for non-image searches.
export function positiveSearchText(text) {
  const parts = [];
  for (const tok of parseImageTokens(text)) {
    if (tok.kind === "exclude" || tok.kind === "textOnly" || tok.kind === "pictureKind") continue;
    parts.push(tok.quoted ? `"${tok.raw}"` : tok.raw);
  }
  return parts.join(" ");
}

// Words to embed for meaning search: keeps colour words as typed, drops operators (#tag, -word, text:word),
// drops words cancelled by an exclusion, and skips file-name-like queries.
export function meaningPrompt(text) {
  const tokens = parseImageTokens(text);
  const excluded = new Set();
  for (const tok of tokens) {
    if (tok.kind === "exclude") excluded.add(tok.value);
  }
  const kept = [];
  let hasWord = false;
  for (const tok of tokens) {
    if (tok.kind === "exclude" || tok.kind === "textOnly" || tok.kind === "tag" || tok.kind === "pictureKind") continue;
    if (!tok.quoted && tok.raw.startsWith("#")) continue;
    if (excluded.has(tok.value)) continue;
    if (tok.kind === "word") hasWord = true;
    kept.push(tok.raw);
  }
  if (!kept.length || !hasWord) return "";
  const joined = kept.join(" ");
  if (isFileNameToken(joined)) return "";
  return joined;
}

export function imageFilterNeedsMeta(filter) {
  if (!filter || typeof filter !== "object") return false;
  const days = Math.max(0, Math.floor(Number(filter.days) || 0));
  return Boolean(
    String(filter.createdBy ?? "").trim()
    || String(filter.editedBy ?? "").trim()
    || filter.refs === true
    || filter.children === true
    || (filter.dayMode === "created" && days > 0),
  );
}

export function imageFilterActive(filter) {
  if (!filter || typeof filter !== "object") return false;
  return Boolean(
    imageFilterNeedsMeta(filter)
    || String(filter.under ?? "").trim()
    || filter.orphan === true
    || filter.thisBoard === true
    || filter.parsed === true
    || filter.highlights === true,
  );
}

// Narrow graph picture items by block filters, Not on any board, On this board, and PDF-only filters.
// Multi-block pictures keep only their passing blocks and stand for the newest surviving block.
export function filterImageItems(
  items,
  filter,
  { metaMap = null, onBoardSet = null, boardUids = null, boardUrls = null, now = Date.now() } = {},
) {
  const list = Array.isArray(items) ? items : [];
  if (!filter || !imageFilterActive(filter)) return list;
  if (filter.parsed === true || filter.highlights === true) return [];
  const createdBy = String(filter.createdBy ?? "").trim().toLowerCase();
  const editedBy = String(filter.editedBy ?? "").trim().toLowerCase();
  const under = String(filter.under ?? "").trim().toLowerCase();
  const refs = filter.refs === true;
  const children = filter.children === true;
  const createdDays = filter.dayMode === "created" ? Math.max(0, Math.floor(Number(filter.days) || 0)) : 0;
  const createdSince = createdDays > 0 ? now - createdDays * DAY_MS : null;
  const orphan = filter.orphan === true;
  if (orphan && typeof onBoardSet?.has !== "function") return [];
  const thisBoard = filter.thisBoard === true;
  const hasBlockFilter = Boolean(createdBy || editedBy || under || refs || children || createdSince != null);

  const blockPasses = (b) => {
    if (under && String(b.pageTitle ?? "").trim().toLowerCase() !== under) return false;
    if (createdBy || editedBy || refs || children || createdSince != null) {
      const m = metaMap?.get?.(b.uid) || null;
      if (!m) return false;
      if (createdSince != null && !(typeof m.created === "number" && Number.isFinite(m.created) && m.created > createdSince)) return false;
      if (createdBy && String(m.createdBy ?? "").trim().toLowerCase() !== createdBy) return false;
      if (editedBy && String(m.editedBy ?? "").trim().toLowerCase() !== editedBy) return false;
      if (refs && !(typeof m.refs === "number" && m.refs > 0)) return false;
      if (children && !(typeof m.children === "number" && m.children > 0)) return false;
    }
    return true;
  };

  const onThisBoard = (item, allBlocks) => {
    const addr = item.url || item.key || "";
    if (addr && boardUrls?.has?.(addr)) return true;
    for (const b of allBlocks) {
      if (b.uid && boardUids?.has?.(b.uid)) return true;
    }
    return false;
  };

  const out = [];
  let downgraded = false;
  for (let idx = 0; idx < list.length; idx += 1) {
    const item = list[idx];
    if (!item) continue;
    const allBlocks = Array.isArray(item.blocks) && item.blocks.length
      ? item.blocks
      : [{ uid: item.uid, string: item.string, pageTitle: item.pageTitle, edited: item.edited, name: item.name, named: true }];
    const onBoardBlocks = Array.isArray(item.allBlocks) && item.allBlocks.length ? item.allBlocks : allBlocks;
    if (orphan && onBoardBlocks.some((b) => b.uid && onBoardSet.has(b.uid))) continue;
    if (thisBoard && !onThisBoard(item, allBlocks)) continue;
    if (!hasBlockFilter) {
      out.push({ item, idx });
      continue;
    }
    const kept = allBlocks.filter(blockPasses);
    if (!kept.length) continue;
    if (kept.length === allBlocks.length) {
      out.push({ item, idx });
      continue;
    }
    let best = kept[0];
    let bestTime = best.edited ?? -Infinity;
    let bestName = best.name || "";
    let bestNamed = Boolean(best.named);
    let bestNameTime = bestTime;
    const parts = new Set();
    for (const b of kept) {
      const t = b.edited ?? -Infinity;
      if (t > bestTime) { best = b; bestTime = t; }
      const bNamed = Boolean(b.named);
      if ((bNamed && !bestNamed) || (bNamed === bestNamed && t > bestNameTime)) {
        bestName = b.name || bestName;
        bestNamed = bNamed;
        bestNameTime = t;
      }
      if (b.name) parts.add(b.name);
      if (b.fileName) parts.add(b.fileName);
      if (b.string) parts.add(b.string);
      if (b.pageTitle) parts.add(b.pageTitle);
    }
    downgraded = true;
    out.push({
      item: {
        ...item,
        uid: best.uid,
        string: best.string,
        pageTitle: best.pageTitle,
        edited: best.edited,
        name: bestName || item.name,
        count: kept.length,
        blocks: kept,
        hay: [...parts].join("\n").toLowerCase(),
      },
      idx,
    });
  }
  if (downgraded) {
    out.sort((a, b) => {
      const at = a.item.edited ?? -Infinity;
      const bt = b.item.edited ?? -Infinity;
      if (bt !== at) return bt - at;
      return a.idx - b.idx;
    });
  }
  return out.map((x) => x.item);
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
  // IMG-1: the kind the picture shows as, and whether it was set by hand (rows of unsorted pictures carry neither).
  const pictureKind = effectiveImageKind(rec);
  if (pictureKind) {
    row.pictureKind = pictureKind;
    if (normalizeImageKind(rec.userKind)) row.pictureKindHand = true;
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
  if (cached && cached.count === rowCount && cached.dim === dim && cached.neutral === neutralVector
    && cached.version === vectors.version?.()) {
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
    version: vectors.version?.(),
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

function scoreNearestVector(vectors, queryVector, eligibleByRow, neutralVector = null) {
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
    scored.push({ index: idx, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored;
}

// Merge several palettes: each source contributes equal total weight; matching colours sum weights; renormalized to 1.
export function mergePalettes(palettes) {
  const list = Array.isArray(palettes) ? palettes : [];
  const buckets = new Map();
  for (const palette of list) {
    if (!Array.isArray(palette) || !palette.length) continue;
    let sum = 0;
    const clean = [];
    for (const entry of palette) {
      const w = Number(entry?.weight);
      const lab = entry?.lab;
      if (!(w > 0) || !Number.isFinite(w) || !Array.isArray(lab) || lab.length < 3) continue;
      if (!Number.isFinite(lab[0]) || !Number.isFinite(lab[1]) || !Number.isFinite(lab[2])) continue;
      sum += w;
      clean.push({
        hex: typeof entry.hex === "string" ? entry.hex.trim() : "",
        lab: [lab[0], lab[1], lab[2]],
        weight: w,
      });
    }
    if (!(sum > 0)) continue;
    for (const entry of clean) {
      const normW = entry.weight / sum;
      const key = entry.hex ? entry.hex.toLowerCase() : entry.lab.join(",");
      const prev = buckets.get(key);
      if (prev) prev.weight += normW;
      else buckets.set(key, { hex: entry.hex, lab: entry.lab, weight: normW });
    }
  }
  if (!buckets.size) return [];
  let total = 0;
  for (const b of buckets.values()) total += b.weight;
  if (!(total > 0)) return [];
  const out = [];
  for (const b of buckets.values()) {
    out.push({ hex: b.hex, lab: b.lab, weight: b.weight / total });
  }
  out.sort((a, b) => b.weight - a.weight);
  return out;
}

function itemBaseHay(item) {
  if (!item) return "";
  const h = item.hay;
  if (typeof h === "string" && h) return h;
  let out = "";
  if (item.name) out = String(item.name);
  if (item.text) out = out ? `${out}\n${item.text}` : String(item.text);
  if (item.string) out = out ? `${out}\n${item.string}` : String(item.string);
  if (item.pageTitle) out = out ? `${out}\n${item.pageTitle}` : String(item.pageTitle);
  return out ? out.toLowerCase() : "";
}

function anyTermIn(terms, baseHay, recLower, titleLower) {
  for (let i = 0; i < terms.length; i += 1) {
    const t = terms[i];
    if ((baseHay && baseHay.includes(t)) || (recLower && recLower.includes(t)) || (titleLower && titleLower.includes(t))) {
      return true;
    }
  }
  return false;
}

function allTermsIn(terms, baseHay, recLower) {
  for (let i = 0; i < terms.length; i += 1) {
    const t = terms[i];
    if (!(baseHay && baseHay.includes(t)) && !(recLower && recLower.includes(t))) {
      return false;
    }
  }
  return true;
}

// items: [{ key, hay (lowercased name/caption), page?, ...passthrough }]. records: Map key -> index record.
// Ranked by colour score, then word hits, then input order. Each result gets palette (top 3 hex), colorScore, and w/h when known.
export function searchImages(items, records, { text = "", pages = "", kind = "" } = {}, limit = 40) {
  const { words, colors, exclude, textOnly, kind: queryKind = "" } = splitImageQuery(text);
  // IMG-1: a kind (parameter or kind:<name> in the text) keeps only pictures of that kind, hand-set kinds first.
  const wantKind = normalizeImageKind(kind) || queryKind;
  const range = parsePageRange(pages);
  const hits = [];
  let seq = 0;
  const needTextCheck = textOnly.length > 0 || exclude.length > 0 || words.length > 0;
  for (const item of Array.isArray(items) ? items : []) {
    seq += 1;
    if (range && !(item.page >= range.from && item.page <= range.to)) continue;
    const rec = records?.get?.(item.key) || null;
    if (wantKind && effectiveImageKind(rec) !== wantKind) continue;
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
    const recText = ok && typeof rec.text === "string" ? rec.text : "";
    let recLower = "";
    if (needTextCheck && recText) recLower = recText.toLowerCase();
    if (textOnly.length) {
      if (!recLower) continue;
      let matched = true;
      for (let i = 0; i < textOnly.length; i += 1) {
        if (!recLower.includes(textOnly[i])) { matched = false; break; }
      }
      if (!matched) continue;
    }
    let baseHay = "";
    if (exclude.length || words.length) baseHay = itemBaseHay(item);
    if (exclude.length) {
      const titleLower = item.docTitle ? String(item.docTitle).toLowerCase() : "";
      if (anyTermIn(exclude, baseHay, recLower, titleLower)) continue;
    }
    if (words.length) {
      if (!allTermsIn(words, baseHay, recLower)) continue;
    }
    hits.push({ item, rec: ok ? rec : null, failed: Boolean(rec?.failed), score, seq, palette: ok ? rec.palette : null, recText, recLower, baseHay });
  }
  hits.sort((a, b) => b.score - a.score || a.seq - b.seq);
  const snipQuery = words.length || textOnly.length ? [...words, ...textOnly].join(" ") : "";
  return hits.slice(0, Math.max(1, Math.floor(Number(limit) || 40))).map(({ item, rec, failed, palette, score, recText, recLower, baseHay }) => {
    const row = attachSize({
      ...item,
      palette: palette ? palette.slice(0, 3).map((p) => p.hex) : [],
      colorScore: score,
      ...(failed ? { failed: true } : {}),
    }, item, rec);
    if (snipQuery) {
      let source = "";
      // A word found only in the picture's own text: the snippet comes from that text, so the row shows why it matched.
      const inText = Boolean(recLower) && (textOnly.length > 0 || words.some((t) => recLower.includes(t) && !(baseHay && baseHay.includes(t))));
      if (inText) row.matchKind = "text";
      if (words.length && !inText) {
        const base = item.hay || [item.name, item.text, item.string, item.pageTitle, item.docTitle].filter(Boolean).join("\n");
        source = recText ? `${base}\n${recText}` : base;
      } else if (inText) {
        source = recText;
      }
      if (source) {
        const snip = partSnippet(source, snipQuery);
        const shown = `${snip.before}${snip.hit}${snip.after}`.trim();
        if (shown) row.snippet = shown;
      }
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
  const { words, colors, exclude, textOnly, kind: wantKind = "" } = splitImageQuery(text);
  const prompt = meaningPrompt(text);
  if (!prompt || !words.length || !queryVector || !vectors || typeof vectors.rowIndex !== "function") return [];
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
    if (wantKind && effectiveImageKind(rec) !== wantKind) continue;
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
    const recText = ok && typeof rec.text === "string" ? rec.text : "";
    let recLower = "";
    if ((textOnly.length || exclude.length) && recText) recLower = recText.toLowerCase();
    if (textOnly.length) {
      if (!recLower) continue;
      let matched = true;
      for (let i = 0; i < textOnly.length; i += 1) {
        if (!recLower.includes(textOnly[i])) { matched = false; break; }
      }
      if (!matched) continue;
    }
    if (exclude.length) {
      const baseHay = itemBaseHay(item);
      const titleLower = item.docTitle ? String(item.docTitle).toLowerCase() : "";
      if (anyTermIn(exclude, baseHay, recLower, titleLower)) continue;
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

// "More like this": accepts one source key, an array of source keys (mean unit vector or merged palette), or an
// explicit queryVector (e.g. a note card's text embedding). When every valid source has a vector, candidates with a
// vector rank first by cosine (best first), followed by candidates without a vector ranked by palette distance. When
// any source lacks a vector, palette distance (merged across sources) is used. Supports -word exclusions and page
// ranges. Returns { ok: false, failed: true, rows: [] } when all sources failed, or { ok: false, rows: [] } when
// no usable vector or palette is available yet.
export function similarImages(
  items,
  records,
  sourceKey,
  limit = SIMILAR_LIMIT,
  {
    vectors = null,
    queryVector = null,
    neutralVector = null,
    text = "",
    exclude = null,
    pages = "",
    excludeKeys = null,
  } = {},
) {
  const sourceKeys = Array.isArray(sourceKey)
    ? [...new Set(sourceKey.filter((k) => typeof k === "string" && k))]
    : (typeof sourceKey === "string" && sourceKey ? [sourceKey] : []);
  const excluded = new Set(sourceKeys);
  if (excludeKeys instanceof Set || Array.isArray(excludeKeys)) {
    for (const k of excludeKeys) if (k) excluded.add(k);
  }

  let sourceRow = -1;
  let sourceVec = null;
  let sourcePalette = null;

  if (queryVector) {
    const dim = Number(vectors?.dim) || queryVector.length || 512;
    sourceVec = vectors && typeof vectors.rowIndex === "function"
      ? normalizeQueryVector(queryVector, dim)
      : null;
    if (!sourceVec) return { ok: false, rows: [] };
  } else {
    if (!sourceKeys.length) return { ok: false, rows: [] };
    const validKeys = [];
    let failedCount = 0;
    for (const k of sourceKeys) {
      const rec = records?.get?.(k) || null;
      if (rec?.failed) {
        failedCount += 1;
        continue;
      }
      validKeys.push(k);
    }
    if (!validKeys.length) {
      return failedCount > 0 ? { ok: false, failed: true, rows: [] } : { ok: false, rows: [] };
    }
    const palettes = [];
    for (const k of validKeys) {
      const rec = records?.get?.(k) || null;
      if (rec && Array.isArray(rec.palette) && rec.palette.length) palettes.push(rec.palette);
    }
    if (palettes.length === 1) sourcePalette = palettes[0];
    else if (palettes.length > 1) sourcePalette = mergePalettes(palettes);

    if (vectors && typeof vectors.rowIndex === "function") {
      if (validKeys.length === 1) {
        const idx = vectors.rowIndex(validKeys[0]);
        if (idx >= 0) sourceRow = idx;
      } else if (typeof vectors.matrix === "function") {
        const matrix = vectors.matrix();
        const dim = Number(vectors.dim) || 512;
        const rowCount = matrix ? Math.floor(matrix.length / dim) : 0;
        const unitVecs = [];
        let allHaveVec = true;
        for (const k of validKeys) {
          const idx = vectors.rowIndex(k);
          if (idx < 0 || idx >= rowCount) { allHaveVec = false; break; }
          const u = normalizeQueryVector(matrix.subarray(idx * dim, (idx + 1) * dim), dim);
          if (!u) { allHaveVec = false; break; }
          unitVecs.push(u);
        }
        if (allHaveVec && unitVecs.length === validKeys.length) {
          const avg = meanVector(unitVecs, dim);
          sourceVec = normalizeQueryVector(avg, dim);
        }
      }
    }
  }

  const sourceHasVector = sourceRow >= 0 || Boolean(sourceVec);
  const sourceHasPalette = Boolean(sourcePalette && sourcePalette.length);
  if (!sourceHasVector && !sourceHasPalette) return { ok: false, rows: [] };

  const exclusions = text ? splitImageQuery(text).exclude : [];
  if (Array.isArray(exclude)) {
    for (const ex of exclude) {
      const clean = String(ex ?? "").trim().toLowerCase();
      if (clean && !exclusions.includes(clean)) exclusions.push(clean);
    }
  }
  const range = parsePageRange(pages);

  const cap = Math.max(1, Math.floor(Number(limit) || SIMILAR_LIMIT));
  const vecEligible = new Map();
  const palHits = [];
  let seq = 0;

  for (const item of Array.isArray(items) ? items : []) {
    seq += 1;
    if (!item?.key || excluded.has(item.key)) continue;
    const isFigure = item.kind === "figure" || item.page != null;
    if (range && isFigure && !(item.page >= range.from && item.page <= range.to)) continue;
    const rec = records?.get?.(item.key) || null;
    if (rec?.failed) continue;
    const ok = Boolean(rec);
    const recText = ok && typeof rec.text === "string" ? rec.text : "";
    if (exclusions.length) {
      const baseHay = itemBaseHay(item);
      const recLower = recText ? recText.toLowerCase() : "";
      const titleLower = item.docTitle ? String(item.docTitle).toLowerCase() : "";
      if (anyTermIn(exclusions, baseHay, recLower, titleLower)) continue;
    }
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
      const distance = paletteDistance(sourcePalette, rec.palette);
      if (Number.isFinite(distance)) {
        palHits.push({ item, rec, distance, seq, palette: rec.palette });
      }
    }
  }

  const out = [];
  if (sourceHasVector && vecEligible.size) {
    const scored = sourceRow >= 0
      ? scoreNearestRows(vectors, sourceRow, vecEligible)
      : scoreNearestVector(vectors, sourceVec, vecEligible, queryVector ? neutralVector : null);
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
