// Poster P3: a print record block ({{[[plexus-sheet]]}} <date> <paper>) in Roam's outline. Roam draws the macro as
// a button; this puts a small quiet chip in its place. It reads nothing and does nothing on click.

import { claimRegionButton } from "./region-crop.js";

export function mountSheetChip({ doc = globalThis.document, button = null } = {}) {
  const noop = { el: null, destroy() {} };
  if (!claimRegionButton(button)) return noop;
  const show = () => {
    button.removeAttribute?.("data-plexus-owner");
    if (button.style) button.style.display = "";
  };
  const parent = button.parentElement;
  if (!parent || !doc?.createElement) { show(); return noop; }
  const chip = doc.createElement("span");
  chip.className = "pxd-sheet-chip";
  chip.textContent = "Print sheet";
  if (button.nextSibling) parent.insertBefore(chip, button.nextSibling);
  else parent.append(chip);
  return {
    el: chip,
    destroy() {
      try { chip.remove(); } catch { /* gone */ }
      show();
    },
  };
}
