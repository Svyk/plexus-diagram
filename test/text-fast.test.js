import test from "node:test";
import assert from "node:assert/strict";
import { trim, trimStart, trimEnd } from "../src/text-fast.js";

// WhiteSpace + LineTerminator, written out (not read from the runtime).
const WS = new Set([9, 10, 11, 12, 13, 32, 160, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);

test("every BMP code unit at both ends", () => {
  for (let c = 0; c < 0x10000; c++) {
    const ch = String.fromCharCode(c);
    const ws = WS.has(c);
    assert.equal(trim(`${ch}a${ch}`), ws ? "a" : `${ch}a${ch}`, `trim ${c}`);
    assert.equal(trimStart(`${ch}a${ch}`), ws ? `a${ch}` : `${ch}a${ch}`, `start ${c}`);
    assert.equal(trimEnd(`${ch}a${ch}`), ws ? `${ch}a` : `${ch}a${ch}`, `end ${c}`);
    assert.equal(trim(ch), ws ? "" : ch, `alone ${c}`);
  }
});

test("U+180E is not whitespace, surrogate pairs stay", () => {
  assert.equal(trim("᠎x᠎"), "᠎x᠎");
  assert.equal(trim(" \u{1F600} "), "\u{1F600}");
  assert.equal(trim("\uD83D x \uDE00"), "\uD83D x \uDE00");
});

test("same string object when nothing to cut; empty and long strings", () => {
  const s = "abc def";
  assert.ok(trim(s) === s && trimStart(s) === s && trimEnd(s) === s);
  assert.equal(trim(""), "");
  assert.equal(trim(" \n\t "), "");
  const long = `${" ".repeat(5000)}x${"y".repeat(100000)}${"\n".repeat(5000)}`;
  assert.equal(trim(long), `x${"y".repeat(100000)}`);
  assert.equal(trimStart("  a b  "), "a b  ");
  assert.equal(trimEnd("  a b  "), "  a b");
});

test("non-strings pass through untouched", () => {
  assert.equal(trim(null), null);
  assert.equal(trim(undefined), undefined);
  assert.equal(trim(5), 5);
});
