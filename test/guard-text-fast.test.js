import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P1-2: these run for every child string of every card on every settle. Another extension's core-js can replace the
// page's String.prototype.trim with a script version 30 to 50 times slower, so they use src/text-fast.js instead.
const HOT = {
  "src/model/tasks.js": ["parseRoamDay", "taskAttrId", "dueChip", "taskMeta"],
  "src/model/regions.js": ["isContainerString", "parseRegion"],
  "src/model/pdf.js": ["pdfMacroUrl", "heavyEmbed", "heavyRefUid", "cleanPdfTitle"],
  "src/model/pdf-pin.js": ["isSourceAttrString", "sourcePinOf"],
  "src/model/attr-model.js": ["nameOf", "attrName", "parseAttr", "valueKey"],
  "src/model/schema.js": ["classifyString", "parseLoneImage", "parseBoardRef", "parseBoardTitle", "plainText", "attrNameOf"],
  "src/model/bucket.js": ["parseTag", "parseAttr", "parseBinding", "readBinding"],
  "src/model/pdf-cover.js": ["text"],
  "src/model/attr-styles.js": ["parseAttrStyles"],
  "src/model/drawing-card.js": ["isDrawingString", "drawingRefModel"],
  "src/model/query.js": ["isQueryString"],
  "src/model/roam-table.js": ["isRoamTableString"],
  "src/model/sheet-block.js": ["isSheetString"],
};

function bodyOf(src, name) {
  const at = src.search(new RegExp(`(?:^|\\n)(?:export )?(?:function ${name}\\b|const ${name} =)`));
  assert.ok(at >= 0, `${name} not found`);
  const end = src.indexOf("\n}\n", at);
  const line = src.indexOf("\n", at + 1);
  return src.slice(at, src.slice(at, line).trimEnd().endsWith("{") && end > 0 ? end : line);
}

for (const [file, names] of Object.entries(HOT)) {
  test(`${file}: hot functions do not call .trim(`, () => {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    for (const name of names) {
      const body = bodyOf(src, name);
      assert.ok(!/\.trim\(|\.trimStart\(|\.trimEnd\(/.test(body), `${name} calls a String.prototype trim`);
    }
  });
}
