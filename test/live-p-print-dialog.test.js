// LIVE-P: the print dialog's card is a flex column with a capped height; its parts must keep their own height (the
// preview shrank the field row and covered the To sheet box in Roam), and only the preview (which scrolls itself) gives way.
import assert from "node:assert/strict";
import test from "node:test";

import { sourceCss } from "./css-source.js";

test("print dialog parts keep their height, so the preview never covers the sheet fields", () => {
  const css = sourceCss();
  assert.match(css, /\.pxd-print-dialog \.pxd-print-dialog__card > \* \{ flex: none; \}/);
  assert.match(css, /\.pxd-print-dialog \.pxd-print-dialog__card > \.pxd-print-dialog__preview \{ flex: 0 1 auto; min-height: 160px; \}/);
});
