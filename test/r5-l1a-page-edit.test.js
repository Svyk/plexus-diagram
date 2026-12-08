// L1A-2..5: E2 page-card edit parity (alignment/bullet size, scrollbars, one-click caret, preserved refs open state).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const OUTLINE_CSS = readFileSync(new URL("../src/css/ux3-outline.css", import.meta.url), "utf8");
const PAGE_EDIT_CSS = readFileSync(new URL("../src/css/page-edit.css", import.meta.url), "utf8");

test("L1A-2: page-card edit zeros horizontal inset on all renderPage wrappers/containers and matches display bullet opacity & size", () => {
  // Wrapper resets in page-edit.css must cover Roam's renderPage root and article wrappers.
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-page-edit\s+:is\([^)]*\.rm-api-render--page[^)]*\.roam-article[^)]*\)\s*\{[^}]*margin:\s*0\s*!important[^}]*padding:\s*0\s*!important/,
    "page-edit.css must reset margin and padding on .rm-api-render--page and .roam-article",
  );
  // High-specificity outline rules must zero horizontal margins/padding on renderPage ancestors and .rm-block-main.
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+:is\([^)]*\.rm-api-render--page[^)]*\.roam-article[^)]*\.rm-block__self[^)]*\)[^{]*\{[^}]*margin-left:\s*0\s*!important[^}]*padding-left:\s*0\s*!important/,
    "ux3-outline.css must zero left margin/padding on renderPage ancestors and .rm-block__self",
  );
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+\.rm-block-main\s*\{[^}]*margin:\s*0\s*!important[^}]*padding:\s*0\s*!important/,
    "ux3-outline.css .rm-block-main must explicitly lock margin: 0 !important and padding: 0 !important",
  );
  // Top-level .rm-block-children must zero left margin even if .rm-level-0 is absent.
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+\.rm-block-children\.rm-level-0[^{]*\{[^}]*margin-left:\s*0\s*!important[^}]*padding-left:\s*0\s*!important/,
    "ux3-outline.css top-level .rm-block-children must zero both margin-left and padding-left",
  );
  // Edit bullet dot must match display .pxd-outline__bullet::before (5px var(--pxd-ol-dot), full opacity: 1, var(--pxd-muted) !important).
  assert.match(
    OUTLINE_CSS,
    /\.pxd-page-edit\s+\.rm-block-main\s*>\s*:is\(\.controls,\s*\.rm-block__controls\)\s+\.rm-bullet__inner\s*\{[^}]*width:\s*var\(--pxd-ol-dot\)\s*!important[^}]*background-color:\s*var\(--pxd-muted\)\s*!important[^}]*opacity:\s*1\s*!important/,
    "edit bullet dot must match display bullet size, color, and full opacity (1, not 0.72)",
  );
});

test("L1A-3: page-card edit never shows horizontal scrollbars or nested scrollbars in page/refs areas", () => {
  // Body with refs is the single vertical scroller, never horizontal.
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item__body\.pxd-item__body--has-refs\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/,
    "body--has-refs must use overflow-x: hidden and overflow-y: auto",
  );
  // Page editor without refs uses overflow-x: hidden; overflow-y: auto (never shorthand overflow: auto).
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item--page\.pxd-item--editing\s*>\s*\.pxd-item__body\s*>\s*\.pxd-item__editor\.pxd-page-edit\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/,
    "pxd-page-edit must hide horizontal overflow and only scroll vertically when overflowing",
  );
  // Inside body--has-refs, neither the editor nor expanded refs shrink into separate inner scrollers.
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-item__body\.pxd-item__body--has-refs\s*>\s*\.pxd-item__editor\.pxd-page-edit\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow:\s*visible/,
    "editor inside body--has-refs must not shrink or spawn a second inner scrollbar",
  );
  assert.match(
    PAGE_EDIT_CSS,
    /\.pxd-refs\.pxd-refs--open\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow:\s*visible/,
    "expanded refs while editing must not shrink or spawn a second inner scrollbar",
  );
});
