// Runs tools/live/stress/lib/probe-page.js in a node vm with a hand-driven requestAnimationFrame, so the real probe code is tested.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../../tools/live/stress/lib/probe-page.js", import.meta.url), "utf8");

export function loadProbe({ readyState = "complete" } = {}) {
  const rafs = [];
  const win = {};
  const sandbox = {
    window: win,
    document: { readyState, querySelector: () => null, querySelectorAll: () => [], getElementsByTagName: () => [] },
    performance: { now: () => clock.t, mark() {}, timeOrigin: 1e12 },
    PerformanceObserver: class { observe() { throw new Error("no observers in the vm"); } disconnect() {} takeRecords() { return []; } },
    MessageChannel: class {
      constructor() {
        const real = new MessageChannel();
        this.port1 = { set onmessage(f) { real.port1.onmessage = f; real.port1.unref(); } };
        this.port2 = { postMessage: (x) => real.port2.postMessage(x) };
      }
    },
    requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
    setTimeout, clearTimeout, setInterval, clearInterval,
    innerWidth: 1200, innerHeight: 877, devicePixelRatio: 1,
    console,
  };
  win.addEventListener = () => {};
  win.requestAnimationFrame = sandbox.requestAnimationFrame;
  const clock = { t: 1000 };
  vm.createContext(sandbox);
  const installed = JSON.parse(vm.runInContext(SRC, sandbox));
  // one animation frame per call: every queued callback runs at timestamp ts
  const frame = (ts) => { clock.t = ts; const batch = rafs.splice(0); for (const f of batch) f(ts); };
  return { api: win.__pxdStress, installed, frame, clock, win };
}
