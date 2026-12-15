// F2-3 (live 3a/3c): the print preview was `svg.pxd-sheet`, which the shortcut sheet's `.pxd-root .pxd-sheet`
// rule (absolute, z-index 34) floated over the dialog's own fields. No overlay rule may match a printed sheet.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { boardSheetSvg, paperSize, pdfSheetSvg, planPdfSheet } from "../src/model/print-sheet.js";

const classesOf = (svg) => (/^<svg[^>]*\bclass="([^"]*)"/.exec(svg)?.[1] || "").split(/\s+/).filter(Boolean);

// Every selector, in every stylesheet but the print dialog's own, whose last compound names one of these classes.
function rulesNaming(classes) {
  const hits = [];
  for (const name of readdirSync("src/css")) {
    if (!name.endsWith(".css") || name === "print-dialog.css") continue;
    const css = readFileSync(`src/css/${name}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
      for (const sel of m[1].split(",")) {
        const last = sel.trim().split(/[\s>+~]+/).pop() || "";
        const named = [...last.matchAll(/\.([\w-]+)/g)].map((x) => x[1]);
        if (named.length && named.every((c) => classes.includes(c))) hits.push(`${name}: ${sel.trim()}`);
      }
    }
  }
  return hits;
}

test("the board print preview sheet matches no shortcut-sheet or other overlay rule", () => {
  const sheet = { ...paperSize("letter"), box: { x: 10, y: 10, w: 100, h: 100 }, view: { x: 0, y: 0, w: 100, h: 100 } };
  const svg = boardSheetSvg(sheet, { id: 1 });
  const classes = classesOf(svg);
  assert.ok(classes.length, "the sheet has a class for the dialog's own rule");
  assert.equal(classes.includes("pxd-sheet"), false);
  assert.deepEqual(rulesNaming(classes), []);
});

test("the PDF print preview sheet matches no shortcut-sheet or other overlay rule", () => {
  const plan = planPdfSheet({ pageW: 612, pageH: 792 });
  const svg = pdfSheetSvg(plan, { id: 1, href: "" });
  const classes = classesOf(svg);
  assert.equal(classes.includes("pxd-sheet"), false);
  assert.deepEqual(rulesNaming(classes), []);
});

test("the print dialog still sizes its preview sheets", () => {
  const css = readFileSync("src/css/print-dialog.css", "utf8");
  const plan = planPdfSheet({ pageW: 612, pageH: 792 });
  const cls = classesOf(pdfSheetSvg(plan, { id: 1, href: "" }))[0];
  assert.match(css, new RegExp(`\\.pxd-print-dialog__preview \\.${cls} \\{[^}]*max-width`));
});
