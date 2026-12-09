// R3-3: Plexus CSS takes light or dark from Roam's markers, never from the OS. No `color-scheme: light dark` (that lets
// the OS draw native controls), and a prefers-color-scheme block may only hold the old guarded fallback rules, whose
// every selector opts out on a host measured light (`:not(.pxd-root--light)`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../src/css/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".css"));
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

// The body of each @media block whose query names prefers-color-scheme.
function schemeBlocks(css) {
  const out = [];
  const re = /@media[^{]*prefers-color-scheme[^{]*\{/g;
  let m;
  while ((m = re.exec(css))) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < css.length && depth; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
    }
    out.push(css.slice(re.lastIndex, i - 1));
  }
  return out;
}

test("R3-3: no src/css file lets the OS pick the colour scheme of a control", () => {
  for (const f of files) {
    const css = strip(readFileSync(new URL(f, dir), "utf8"));
    assert.doesNotMatch(css, /color-scheme\s*:\s*(light\s+dark|dark\s+light|normal)\b/, `${f}: color-scheme must be light or dark from a marker`);
  }
});

test("R3-3: every rule under prefers-color-scheme is the guarded fallback that a light host opts out of", () => {
  for (const f of files) {
    for (const block of schemeBlocks(strip(readFileSync(new URL(f, dir), "utf8")))) {
      for (const [, sel] of block.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
        for (const one of sel.split(",").map((s) => s.trim()).filter(Boolean)) {
          assert.match(one, /:not\(\.pxd-root--light\)/, `${f}: "${one}" follows the OS theme on a light Roam`);
        }
      }
    }
  }
});

test("R3-3: the calendar's date and column fields are light by default and dark under Roam's dark markers", () => {
  const css = strip(readFileSync(new URL("calendar.css", dir), "utf8"));
  assert.match(css, /\.pxd-cal__date,\s*\.pxd-root \.pxd-cal__columns\s*\{[^}]*color-scheme:\s*light;/);
  for (const marker of [".bp3-dark", "body.bt-theme-dark", ".rm-dark-theme", "body.roam-body.dark", ".pxd-root.pxd-root--dark"]) {
    assert.ok(css.includes(`${marker} .pxd-root .pxd-cal__date`) || css.includes(`${marker} .pxd-cal__date`), `dark under ${marker}`);
  }
  assert.match(css, /\.pxd-root--dark \.pxd-cal__columns\s*\{\s*color-scheme:\s*dark;/);
});
