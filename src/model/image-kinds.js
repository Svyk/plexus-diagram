// IMG-1: sort pictures into kinds (photo, screenshot, chart, diagram, table, page, handwriting, cover) on the device.
// Shape cues come from the 64x64 sample image-index.js already decodes for the palette (no second decode); when a
// CLIP picture vector exists it is fused with text prototypes (image-kind-protos.js). A kind is emitted only when its
// score and its lead over the next kind both clear a per-kind bar, so an unsure picture stays unsorted ("").
// A kind set by hand (record.userKind) always wins over the automatic one. Pure: no DOM, no model, no network.

import { KIND_PROTO_DIM, decodeProtos } from "./image-kind-protos.js";

export const KIND_REV = 2;

export const IMAGE_KINDS = Object.freeze([
  Object.freeze({ id: "photo", label: "Photos" }),
  Object.freeze({ id: "screenshot", label: "Screenshots" }),
  Object.freeze({ id: "chart", label: "Charts" }),
  Object.freeze({ id: "diagram", label: "Diagrams" }),
  Object.freeze({ id: "table", label: "Tables" }),
  Object.freeze({ id: "page", label: "Pages" }),
  Object.freeze({ id: "handwriting", label: "Handwriting" }),
  Object.freeze({ id: "cover", label: "Covers" }),
]);
export const IMAGE_KIND_IDS = Object.freeze(IMAGE_KINDS.map((k) => k.id));
export const IMAGE_KIND_SET = new Set(IMAGE_KIND_IDS);
const LABELS = Object.fromEntries(IMAGE_KINDS.map((k) => [k.id, k.label]));
const ALIASES = {
  photos: "photo", photograph: "photo", picture: "photo", screenshots: "screenshot", screen: "screenshot", shot: "screenshot",
  charts: "chart", graph: "chart", graphs: "chart", plot: "chart", plots: "chart", diagrams: "diagram", flowchart: "diagram",
  tables: "table", spreadsheet: "table", pages: "page", document: "page", doc: "page", scan: "page",
  handwritten: "handwriting", note: "handwriting", notes: "handwriting", covers: "cover", logo: "cover", book: "cover",
};

// "Charts", " CHART " and "graph" all become "chart"; anything else is "".
export function normalizeImageKind(k) {
  const s = String(k ?? "").trim().toLowerCase();
  if (!s) return "";
  if (IMAGE_KIND_SET.has(s)) return s;
  return ALIASES[s] || "";
}

export function imageKindLabel(k) {
  return LABELS[normalizeImageKind(k)] || "";
}

const NAMES = {
  photo: "Photo", screenshot: "Screenshot", chart: "Chart", diagram: "Diagram", table: "Table", page: "Page",
  handwriting: "Handwriting", cover: "Cover",
};

// One picture's kind in words ("Chart"); "" for an unknown kind.
export function imageKindName(k) {
  return NAMES[normalizeImageKind(k)] || "";
}

// The kind a picture shows as: a hand-set kind first, else the automatic one.
export function effectiveImageKind(record) {
  if (!record || typeof record !== "object" || record.failed) return "";
  const user = normalizeImageKind(record.userKind);
  if (user) return user;
  return normalizeImageKind(record.kind);
}

export function kindFilterMatch(record, wantedKind) {
  const want = normalizeImageKind(wantedKind);
  if (!want) return true;
  return effectiveImageKind(record) === want;
}

// { kind: count } over a Map or iterable of records (only kinds with at least one picture).
export function imageKindCounts(records) {
  const counts = {};
  const values = records && typeof records.values === "function" ? records.values() : (Array.isArray(records) ? records : []);
  for (const rec of values) {
    const k = effectiveImageKind(rec);
    if (k) counts[k] = (counts[k] || 0) + 1;
  }
  return counts;
}

const ramp = (x, a, b) => (b === a ? (x >= b ? 1 : 0) : Math.max(0, Math.min(1, (x - a) / (b - a))));
const r3 = (x) => Math.round((Number.isFinite(x) ? x : 0) * 1000) / 1000;

const SCREEN_NAME_RE = /(?:screen\s?shot|cleanshot|screen\s?recording|bildschirmfoto|capture d.?[ée]cran|snip|スクリーンショット|^scr[_-]?\d)/i;
const PHOTO_NAME_RE = /^(?:img|dsc|dscn|dscf|pxl|p\d{3}|photo|mvimg|gopr|dji)[_-]?\d/i;
const CHART_NAME_RE = /(?:chart|plot|graph|histogram|trend)/i;
const DIAGRAM_NAME_RE = /(?:diagram|flow|schema|architecture|mindmap|figure|fig[_-]?\d)/i;
const TABLE_NAME_RE = /(?:table|sheet|xlsx?|csv)/i;
const UI_WORDS_RE = /\b(?:file|edit|view|settings|search|share|reply|retweet|like|follow|login|sign in|menu|cancel|ok|submit|inbox|notifications?)\b/gi;

function fileBase(fileName) {
  const s = String(fileName ?? "");
  const tail = s.split(/[?#]/)[0].split("/").pop() || "";
  try { return decodeURIComponent(tail); } catch { return tail; }
}

// Text cues from text read in the picture (OCR). Weak priors only.
function textPart(text, area) {
  const t = String(text ?? "");
  const chars = t.replace(/\s+/g, "").length;
  const digits = (t.match(/\d/g) || []).length;
  const letters = (t.match(/\p{L}/gu) || []).length;
  const delims = (t.match(/[|\t]/g) || []).length;
  return {
    textChars: chars,
    textDensity: r3(area > 0 ? Math.min(1, chars / Math.max(400, Math.sqrt(area) * 2)) : 0),
    digitRatio: r3(chars ? digits / chars : 0),
    letterRatio: r3(chars ? letters / chars : 0),
    delimRatio: r3(chars ? delims / chars : 0),
    textLines: t ? t.split(/\n/).filter((l) => l.trim()).length : 0,
    uiWords: (t.match(UI_WORDS_RE) || []).length,
  };
}

// File-name cues (CleanShot, IMG_1234, plot.png). Weak priors only.
function namePart(fileName) {
  const name = fileBase(fileName);
  return {
    nameScreen: SCREEN_NAME_RE.test(name) ? 1 : 0,
    namePhoto: PHOTO_NAME_RE.test(name) ? 1 : 0,
    nameChart: CHART_NAME_RE.test(name) ? 1 : 0,
    nameDiagram: DIAGRAM_NAME_RE.test(name) ? 1 : 0,
    nameTable: TABLE_NAME_RE.test(name) ? 1 : 0,
  };
}

// Shape, palette and text cues from the 64x64 RGBA sample. Deterministic; one pass over 4096 pixels plus row and
// column scans. Returns a small plain object of numbers (stored on the index record as kindCues).
export function extractPixelCues({ rgba, sampleW = 64, sampleH = 64, w = 0, h = 0, text = "", fileName = "" } = {}) {
  const W = Math.max(1, sampleW | 0);
  const H = Math.max(1, sampleH | 0);
  const n = W * H;
  const px = rgba && rgba.length >= n * 4 ? rgba : null;
  const width = Number(w) > 0 ? Number(w) : W;
  const height = Number(h) > 0 ? Number(h) : H;
  const tc = { ...textPart(text, width * height), ...namePart(fileName) };
  if (!px) return { ok: 0, aspect: r3(width / height), ...tc };
  const lum = new Float32Array(n);
  const hist4 = new Uint16Array(4096);
  const hist3 = new Uint16Array(512);
  let white = 0;
  let dark = 0;
  let sat = 0;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const r = px[p]; const g = px[p + 1]; const b = px[p + 2];
    const L = 0.299 * r + 0.587 * g + 0.114 * b;
    lum[i] = L;
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const c = mx - mn;
    if (L >= 225 && c < 28) white += 1;
    if (L < 60) dark += 1;
    if (c > 90 && mx > 80) sat += 1;
    hist4[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)] += 1;
    hist3[((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)] += 1;
  }
  let modeBin = 0;
  let unique = 0;
  for (let i = 0; i < 4096; i += 1) {
    if (hist4[i]) unique += 1;
    if (hist4[i] > hist4[modeBin]) modeBin = i;
  }
  let entropy = 0;
  for (let i = 0; i < 512; i += 1) {
    if (!hist3[i]) continue;
    const q = hist3[i] / n;
    entropy -= q * Math.log2(q);
  }
  // Background: the mean colour of the pixels in the most common 4-bit bucket.
  let br = 0; let bg = 0; let bb = 0; let bn = 0;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    if ((((px[p] >> 4) << 8) | ((px[p + 1] >> 4) << 4) | (px[p + 2] >> 4)) !== modeBin) continue;
    br += px[p]; bg += px[p + 1]; bb += px[p + 2]; bn += 1;
  }
  br /= bn; bg /= bn; bb /= bn;
  const bgL = 0.299 * br + 0.587 * bg + 0.114 * bb;
  const bgChroma = Math.max(br, bg, bb) - Math.min(br, bg, bb);
  // Ink: pixels clearly apart from the background. Near: within a hair of it (paper, flat panels).
  const ink = new Uint8Array(n);
  // Faint: enough contrast for a rule or a grid line, which a resize blur fades below the ink bar.
  const faint = new Uint8Array(n);
  const dist = new Uint8Array(n);
  let inkN = 0;
  let near = 0;
  let inkLumSum = 0;
  let inkSat = 0;
  let cxSum = 0; let cySum = 0;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    const d = Math.max(Math.abs(px[p] - br), Math.abs(px[p + 1] - bg), Math.abs(px[p + 2] - bb));
    if (d <= 12) near += 1;
    dist[i] = d > 255 ? 255 : d;
    if (d > 22) faint[i] = 1;
    if (d > 40) {
      ink[i] = 1; inkN += 1; inkLumSum += lum[i];
      const mx = Math.max(px[p], px[p + 1], px[p + 2]); const mn = Math.min(px[p], px[p + 1], px[p + 2]);
      if (mx - mn > 70) inkSat += 1;
      cxSum += i % W; cySum += (i / W) | 0;
    }
  }
  // Flat: a pixel equal (within 3 per channel) to both its right and lower neighbour. Photos have almost none.
  let flat = 0;
  let loose = 0;
  let grainSum = 0;
  let grainN = 0;
  let edges = 0;
  for (let y = 0; y < H - 1; y += 1) {
    for (let x = 0; x < W - 1; x += 1) {
      const p = (y * W + x) * 4; const pr = p + 4; const pd = p + W * 4;
      const dr = Math.abs(px[p] - px[pr]) + Math.abs(px[p + 1] - px[pr + 1]) + Math.abs(px[p + 2] - px[pr + 2]);
      const dd = Math.abs(px[p] - px[pd]) + Math.abs(px[p + 1] - px[pd + 1]) + Math.abs(px[p + 2] - px[pd + 2]);
      if (dr <= 6 && dd <= 6) flat += 1;
      if (dr <= 15 && dd <= 15) loose += 1;
      if (dr <= 30 && ink[y * W + x] === 0 && ink[y * W + x + 1] === 0) { grainSum += dr; grainN += 1; }
      if (dr > 90 || dd > 90) edges += 1;
    }
  }
  const flatRatio = flat / ((W - 1) * (H - 1));
  // Rows and columns: thin long lines (1-2 px, most of the span), thick bands, and text-like rows.
  // A rule is a run of faint pixels that is even along its length (a blurred text row is not) and stands out enough.
  let ruleD = 0;
  const ruleRun = (start, step, count) => {
    let best = 0; let run = 0; let sum = 0; let sumL = 0; let sumL2 = 0;
    ruleD = 0;
    const close = () => {
      if (run > best && sum / run >= 30) {
        const mean = sumL / run;
        if (sumL2 / run - mean * mean < 400) { best = run; ruleD = sum / run; }
      }
      run = 0; sum = 0; sumL = 0; sumL2 = 0;
    };
    for (let k = 0, i = start; k < count; k += 1, i += step) {
      if (faint[i]) { run += 1; sum += dist[i]; sumL += lum[i]; sumL2 += lum[i] * lum[i]; } else if (run) close();
    }
    if (run) close();
    return best;
  };
  // Straight segments: even faint runs of 8 px or more that are not full rules (box edges, arrows, bars).
  let segs = 0;
  const countSegs = (start, step, count) => {
    let run = 0; let sum = 0; let sumL = 0; let sumL2 = 0;
    const close = () => {
      if (run >= 8 && run < count * 0.72 && sum / run >= 30) {
        const mean = sumL / run;
        if (sumL2 / run - mean * mean < 400) segs += 1;
      }
      run = 0; sum = 0; sumL = 0; sumL2 = 0;
    };
    for (let k = 0, i = start; k < count; k += 1, i += step) {
      if (faint[i]) { run += 1; sum += dist[i]; sumL += lum[i]; sumL2 += lum[i] * lum[i]; } else if (run) close();
    }
    if (run) close();
  };
  for (let y = 0; y < H; y += 1) countSegs(y * W, 1, W);
  for (let x = 0; x < W; x += 1) countSegs(x, W, H);
  const rowInk = new Float32Array(H);
  const rowRun = new Float32Array(H);
  const rowRunD = new Float32Array(H);
  for (let y = 0; y < H; y += 1) {
    let c = 0;
    for (let x = 0; x < W; x += 1) if (ink[y * W + x]) c += 1;
    rowInk[y] = c / W; rowRun[y] = ruleRun(y * W, 1, W) / W; rowRunD[y] = ruleD;
  }
  const colRun = new Float32Array(W);
  const colInk = new Float32Array(W);
  for (let x = 0; x < W; x += 1) {
    let c = 0;
    for (let y = 0; y < H; y += 1) if (ink[y * W + x]) c += 1;
    colInk[x] = c / H; colRun[x] = ruleRun(x, W, H) / H;
  }
  const groups = (runs, min, lineMax) => {
    let lines = 0; let bands = 0; let first = -1; let last = -1; let i = 0;
    const L = runs.length;
    while (i < L) {
      if (runs[i] < min) { i += 1; continue; }
      let j = i;
      while (j + 1 < L && runs[j + 1] >= min) j += 1;
      if (j - i + 1 <= lineMax) { lines += 1; if (first < 0) first = i; last = j; } else bands += 1;
      i = j + 1;
    }
    return { lines, bands, first, last };
  };
  const hl = groups(rowRun, 0.72, 2);
  // Strong rules (a table's or a chart's) against faint ones (ruled note paper, light chart grid).
  const strongRows = new Float32Array(H);
  for (let y = 0; y < H; y += 1) strongRows[y] = rowRunD[y] >= 50 ? rowRun[y] : 0;
  const hlStrong = groups(strongRows, 0.72, 2);
  const vl = groups(colRun, 0.6, 2);
  // An L-shaped axis: a long vertical line in the left third and a long horizontal one in the lower part.
  let vLeft = -1;
  for (let x = 0; x < Math.floor(W / 3); x += 1) if (colRun[x] >= 0.6 && colInk[x] < 0.95) { vLeft = x; break; }
  let hLow = -1;
  for (let y = H - 1; y >= Math.floor(H * 0.55); y -= 1) if (rowRun[y] >= 0.6 && rowInk[y] < 0.95) { hLow = y; break; }
  let axis = 0;
  if (vLeft >= 0 && hLow >= 0) {
    // The two lines meet near the corner.
    let meet = 0;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const yy = hLow + dy; const xx = vLeft + dx;
      if (yy >= 0 && yy < H && xx >= 0 && xx < W && faint[yy * W + xx]) meet += 1;
    }
    axis = meet >= 3 ? 1 : 0.5;
  }
  // Text rows: rows with some ink in short pieces, alternating with blank rows (printed lines after a downscale).
  // Columns inked in almost every row (a sidebar, a frame) are left out, so the rows beside them still read as blank.
  const rowText = new Float32Array(H);
  let solidCols = 0;
  for (let x = 0; x < W; x += 1) if (colInk[x] >= 0.8) solidCols += 1;
  for (let y = 0; y < H; y += 1) {
    if (!solidCols) { rowText[y] = rowInk[y]; continue; }
    let c = 0;
    for (let x = 0; x < W; x += 1) if (ink[y * W + x] && colInk[x] < 0.8) c += 1;
    rowText[y] = c / Math.max(1, W - solidCols);
  }
  let bandsT = 0; let inRow = false; let textRows = 0;
  for (let y = 0; y < H; y += 1) {
    const isText = rowText[y] >= 0.12 && rowRun[y] < 0.5;
    const isBlank = rowText[y] < 0.05;
    if (isText) { textRows += 1; if (!inRow) { bandsT += 1; inRow = true; } } else if (isBlank) inRow = false;
  }
  // Border: share of the outer 2 px frame that sits on the background.
  let bOn = 0; let bAll = 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (x > 1 && y > 1 && x < W - 2 && y < H - 2) continue;
    bAll += 1;
    if (!ink[y * W + x]) bOn += 1;
  }
  // Top chrome: a full-width band of a colour other than the background from the very first row (title bar, app bar).
  let topBar = 0;
  for (let y = 0; y < Math.min(10, H); y += 1) { if (rowInk[y] >= 0.85 || rowRun[y] >= 0.85) topBar += 1; else break; }
  let solidTop = 0;
  for (let y = 0; y < Math.min(8, H); y += 1) {
    let same = 0;
    const p0 = y * W * 4;
    for (let x = 1; x < W; x += 1) {
      const p = p0 + x * 4;
      if (Math.abs(px[p] - px[p0]) + Math.abs(px[p + 1] - px[p0 + 1]) + Math.abs(px[p + 2] - px[p0 + 2]) <= 12) same += 1;
    }
    if (same / (W - 1) > 0.8 && Math.max(Math.abs(px[p0] - br), Math.abs(px[p0 + 1] - bg), Math.abs(px[p0 + 2] - bb)) > 8) solidTop += 1;
    else break;
  }
  // Vertical panel edges (sidebars): columns where most rows change colour sharply to the next column.
  let panelEdges = 0;
  for (let x = 1; x < W - 2; x += 1) {
    let c = 0;
    for (let y = 0; y < H; y += 1) {
      const p = (y * W + x) * 4; const q = p + 4;
      if (Math.abs(px[p] - px[q]) + Math.abs(px[p + 1] - px[q + 1]) + Math.abs(px[p + 2] - px[q + 2]) > 30) c += 1;
    }
    if (c / H >= 0.85) panelEdges += 1;
  }
  // Ink spread: centroid offset from the middle and the ink's row coverage.
  const cx = inkN ? cxSum / inkN / (W - 1) : 0.5;
  const cy = inkN ? cySum / inkN / (H - 1) : 0.5;
  let inkRows = 0;
  for (let y = 0; y < H; y += 1) if (rowInk[y] > 0.02) inkRows += 1;
  // Stroke texture: ink pixels with exactly 1-2 ink neighbours among 8 (thin curves) vs solid blobs.
  let thin = 0;
  for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
    const i = y * W + x;
    if (!ink[i]) continue;
    const k = ink[i - 1] + ink[i + 1] + ink[i - W] + ink[i + W] + ink[i - W - 1] + ink[i - W + 1] + ink[i + W - 1] + ink[i + W + 1];
    if (k >= 1 && k <= 3) thin += 1;
  }
  // Ink components (8-connected, at least 2 px): a logo is one or two blobs, a diagram many boxes, arrows and labels.
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  let comps = 0;
  let largest = 0;
  for (let s = 0; s < n; s += 1) {
    if (!ink[s] || seen[s]) continue;
    let top = 0; let size = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const i = stack[--top]; size += 1;
      const x = i % W; const y = (i / W) | 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= W) continue;
          const j = yy * W + xx;
          if (ink[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
        }
      }
    }
    if (size >= 2) comps += 1;
    if (size > largest) largest = size;
  }
  return {
    ok: 1,
    w: Number(w) > 0 ? Math.round(Number(w)) : 0,
    h: Number(h) > 0 ? Math.round(Number(h)) : 0,
    components: comps,
    largestComp: r3(inkN ? largest / inkN : 0),
    aspect: r3(width / height),
    whiteRatio: r3(white / n),
    darkRatio: r3(dark / n),
    darkInkRatio: r3(bgL > 170 && inkN ? (inkN / n) * (1 - inkLumSum / inkN / 255) : 0),
    flatRatio: r3(flatRatio),
    looseFlat: r3(loose / ((W - 1) * (H - 1))),
    bgGrain: r3(grainN ? grainSum / grainN / 3 : 0),
    edgeRatio: r3(edges / ((W - 1) * (H - 1))),
    colorEntropy: r3(entropy / 9),
    highSatRatio: r3(sat / n),
    uniqueBuckets: r3(Math.min(1, unique / 1000)),
    bgShare: r3(near / n),
    bgL: r3(bgL / 255),
    bgChroma: r3(bgChroma / 255),
    inkRatio: r3(inkN / n),
    inkSat: r3(inkN ? inkSat / inkN : 0),
    thinInk: r3(inkN ? thin / inkN : 0),
    hLines: hl.lines,
    hLinesStrong: hlStrong.lines,
    segments: segs,
    vLines: vl.lines,
    hBands: hl.bands,
    axisLineScore: r3(axis),
    gridScore: r3(Math.min(1, hl.lines / 5) * Math.min(1, vl.lines / 3)),
    textLineBandScore: r3(Math.min(1, bandsT / 12) * ramp(textRows / H, 0.15, 0.4)),
    textBands: bandsT,
    borderUniformity: r3(bAll ? bOn / bAll : 0),
    topBar: Math.max(topBar, solidTop),
    panelEdges,
    inkCx: r3(cx),
    inkCy: r3(cy),
    inkRowCover: r3(inkRows / H),
    ...tc,
  };
}

// Per-kind bars: a kind is emitted only when its score and its lead over the runner-up both clear them.
// Calibrated on the procedural benchmark in test/fixtures/image-kind-bench.js for at least 9 in 10 right per kind.
// Bars sit above what the benchmark needs (it reaches 0.97 precision at 0.3): real pictures are messier.
export const KIND_THRESHOLDS = Object.freeze({
  photo: 0.5, screenshot: 0.5, chart: 0.5, diagram: 0.5, table: 0.5, page: 0.5, handwriting: 0.55, cover: 0.5,
});
export const KIND_MIN_MARGIN = Object.freeze({
  photo: 0.2, screenshot: 0.2, chart: 0.2, diagram: 0.25, table: 0.2, page: 0.2, handwriting: 0.25, cover: 0.2,
});
// How much the CLIP prototype vote counts per kind. Zero-shot CLIP was right for photo, page, handwriting and cover
// in the live study, and mixed up the flat graphic kinds (chart, screenshot, diagram, table) with each other.
const CLIP_WEIGHT = Object.freeze({
  photo: 0.45, page: 0.45, handwriting: 0.45, cover: 0.45, screenshot: 0.2, chart: 0.2, diagram: 0.2, table: 0.2,
});
const CLIP_SCALE = 100;
const CLIP_TRUSTED = new Set(["photo", "page", "handwriting", "cover"]);
// CLIP alone reaches a trusted kind's bar only when it is sure (0.75 x p >= 0.5 needs p >= 0.67); the flat graphic kinds
// it mixes up never reach theirs on CLIP alone (0.45 x p < 0.5).
const CLIP_ALONE = 0.75;

// Scores in [0, 1] per kind from the cues alone. Calibrated on both the procedural benchmark and a
// hand-labelled sample of real Readwisenotes pictures (v3.65.0).
export function cueScores(c, { w = 0, h = 0 } = {}) {
  const s = { photo: 0, screenshot: 0, chart: 0, diagram: 0, table: 0, page: 0, handwriting: 0, cover: 0 };
  if (!c || !c.ok) return s;
  const W = Number(w) > 0 ? Number(w) : (Number(c.w) > 0 ? Number(c.w) : 0);
  const H = Number(h) > 0 ? Number(h) : (Number(c.h) > 0 ? Number(c.h) : 0);
  const hasDim = W > 0 && H > 0;
  const minD = hasDim ? Math.min(W, H) : 9999;
  const maxD = hasDim ? Math.max(W, H) : 9999;
  // Tiny thumbnails (e.g., 100x100 podcast icons, 130x200 book covers, 19x86 slivers) are not full photos,
  // screenshots, charts, pages or diagrams.
  const notTiny = !hasDim || (minD >= 140 && maxD >= 220);
  const notSliver = !(c.aspect > 0 && (c.aspect < 0.35 || c.aspect > 3.2));
  const fullSize = notTiny && notSliver;
  const light = ramp(c.bgL, 0.8, 0.92);
  const plain = ramp(c.bgShare, 0.38, 0.55);
  // Graphic: few colours on one ground. Survives resize blur and JPEG grain, unlike pixel-exact flatness.
  const graphic = (1 - ramp(c.colorEntropy, 0.25, 0.4)) * (1 - ramp(c.uniqueBuckets, 0.08, 0.15));
  const flat = Math.max(ramp(c.flatRatio, 0.45, 0.65), ramp(c.looseFlat, 0.6, 0.75));
  const lines = Math.max(c.hLines || 0, 0);
  const isSquare = c.aspect >= 0.93 && c.aspect <= 1.07;
  const centered = (1 - ramp(Math.abs(c.inkCx - 0.5), 0.04, 0.1)) * (1 - ramp(Math.abs(c.inkCy - 0.5), 0.16, 0.26));
  const tightCenter = (1 - ramp(Math.abs(c.inkCx - 0.5), 0.02, 0.06)) * (1 - ramp(Math.abs(c.inkCy - 0.5), 0.03, 0.08));
  const squareCover = (isSquare ? 1 : 0) * tightCenter * ramp(c.bgShare, 0.7, 0.85) * flat
    * ramp(c.inkRatio, 0.04, 0.08) * (1 - ramp(c.inkRatio, 0.4, 0.55)) * ramp(c.inkSat, 0.2, 0.35)
    * (1 - ramp(c.textBands, 5, 8)) * (1 - ramp(lines, 1, 2));
  s.photo = (notTiny ? 1 : 0) * ramp(c.colorEntropy, 0.3, 0.45) * (1 - ramp(c.flatRatio, 0.15, 0.4)) * ramp(c.uniqueBuckets, 0.06, 0.14)
    * (1 - ramp(c.bgShare, 0.35, 0.6)) * (1 - ramp(c.edgeRatio, 0.25, 0.45));
  const screenChrome = Math.max(
    ramp(c.topBar, 1.5, 3),
    (c.uiWords >= 2 || c.nameScreen ? 0.85 : 0) * ramp(c.panelEdges, 0.5, 1.5),
  );
  s.screenshot = (fullSize ? 1 : 0) * graphic * ramp(c.bgShare, 0.35, 0.5)
    * screenChrome
    * ramp(c.textBands + 2 * Math.min(3, c.uiWords || 0), 4, 9)
    * (1 - 0.8 * c.axisLineScore) * (1 - ramp(c.gridScore, 0.3, 0.6)) * (1 - ramp(lines, 2, 4));
  s.chart = (fullSize ? 1 : 0) * ramp(c.axisLineScore, 0.4, 1) * plain * light * (1 - ramp(c.gridScore, 0.3, 0.6)) * (1 - ramp(lines, 3, 5))
    * (0.6 + 0.4 * ramp(c.inkSat, 0.15, 0.4));
  s.table = (notTiny ? 1 : 0) * plain * light * Math.max(ramp(c.gridScore, 0.3, 0.8), 0.85 * ramp(lines, 3, 6))
    * (1 - 0.5 * ramp(c.inkSat, 0.3, 0.6));
  const portrait = c.aspect > 0 && c.aspect < 0.9 ? 1 : 0.8;
  s.page = (fullSize ? 1 : 0) * light * graphic * ramp(c.bgShare, 0.4, 0.55) * ramp(c.textBands, 8, 14) * (1 - ramp(c.inkSat, 0.15, 0.35))
    * (1 - ramp(lines, 1, 3)) * (1 - ramp(c.vLines, 1, 2)) * (1 - ramp(c.topBar, 1, 3)) * (1 - ramp(c.panelEdges, 0.5, 2))
    * (1 - ramp(c.segments || 0, 1.5, 4.5)) * portrait;
  // Handwriting: sparse uneven strokes on paper with grain (a photo or a scan); ruled paper lines are faint.
  s.handwriting = (fullSize ? 1 : 0) * light * graphic * ramp(c.bgShare, 0.5, 0.7) * (1 - ramp(c.flatRatio, 0.45, 0.7)) * ramp(c.bgGrain, 1.0, 1.6)
    * ramp(c.inkRatio, 0.01, 0.03) * (1 - ramp(c.inkRatio, 0.2, 0.3)) * (1 - ramp(c.textBands, 5, 8))
    * (1 - ramp(c.vLines, 0.5, 1.5)) * (1 - ramp(c.hLinesStrong || 0, 0.5, 1.5)) * (1 - c.axisLineScore)
    * (1 - ramp(c.colorEntropy, 0.25, 0.35)) * (1 - ramp(c.segments || 0, 3, 6));
  const solidGround = Math.max(flat, ramp(c.bgShare, 0.75, 0.88));
  const coverShape = c.aspect >= 0.58 && c.aspect <= 0.78 ? 1 : (c.aspect >= 0.9 && c.aspect <= 1.12 ? 0.9 : 0.4);
  const colouredGround = Math.max(ramp(c.bgChroma, 0.1, 0.22), ramp(1 - c.bgL, 0.35, 0.6));
  const solidCover = colouredGround * ramp(c.bgShare, 0.6, 0.8) * solidGround * centered * ramp(c.inkRatio, 0.03, 0.06)
    * (1 - ramp(c.textBands, 5, 9)) * (1 - ramp(c.topBar, 1, 3)) * (1 - ramp(c.panelEdges, 0.5, 2)) * (1 - ramp(lines, 1, 2));
  const logo = light * (c.aspect >= 0.85 && c.aspect <= 1.18 ? 1 : 0) * ramp(c.bgShare, 0.6, 0.75) * centered
    * ramp(c.inkSat, 0.5, 0.8) * ramp(c.inkRatio, 0.04, 0.08) * (1 - ramp(c.inkRatio, 0.4, 0.55)) * (1 - ramp(c.thinInk, 0.12, 0.25))
    * (1 - ramp(c.textBands, 4, 7)) * (1 - ramp(lines, 1, 2));
  s.cover = Math.max(solidCover * coverShape, logo * coverShape, squareCover * 0.9);
  const diagShape = c.aspect >= 0.55 && c.aspect <= 2.3 ? 1 : 0;
  const diagSpread = ramp(c.inkCy, 0.24, 0.34) * (1 - ramp(c.inkCy, 0.7, 0.8));
  s.diagram = (fullSize ? 1 : 0) * diagShape * diagSpread * light * ramp(c.bgShare, 0.75, 0.88) * flat * ramp(c.inkRatio, 0.02, 0.05) * (1 - ramp(c.inkRatio, 0.25, 0.4))
    * (1 - ramp(c.textBands, 6, 10)) * (1 - c.axisLineScore) * (1 - ramp(lines, 1, 3)) * (1 - ramp(c.vLines, 1, 3))
    * (1 - ramp(c.topBar, 1, 3)) * (1 - Math.max(logo, squareCover)) * (1 - ramp(c.bgGrain, 1.6, 2.6)) * ramp(c.segments || 0, 1.5, 4);
  // Text and file-name priors: small nudges, never enough on their own.
  if (c.textChars >= 40) {
    const numeric = ramp(c.digitRatio, 0.25, 0.5);
    s.table = Math.min(1, s.table + 0.12 * numeric * (s.table > 0.2 ? 1 : 0) + 0.06 * ramp(c.delimRatio, 0.02, 0.06));
    s.chart = Math.min(1, s.chart + 0.06 * numeric * (s.chart > 0.2 ? 1 : 0));
    if (c.textChars >= 300 && c.letterRatio > 0.7 && s.page > 0.2) s.page = Math.min(1, s.page + 0.1);
    if (c.uiWords >= 2 && s.screenshot > 0.2) s.screenshot = Math.min(1, s.screenshot + 0.08);
  }
  if (c.nameScreen && s.screenshot > 0.2) s.screenshot = Math.min(1, s.screenshot + 0.1);
  if (c.namePhoto && s.photo > 0.2) s.photo = Math.min(1, s.photo + 0.1);
  if (c.nameChart && s.chart > 0.2) s.chart = Math.min(1, s.chart + 0.08);
  if (c.nameTable && s.table > 0.2) s.table = Math.min(1, s.table + 0.08);
  if (c.nameDiagram && s.diagram > 0.2) s.diagram = Math.min(1, s.diagram + 0.06);
  return s;
}

function unit(vec) {
  if (!vec || typeof vec.length !== "number" || vec.length !== KIND_PROTO_DIM) return null;
  let sum = 0;
  for (let i = 0; i < KIND_PROTO_DIM; i += 1) {
    const v = vec[i];
    if (!Number.isFinite(v)) return null;
    sum += v * v;
  }
  return sum > 0 ? 1 / Math.sqrt(sum) : null;
}

// Softmax over cosine to each kind's text prototype (CLIP's logit scale), or null without a usable 512-d vector.
export function clipKindProbs(vector) {
  const inv = unit(vector);
  if (inv == null) return null;
  const protos = decodeProtos();
  const logits = {};
  let max = -Infinity;
  for (const id of IMAGE_KIND_IDS) {
    const p = protos[id];
    let d = 0;
    for (let i = 0; i < KIND_PROTO_DIM; i += 1) d += p[i] * vector[i];
    logits[id] = d * inv * CLIP_SCALE;
    if (logits[id] > max) max = logits[id];
  }
  let z = 0;
  for (const id of IMAGE_KIND_IDS) { logits[id] = Math.exp(logits[id] - max); z += logits[id]; }
  for (const id of IMAGE_KIND_IDS) logits[id] /= z;
  return logits;
}

function topTwo(scores) {
  let best = ""; let bestV = -1; let second = -1;
  for (const id of IMAGE_KIND_IDS) {
    const v = scores[id] || 0;
    if (v > bestV) { second = bestV; bestV = v; best = id; } else if (v > second) second = v;
  }
  return { best, bestV: Math.max(0, bestV), second: Math.max(0, second) };
}

// { kind, confidence, margin, scores, method }. kind is "" when no kind clears its bars.
export function classifyImageKind({ cues = null, vector = null, text = "", fileName = "", w = 0, h = 0 } = {}) {
  let c = cues && typeof cues === "object" ? cues : null;
  // Text read later (OCR) or a known file name refresh only their own cues; stored shape cues stay as they are.
  if (c && typeof text === "string" && text) c = { ...c, ...textPart(text, 0) };
  if (c && fileName) c = { ...c, ...namePart(fileName) };
  const cue = cueScores(c, { w, h });
  const clip = clipKindProbs(vector);
  const hasCues = Boolean(c && c.ok);
  const W = Number(w) > 0 ? Number(w) : (Number(c?.w) > 0 ? Number(c.w) : 0);
  const H = Number(h) > 0 ? Number(h) : (Number(c?.h) > 0 ? Number(c.h) : 0);
  const hasDim = W > 0 && H > 0;
  const notTiny = !hasDim || (Math.min(W, H) >= 140 && Math.max(W, H) >= 220);
  const lightGraphic = hasCues && notTiny && c.bgL >= 0.75 && c.bgShare >= 0.45 && Math.max(c.flatRatio, c.looseFlat) >= 0.4;
  let scores = cue;
  let method = "cues";
  if (clip && hasCues) {
    method = "fused";
    scores = {};
    for (const id of IMAGE_KIND_IDS) {
      let v = (1 - CLIP_WEIGHT[id]) * cue[id] + CLIP_WEIGHT[id] * clip[id];
      // A kind CLIP gets right may carry the picture alone, gated on basic pixel sanity (e.g. a dark book cover is
      // not a printed page, and a tiny book/podcast thumbnail is not a photo) and no competing shape cue.
      if (CLIP_TRUSTED.has(id)) {
        const sane = id === "page" ? (c.bgL >= 0.72 && notTiny) : id === "photo" ? notTiny : true;
        if (sane) {
          let other = 0;
          for (const k of IMAGE_KIND_IDS) if (k !== id && cue[k] > other) other = cue[k];
          v = Math.max(v, CLIP_ALONE * clip[id] * (1 - other));
        }
      } else if (lightGraphic && clip[id] >= 0.8) {
        // High-confidence CLIP for flat graphic kinds (chart, diagram, table, screenshot), gated on real graphic pixel
        // sanity, non-square-cover geometry, and (for tables) visible ruling/grid structure.
        const notSqCover = !(c.aspect >= 0.93 && c.aspect <= 1.07 && Math.abs(c.inkCx - 0.5) < 0.06 && c.textBands < 6);
        const tableStruct = id !== "table" || (c.hLines || 0) >= 1 || (c.vLines || 0) >= 1 || (c.panelEdges || 0) >= 1;
        if (notSqCover && tableStruct) {
          let other = 0;
          for (const k of IMAGE_KIND_IDS) if (k !== id && cue[k] > other) other = cue[k];
          v = Math.max(v, 0.72 * clip[id] * (1 - 0.5 * other));
        }
      }
      scores[id] = v;
    }
  } else if (clip) {
    method = "clip";
    scores = {};
    for (const id of IMAGE_KIND_IDS) scores[id] = CLIP_TRUSTED.has(id) ? CLIP_ALONE * clip[id] : 0.45 * clip[id];
  }
  const out = {};
  for (const id of IMAGE_KIND_IDS) out[id] = r3(scores[id]);
  const { best, bestV, second } = topTwo(scores);
  const margin = bestV - second;
  const kind = best && bestV >= KIND_THRESHOLDS[best] && margin >= KIND_MIN_MARGIN[best] ? best : "";
  return { kind, confidence: r3(bestV), margin: r3(margin), scores: out, method };
}
