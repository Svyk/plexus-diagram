// Quote anchors: a range of text kept as { quote, prefix, suffix, start } and found again after the text moved. Pure.
// Matching never guesses: exact at the stored offset, exact elsewhere, then the same with whitespace runs read as one
// space and curly quotes as straight. No edit-distance match; null instead.

const CURLY = { "“": "\"", "”": "\"", "‘": "'", "’": "'" };

const clampInt = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(x) || 0)));

export function describeRange(text, start, end, { context = 32 } = {}) {
  const t = typeof text === "string" ? text : "";
  const a = clampInt(start, 0, t.length);
  const b = clampInt(end, a, t.length);
  const n = clampInt(context, 0, Infinity);
  return { quote: t.slice(a, b), prefix: t.slice(Math.max(0, a - n), a), suffix: t.slice(b, b + n), start: a };
}

// { text, map }: map[k] is the source index of normalised character k.
function squash(s) {
  let text = "";
  const map = [];
  let space = false;
  for (let i = 0; i < s.length; i++) {
    const ch = CURLY[s[i]] ?? s[i];
    if (/\s/.test(ch)) {
      if (space) continue;
      space = true;
      text += " ";
      map.push(i);
      continue;
    }
    space = false;
    text += ch;
    map.push(i);
  }
  return { text, map };
}

function tailAgree(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function headAgree(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

// Best occurrence of quote in text: most prefix + suffix agreement, then nearest to `near`, then first.
function best(text, quote, prefix, suffix, near) {
  let pick = -1;
  let pickScore = -1;
  let pickDist = Infinity;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    const score = (prefix ? tailAgree(text.slice(Math.max(0, at - prefix.length), at), prefix) : 0)
      + (suffix ? headAgree(text.slice(at + quote.length, at + quote.length + suffix.length), suffix) : 0);
    const dist = near == null ? 0 : Math.abs(at - near);
    if (score > pickScore || (score === pickScore && dist < pickDist)) {
      pick = at;
      pickScore = score;
      pickDist = dist;
    }
  }
  return pick;
}

// { start, end } of selector.quote in text, or null. selector = { quote, prefix?, suffix?, start? }.
export function locateQuote(text, selector) {
  const t = typeof text === "string" ? text : "";
  const quote = typeof selector?.quote === "string" ? selector.quote : "";
  if (!t || !quote) return null;
  const prefix = typeof selector.prefix === "string" ? selector.prefix : "";
  const suffix = typeof selector.suffix === "string" ? selector.suffix : "";
  const near = Number.isInteger(selector.start) ? selector.start : null;
  if (near != null && near >= 0 && t.startsWith(quote, near)) return { start: near, end: near + quote.length };
  const at = best(t, quote, prefix, suffix, near);
  if (at >= 0) return { start: at, end: at + quote.length };
  const hay = squash(t);
  const q = squash(quote).text.trim();
  if (!q) return null;
  let k = -1;
  if (near != null) {
    let n = 0;
    while (n < hay.map.length && hay.map[n] < near) n++;
    if (hay.text.startsWith(q, n)) k = n;
  }
  if (k < 0) {
    const nearN = near == null ? null : hay.map.findIndex((x) => x >= near);
    k = best(hay.text, q, squash(prefix).text, squash(suffix).text, nearN < 0 ? hay.map.length : nearN);
  }
  if (k < 0) return null;
  return { start: hay.map[k], end: hay.map[k + q.length - 1] + 1 };
}

// A quote over paragraphs (joined with "\\n" for matching; a quote may run across paragraph ends). selector.start is
// an offset in selector.para when that is given, else in the joined text. Returns one piece per paragraph the match
// touches, [{ para, start, end }], or [] when there is no match.
export function locateInParagraphs(paragraphs, selector) {
  const list = Array.isArray(paragraphs) ? paragraphs.map((p) => (typeof p === "string" ? p : "")) : [];
  if (!list.length) return [];
  const offsets = [];
  let at = 0;
  for (const p of list) { offsets.push(at); at += p.length + 1; }
  const joined = list.join("\n");
  let start = Number.isInteger(selector?.start) ? selector.start : null;
  if (start != null && Number.isInteger(selector?.para) && selector.para >= 0 && selector.para < list.length) start += offsets[selector.para];
  const hit = locateQuote(joined, { ...selector, start });
  if (!hit) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const a = Math.max(hit.start, offsets[i]);
    const b = Math.min(hit.end, offsets[i] + list[i].length);
    if (b > a) out.push({ para: i, start: a - offsets[i], end: b - offsets[i] });
  }
  return out;
}
