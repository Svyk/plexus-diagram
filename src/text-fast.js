// P1-1 (Speed Wave 7): trim without String.prototype.trim. Some extensions bundle core-js 2.6.12, which swaps the page's
// trim for a script version (30 to 50 times slower). These loops do not read the global. Whitespace is the WhiteSpace and
// LineTerminator set of the spec (U+180E is not whitespace); a string with nothing to cut comes back as the same string.

function isWs(c) {
  if (c <= 32) return c === 32 || (c >= 9 && c <= 13);
  if (c < 160) return false;
  return c === 160 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}

export function trimStart(s) {
  if (typeof s !== "string") return s;
  const n = s.length;
  let i = 0;
  while (i < n && isWs(s.charCodeAt(i))) i += 1;
  return i === 0 ? s : s.slice(i);
}

export function trimEnd(s) {
  if (typeof s !== "string") return s;
  let e = s.length;
  while (e > 0 && isWs(s.charCodeAt(e - 1))) e -= 1;
  return e === s.length ? s : s.slice(0, e);
}

export function trim(s) {
  if (typeof s !== "string") return s;
  const n = s.length;
  let i = 0;
  let e = n;
  while (i < e && isWs(s.charCodeAt(i))) i += 1;
  while (e > i && isWs(s.charCodeAt(e - 1))) e -= 1;
  return i === 0 && e === n ? s : s.slice(i, e);
}
