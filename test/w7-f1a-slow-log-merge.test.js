// Speed Wave 7, F1a-7: a cause whose timer changes period keeps its repeating record (count and total).
import assert from "node:assert/strict";
import test from "node:test";
import { createSlowLog } from "../src/slow-log.js";

const frame = (startTime, duration, scripts = []) => ({ entryType: "long-animation-frame", startTime, duration, blockingDuration: 0, scripts });
const script = () => ({ sourceURL: "blob:https://roamresearch.com/aaaa-1111", sourceFunctionName: "tick", invoker: "TimerHandler:setInterval", invokerType: "user-callback", duration: 250, sourceCharPosition: 1200 });

test("50 moments at 1 s, then 3 at 4 s, same cause: the record keeps the 50", () => {
  const log = createSlowLog({ now: () => 9e6 });
  let at = 1000;
  for (let i = 0; i < 50; i += 1) { log.take(frame(at, 250, [script()]), "frame"); at += 1000; }
  assert.equal(log.repeating()[0].count, 50);
  at += 3000;
  for (let i = 0; i < 3; i += 1) { log.take(frame(at, 250, [script()]), "frame"); at += 4000; }
  const rep = log.repeating();
  assert.equal(rep.length, 1);
  assert.equal(rep[0].count, 53);
  assert.equal(rep[0].totalMs, 53 * 250);
  assert.equal(rep[0].first, 1000);
  assert.equal(log.moments().length, 0);
  assert.match(log.report({}), /every 4 s, 250 ms \(53 times/);
  // The record now follows the 4 s period.
  log.take(frame(at, 250, [script()]), "frame");
  assert.equal(log.repeating()[0].count, 54);
  assert.equal(log.moments().length, 0);
});
