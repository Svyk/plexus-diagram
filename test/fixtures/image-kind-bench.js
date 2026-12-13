// IMG-1: a procedural, labelled benchmark of 64x64 RGBA picture samples (what image-index.js decodeSample gives).
// Seeded, so every run draws the same pictures. Label "" marks an ambiguous picture that must not get a kind.

const S = 64;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

function canvas(rgb) {
  const px = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < px.length; i += 4) { px[i] = rgb[0]; px[i + 1] = rgb[1]; px[i + 2] = rgb[2]; px[i + 3] = 255; }
  return px;
}
function set(px, x, y, rgb, a = 1) {
  if (x < 0 || y < 0 || x >= S || y >= S) return;
  const i = (y * S + x) * 4;
  px[i] = clamp(px[i] * (1 - a) + rgb[0] * a);
  px[i + 1] = clamp(px[i + 1] * (1 - a) + rgb[1] * a);
  px[i + 2] = clamp(px[i + 2] * (1 - a) + rgb[2] * a);
}
function rect(px, x0, y0, x1, y1, rgb, a = 1) {
  for (let y = Math.max(0, y0); y < Math.min(S, y1); y += 1) for (let x = Math.max(0, x0); x < Math.min(S, x1); x += 1) set(px, x, y, rgb, a);
}
function outline(px, x0, y0, x1, y1, rgb) {
  for (let x = x0; x < x1; x += 1) { set(px, x, y0, rgb); set(px, x, y1 - 1, rgb); }
  for (let y = y0; y < y1; y += 1) { set(px, x0, y, rgb); set(px, x1 - 1, y, rgb); }
}
function line(px, x0, y0, x1, y1, rgb, a = 1) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i += 1) set(px, Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), rgb, a);
}
function disc(px, cx, cy, r, rgb, a = 1) {
  for (let y = Math.floor(cy - r); y <= cy + r; y += 1) for (let x = Math.floor(cx - r); x <= cx + r; x += 1) {
    if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(px, x, y, rgb, a);
  }
}
function noise(px, r, amt) {
  for (let i = 0; i < px.length; i += 4) {
    const n = (r() - 0.5) * 2 * amt;
    px[i] = clamp(px[i] + n); px[i + 1] = clamp(px[i + 1] + n + (r() - 0.5) * amt * 0.6); px[i + 2] = clamp(px[i + 2] + n + (r() - 0.5) * amt * 0.6);
  }
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const hsv = (h, s, v) => {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
};
// Text after a 64 px downscale: short mid-grey dashes along a row.
function textRow(px, r, x0, x1, y, rgb, fill = 0.8) {
  let x = x0;
  while (x < x1) {
    const word = 2 + Math.floor(r() * 5);
    if (r() < fill) for (let i = 0; i < word && x + i < x1; i += 1) set(px, x + i, y, rgb, 0.65 + r() * 0.35);
    x += word + 1;
  }
}

function photo(r) {
  const variant = Math.floor(r() * 4);
  const px = canvas([0, 0, 0]);
  const top = hsv(r() * 360, 0.2 + r() * 0.6, 0.4 + r() * 0.6);
  const bot = hsv(r() * 360, 0.2 + r() * 0.7, 0.15 + r() * 0.6);
  const horizon = 20 + Math.floor(r() * 30);
  for (let y = 0; y < S; y += 1) for (let x = 0; x < S; x += 1) {
    const t = y < horizon ? y / horizon : (y - horizon) / (S - horizon);
    const c = y < horizon ? top.map((v, k) => v * (1 - 0.4 * t) + bot[k] * 0.4 * t) : bot.map((v) => v * (0.7 + 0.5 * t));
    const wob = Math.sin(x * (0.2 + variant * 0.1) + y * 0.3) * 18 + Math.sin(x * 0.07 - y * 0.11) * 14;
    set(px, x, y, c.map((v) => v + wob));
  }
  const blobs = 2 + Math.floor(r() * 5);
  for (let b = 0; b < blobs; b += 1) {
    const cx = r() * S; const cy = r() * S; const rad = 5 + r() * 16; const col = hsv(r() * 360, 0.3 + r() * 0.6, 0.2 + r() * 0.8);
    for (let y = 0; y < S; y += 1) for (let x = 0; x < S; x += 1) {
      const d = Math.hypot(x - cx, y - cy) / rad;
      if (d < 1) set(px, x, y, col, (1 - d * d) * 0.85);
    }
  }
  noise(px, r, 6 + r() * 14);
  const w = pick(r, [4032, 3024, 1600, 1080, 4000]);
  const h = pick(r, [3024, 4032, 1200, 1350, 2250]);
  return { px, w, h };
}

function screenshot(r) {
  const dark = r() < 0.35;
  const bg = dark ? pick(r, [[30, 30, 30], [24, 26, 33], [40, 42, 54]]) : pick(r, [[255, 255, 255], [246, 247, 249], [250, 250, 250]]);
  const px = canvas(bg);
  const bar = dark ? [55, 57, 66] : pick(r, [[59, 89, 152], [236, 236, 236], [29, 161, 242], [44, 62, 80], [225, 228, 232]]);
  const barH = 3 + Math.floor(r() * 4);
  rect(px, 0, 0, S, barH, bar);
  const side = r() < 0.75;
  const sideW = side ? 10 + Math.floor(r() * 10) : 0;
  if (side) rect(px, 0, barH, sideW, S, dark ? [37, 38, 45] : pick(r, [[240, 242, 245], [33, 37, 41], [248, 249, 250], [52, 58, 64]]));
  const ink = dark ? [200, 200, 205] : [60, 64, 70];
  for (let y = barH + 3; y < S - 2; y += 3 + Math.floor(r() * 3)) textRow(px, r, sideW + 3, S - 3 - Math.floor(r() * 20), y, ink, 0.75);
  if (side) for (let y = barH + 4; y < S - 4; y += 5) textRow(px, r, 2, sideW - 2, y, dark ? [150, 150, 160] : [110, 115, 120], 0.9);
  const buttons = Math.floor(r() * 4);
  const accent = hsv(r() * 360, 0.6 + r() * 0.3, 0.7 + r() * 0.3);
  for (let i = 0; i < buttons; i += 1) {
    const x = sideW + 4 + Math.floor(r() * (S - sideW - 16)); const y = barH + 6 + Math.floor(r() * (S - barH - 12));
    rect(px, x, y, x + 8 + Math.floor(r() * 6), y + 3, accent);
  }
  if (r() < 0.5) { const x = sideW + 4; rect(px, x, barH + 4, S - 4, barH + 14, dark ? [45, 47, 56] : [241, 243, 246]); outline(px, x, barH + 4, S - 4, barH + 14, dark ? [70, 72, 80] : [218, 220, 224]); }
  const phone = r() < 0.25;
  return { px, w: phone ? 1170 : pick(r, [2880, 1920, 1440, 2560]), h: phone ? 2532 : pick(r, [1800, 1080, 900, 1600]) };
}

function chart(r) {
  const bg = pick(r, [[255, 255, 255], [255, 255, 255], [250, 250, 250], [245, 246, 248]]);
  const px = canvas(bg);
  const x0 = 7 + Math.floor(r() * 4); const yb = 53 + Math.floor(r() * 4); const top = 4 + Math.floor(r() * 4);
  if (r() < 0.6) for (let y = yb - 8; y > top; y -= 8 + Math.floor(r() * 3)) line(px, x0, y, S - 3, y, [225, 227, 230]);
  const axis = pick(r, [[60, 60, 60], [120, 120, 120], [30, 30, 30]]);
  line(px, x0, top, x0, yb, axis);
  line(px, x0, yb, S - 3, yb, axis);
  for (let y = top + 2; y < yb; y += 8) line(px, x0 - 4, y, x0 - 2, y, [120, 120, 120]);
  for (let x = x0 + 6; x < S - 4; x += 10) line(px, x, yb + 2, x + 2, yb + 2, [120, 120, 120]);
  const style = Math.floor(r() * 3);
  const base = r() * 360;
  if (style === 0) {
    const n = 3 + Math.floor(r() * 6); const bw = Math.floor((S - x0 - 8) / n) - 2;
    for (let i = 0; i < n; i += 1) {
      const h = 6 + Math.floor(r() * (yb - top - 8));
      rect(px, x0 + 3 + i * (bw + 2), yb - h, x0 + 3 + i * (bw + 2) + bw, yb, hsv((base + (r() < 0.5 ? 0 : i * 40)) % 360, 0.55 + r() * 0.35, 0.6 + r() * 0.35));
    }
  } else if (style === 1) {
    const series = 1 + Math.floor(r() * 3);
    for (let s = 0; s < series; s += 1) {
      const col = hsv((base + s * 110) % 360, 0.7, 0.8);
      let py = top + 5 + r() * (yb - top - 10);
      for (let x = x0 + 2; x < S - 4; x += 3) {
        const ny = Math.max(top + 1, Math.min(yb - 2, py + (r() - 0.5) * 10));
        line(px, x, Math.round(py), x + 3, Math.round(ny), col); line(px, x, Math.round(py) + 1, x + 3, Math.round(ny) + 1, col, 0.6);
        py = ny;
      }
    }
  } else {
    const col = hsv(base, 0.7, 0.8); const n = 25 + Math.floor(r() * 30);
    for (let i = 0; i < n; i += 1) disc(px, x0 + 3 + r() * (S - x0 - 8), top + 3 + r() * (yb - top - 6), 1.2, col);
  }
  return { px, w: pick(r, [1200, 800, 1600, 640]), h: pick(r, [800, 600, 900, 480]) };
}

function diagram(r) {
  const px = canvas(pick(r, [[255, 255, 255], [255, 255, 255], [252, 252, 250]]));
  const n = 3 + Math.floor(r() * 4);
  const boxes = [];
  const fillish = r() < 0.6;
  for (let i = 0; i < n; i += 1) {
    const w = 12 + Math.floor(r() * 10); const h = 7 + Math.floor(r() * 5);
    const x = 3 + Math.floor(r() * (S - w - 6)); const y = 3 + Math.floor(r() * (S - h - 6));
    if (boxes.some((b) => x < b.x + b.w + 3 && b.x < x + w + 3 && y < b.y + b.h + 3 && b.y < y + h + 3)) continue;
    boxes.push({ x, y, w, h });
    if (fillish) rect(px, x, y, x + w, y + h, hsv(r() * 360, 0.15 + r() * 0.3, 0.92 + r() * 0.08));
    outline(px, x, y, x + w, y + h, pick(r, [[50, 50, 50], [90, 90, 120], [40, 80, 160]]));
    textRow(px, r, x + 2, x + w - 2, y + Math.floor(h / 2), [70, 70, 70], 0.9);
  }
  for (let i = 1; i < boxes.length; i += 1) {
    const a = boxes[i - 1]; const b = boxes[i];
    const ax = a.x + a.w / 2; const ay = a.y + a.h; const bx = b.x + b.w / 2; const by = b.y;
    line(px, Math.round(ax), Math.round(ay), Math.round(bx), Math.round(by), [80, 80, 80]);
    disc(px, bx, by - 1, 1.2, [80, 80, 80]);
  }
  if (r() < 0.3) disc(px, 10 + r() * 44, 10 + r() * 44, 4, hsv(r() * 360, 0.4, 0.95));
  return { px, w: pick(r, [1400, 1000, 900, 1600]), h: pick(r, [1000, 800, 1100, 900]) };
}

function table(r) {
  const px = canvas([255, 255, 255]);
  const rowH = 5 + Math.floor(r() * 3);
  const lined = r() < 0.75;
  const headCol = pick(r, [[230, 232, 236], [52, 101, 164], [242, 242, 242], [221, 235, 247]]);
  rect(px, 2, 2, S - 2, 2 + rowH, headCol);
  const lineCol = pick(r, [[180, 180, 180], [120, 120, 120], [200, 204, 210]]);
  const cols = [2];
  let cx = 2;
  while (cx < S - 14) { cx += 10 + Math.floor(r() * 10); if (cx < S - 6) cols.push(cx); }
  cols.push(S - 3);
  let rowNo = 0;
  for (let y = 2 + rowH; y < S - 3; y += rowH) {
    if (!lined && rowNo % 2 === 0) rect(px, 2, y, S - 2, y + rowH, [244, 246, 249]);
    if (lined) line(px, 2, y, S - 3, y, lineCol);
    for (let c = 0; c < cols.length - 1; c += 1) textRow(px, r, cols[c] + 2, cols[c + 1] - 2, y + Math.floor(rowH / 2), [70, 70, 70], 0.7);
    rowNo += 1;
  }
  if (lined) for (const x of cols) line(px, x, 2, x, S - 4, lineCol);
  return { px, w: pick(r, [1200, 900, 1600]), h: pick(r, [800, 900, 700, 1200]) };
}

function page(r) {
  const px = canvas(pick(r, [[255, 255, 255], [252, 251, 247], [248, 248, 248]]));
  const m = 5 + Math.floor(r() * 4);
  const step = 2 + Math.floor(r() * 2);
  let y = m;
  if (r() < 0.5) { textRow(px, r, m + 6, S - m - 6, y, [30, 30, 30], 1); y += step * 2; }
  const ink = pick(r, [[60, 60, 60], [90, 90, 90], [40, 40, 40]]);
  const twoCol = r() < 0.3;
  while (y < S - m) {
    if (twoCol) { textRow(px, r, m, S / 2 - 2, y, ink, 0.92); textRow(px, r, S / 2 + 2, S - m, y, ink, 0.92); } else textRow(px, r, m, S - m - (r() < 0.15 ? 20 : 0), y, ink, 0.92);
    y += step;
    if (r() < 0.12) y += step;
  }
  if (r() < 0.2) noise(px, r, 4);
  return { px, w: pick(r, [1700, 2480, 1275]), h: pick(r, [2200, 3508, 1650]) };
}

function handwriting(r) {
  const paper = pick(r, [[255, 255, 255], [252, 248, 230], [250, 250, 245], [255, 253, 240]]);
  const px = canvas(paper);
  if (r() < 0.4) for (let y = 8; y < S; y += 7) line(px, 0, y, S - 1, y, [190, 210, 235], 0.5);
  noise(px, r, 3 + r() * 4);
  const ink = pick(r, [[25, 40, 120], [30, 30, 30], [20, 60, 160], [180, 30, 30]]);
  const thick = r() < 0.3 ? 2 : 1;
  const lines = 2 + Math.floor(r() * 5);
  for (let l = 0; l < lines; l += 1) {
    const base = 8 + l * (8 + Math.floor(r() * 4)) + (r() - 0.5) * 3;
    if (base > S - 6) break;
    let x = 4 + r() * 6; const end = S - 6 - r() * 20;
    let py = base;
    const f = 0.6 + r() * 0.8; const amp = 1.5 + r() * 2.5; const slope = (r() - 0.5) * 0.12;
    while (x < end) {
      const ny = base + Math.sin(x * f) * amp + (x - 4) * slope + (r() - 0.5) * 1.5;
      line(px, Math.round(x), Math.round(py), Math.round(x + 1), Math.round(ny), ink, 0.75 + r() * 0.25);
      if (thick > 1) line(px, Math.round(x), Math.round(py) + 1, Math.round(x + 1), Math.round(ny) + 1, ink, 0.6);
      py = ny; x += 1;
      if (r() < 0.08) x += 2 + r() * 3;
    }
  }
  return { px, w: pick(r, [3024, 4032, 1200]), h: pick(r, [4032, 3024, 1600]) };
}

function cover(r) {
  const variant = Math.floor(r() * 3);
  if (variant === 2) {
    const px = canvas([255, 255, 255]);
    const col = hsv(r() * 360, 0.7 + r() * 0.3, 0.6 + r() * 0.4);
    disc(px, 32, 28, 12 + r() * 6, col);
    if (r() < 0.5) disc(px, 32, 28, 6, [255, 255, 255]);
    rect(px, 18, 48, 46, 52, col);
    return { px, w: 512, h: 512 };
  }
  const bg = hsv(r() * 360, 0.4 + r() * 0.6, 0.15 + r() * 0.75);
  const px = canvas(bg);
  const fg = bg[0] + bg[1] + bg[2] > 400 ? [20, 20, 30] : [250, 248, 240];
  const ty = 12 + Math.floor(r() * 10);
  rect(px, 12, ty, 52, ty + 3, fg);
  rect(px, 16, ty + 5, 48, ty + 8, fg);
  if (r() < 0.6) disc(px, 32, 38, 8 + r() * 5, hsv(r() * 360, 0.5 + r() * 0.5, 0.5 + r() * 0.5));
  textRow(px, r, 22, 42, 56, fg, 1);
  if (r() < 0.4) noise(px, r, 4);
  return variant === 0 ? { px, w: 1000, h: 1500 } : { px, w: 1400, h: 1400 };
}

function ambiguous(r) {
  const v = Math.floor(r() * 5);
  if (v === 0) { const px = canvas([128, 128, 128]); noise(px, r, 120); return { px, w: 800, h: 600 }; }
  if (v === 1) { const g = 60 + Math.floor(r() * 140); return { px: canvas([g, g, g]), w: 400, h: 400 }; }
  if (v === 2) {
    const px = canvas([255, 255, 255]);
    const ph = photo(r).px;
    for (let i = 0; i < px.length / 2; i += 1) px[i] = ph[i];
    return { px, w: 1000, h: 1000 };
  }
  if (v === 3) {
    const px = canvas([255, 255, 255]);
    for (let i = 0; i < 12; i += 1) rect(px, Math.floor(r() * 56), Math.floor(r() * 56), Math.floor(r() * 56) + 8, Math.floor(r() * 56) + 8, hsv(r() * 360, r(), r()));
    noise(px, r, 30);
    return { px, w: 700, h: 700 };
  }
  const px = canvas(hsv(r() * 360, 0.5, 0.5));
  for (let y = 0; y < S; y += 1) for (let x = 0; x < S; x += 1) set(px, x, y, hsv((x * 5 + y * 3) % 360, 0.6, 0.7), 0.5);
  return { px, w: 600, h: 600 };
}

// What a real resize and JPEG do to a sample: a light blur of edges and +-2 grain.
function degrade(px, r) {
  const src = px.slice();
  const k = 0.25 + r() * 0.25;
  for (let y = 1; y < S - 1; y += 1) for (let x = 1; x < S - 1; x += 1) {
    const i = (y * S + x) * 4;
    for (let ch = 0; ch < 3; ch += 1) {
      const nb = (src[i - 4 + ch] + src[i + 4 + ch] + src[i - S * 4 + ch] + src[i + S * 4 + ch]) / 4;
      px[i + ch] = clamp(src[i + ch] * (1 - k) + nb * k);
    }
  }
  noise(px, r, 2);
}

export const BENCH_MAKERS = { photo, screenshot, chart, diagram, table, page, handwriting, cover, "": ambiguous };

// [{ label, rgba, w, h, degraded }]: `per` pictures of each kind plus `per` ambiguous ones. Every other picture
// goes through degrade() (resize blur and JPEG grain).
export function makeBench({ seed = 1, per = 12 } = {}) {
  const r = rng(seed);
  const out = [];
  for (const [label, make] of Object.entries(BENCH_MAKERS)) {
    for (let i = 0; i < per; i += 1) {
      const { px, w, h } = make(r);
      const degraded = i % 2 === 1;
      if (degraded) degrade(px, r);
      out.push({ label, rgba: px, w, h, degraded });
    }
  }
  return out;
}
