import assert from "node:assert/strict";
import test from "node:test";

import { resizeImageRect } from "../src/model/image-aspect.js";

test("L2A-2: image corner drag follows pointer projection onto aspect line through start corner", () => {
  const ratio = 960 / 594; // 1.61616...
  const r0 = { x: 40, y: 40, w: 320, h: 240 };

  // Drag (+80, +80) in 16 steps: grip must stay at the closest point on the start-corner line with slope 1/ratio.
  // Exact Euclidean minimum distance at step k/16 is (k/16) * 80 * (ratio - 1) / sqrt(ratio^2 + 1) <= 25.94 px (vs 49-72 px in L1A).
  let prevW = r0.w;
  let prevH = r0.h;
  for (let step = 1; step <= 16; step += 1) {
    const dx = (80 * step) / 16;
    const dy = (80 * step) / 16;
    const sized = resizeImageRect(r0, "corner", dx, dy, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
    const dist = Math.hypot(sized.w - (r0.w + dx), sized.h - (r0.h + dy));
    // Theoretical minimum distance from pointer to the aspect line through r0, allowing 1 px rounding.
    const theoreticalMin = Math.abs(dx - dy * ratio) / Math.hypot(ratio, 1);
    assert.ok(dist <= theoreticalMin + 1, `step ${step}: grip dist ${dist.toFixed(1)} must match projection min ${theoreticalMin.toFixed(1)}`);
    assert.ok(dist <= 27, `step ${step}: grip-to-pointer distance ${dist.toFixed(1)} must stay close (not 49-72 px)`);
    assert.ok(sized.w >= prevW && sized.h >= prevH, `step ${step}: monotonic growth`);
    prevW = sized.w;
    prevH = sized.h;
  }

  // Zero move keeps exact start corner (0 px jump).
  const zero = resizeImageRect(r0, "corner", 0, 0, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.deepEqual(zero, { w: 320, h: 240 });

  // Dragging along the picture's exact slope keeps 0 px distance to the pointer at every step.
  const along = resizeImageRect(r0, "corner", 162, 100, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.ok(Math.hypot(along.w - (r0.w + 162), along.h - (r0.h + 100)) <= 1.5);

  // When the card already matches the picture ratio (302x152 for 2:1), projection preserves exact inner ratio.
  const matched = resizeImageRect({ x: 0, y: 0, w: 302, h: 152 }, "corner", 200, 20, { ratio: 2, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.equal((matched.w - 2) / (matched.h - 2), 2);
  assert.equal(matched.w, 470);
  assert.equal(matched.h, 236);

  // Shrinking clamps cleanly at minW/minH without crossing below minimums.
  const shrunk = resizeImageRect(r0, "corner", -400, -400, { ratio, chromeX: 2, chromeY: 2 }, { minW: 120, minH: 80 });
  assert.ok(shrunk.w >= 120 && shrunk.h >= 80, `clamped ${shrunk.w}x${shrunk.h}`);
  assert.equal(shrunk.w, 120);
});
