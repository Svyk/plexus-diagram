import assert from "node:assert/strict";
import test from "node:test";

import { isMachineFileName } from "../src/model/library.js";

test("medium image ids and star names are machine-made", () => {
  assert.equal(isMachineFileName("0*bnacOUByRU-sWEI2", "https://miro.medium.com/v2/resize:fit:1400/0*bnacOUByRU-sWEI2"), true);
  assert.equal(isMachineFileName("0abcdefghij", "https://cdn-images-1.medium.com/max/800/0abcdefghij"), true);
  assert.equal(isMachineFileName("1*abc.png", "https://example.com/1*abc.png"), true);
  assert.equal(isMachineFileName("growth-chart.png", "https://miro.medium.com/max/growth-chart.png"), false);
  assert.equal(isMachineFileName("growth-chart", "https://example.com/growth-chart"), false);
});
