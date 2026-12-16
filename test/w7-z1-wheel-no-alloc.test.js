// W7 Z1-5 (speed flag wheelNoAlloc): a wheel event on a big board allocates little. The burst underlay keeps its card
// boxes and edge pairs per board, its loops make no iterator per edge, and a view that reaches past the board's edge
// no longer redraws the whole bitmap on every event.
//
// The allocation counter is test-only: V8's sampling heap profiler (inspector) at a 1-byte interval, with the objects a
// minor or major GC already took counted too. A sample counts when the nearest frame with a script is in src/ (the DOM
// stub's own garbage is left out) and it is bigger than a heap number (the stub's canvas methods are JavaScript, so
// every double passed to fillRect is boxed there; a browser's canvas calls are native).
import assert from "node:assert/strict";
import inspector from "node:inspector";
import { test } from "node:test";

import { mountBig, tick } from "./fixtures/big-mount.js";

const post = (s, method, params = {}) => new Promise((res, rej) => s.post(method, params, (e, r) => (e ? rej(e) : res(r))));

async function srcObjects(fn) {
  const s = new inspector.Session();
  s.connect();
  try {
    await post(s, "HeapProfiler.enable");
    await post(s, "HeapProfiler.startSampling", { samplingInterval: 1, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    fn();
    const { profile } = await post(s, "HeapProfiler.stopSampling");
    const frames = new Map();
    const walk = (n, stack) => { const next = [...stack, n.callFrame]; frames.set(n.id, next); for (const c of n.children) walk(c, next); };
    walk(profile.head, []);
    let objects = 0;
    for (const smp of profile.samples) {
      if (smp.size <= 16) continue;
      const own = [...frames.get(smp.nodeId)].reverse().find((f) => f.url);
      if (own && own.url.includes("/src/")) objects += 1;
    }
    return objects;
  } finally {
    await post(s, "HeapProfiler.disable").catch(() => {});
    s.disconnect();
  }
}

// 100 wheel pans at detail zoom on the 1,560-card stress board (2,100 edges). `vp` places the view; `dx` the pan step.
async function wheelPans(flags, vp, dx) {
  const m = mountBig(vp, { flags, virtualClock: true });
  try {
    await m.pump(400); await tick(300); await m.pump(100);
    const ev = (i) => ({ deltaX: dx * (Math.floor(i / 10) % 2 ? -1 : 1), deltaY: (i % 2 ? 1 : -1) * 5, deltaMode: 0, clientX: 700, clientY: 450 });
    for (let i = 0; i < 20; i += 1) { m.stub.dispatch(m.view.root, "wheel", ev(i)); m.stub.flushFrames(); }
    const draws = () => m.view.underlayStats().draws;
    const canvas = () => m.view.root.querySelector(".pxd-underlay");
    const pictures = [];
    const d0 = draws();
    let missing = 0;
    const objects = await srcObjects(() => {
      for (let i = 0; i < 100; i += 1) {
        const before = draws();
        m.stub.dispatch(m.view.root, "wheel", ev(i));
        m.stub.flushFrames();
        if (draws() > before) pictures.push(JSON.stringify(canvas()?.__ctx?.ops || []));
      }
    });
    missing = m.view.paintAudit().missing;
    return { perEvent: objects / 100, draws: draws() - d0, pictures, missing, lod: m.view.state().lod };
  } finally { m.done(); }
}

test("a view past the board's edge: no redraw per wheel event, and far fewer objects per event", async () => {
  const off = await wheelPans({ wheelNoAlloc: false }, { x: 100, y: 50, zoom: 1 }, 3);
  const on = await wheelPans({}, { x: 100, y: 50, zoom: 1 }, 3);
  console.log(`edge: objects per wheel event ${off.perEvent.toFixed(1)} -> ${on.perEvent.toFixed(1)}, draws ${off.draws} -> ${on.draws}`);
  assert.equal(on.lod, "detail");
  assert.equal(off.draws, 100, "old: the view never fits the window that stops at the content, so each event redraws");
  assert.equal(on.draws, 0);
  assert.equal(on.missing, 0, "every in-view card still has a box or a shell");
  assert.ok(off.perEvent > 2000, `old allocates a board's worth per event (${off.perEvent})`);
  assert.ok(on.perEvent < 200, `new allocates a handful per event (${on.perEvent})`);
});

test("long pans mid-board: the same redraws and the same pictures, with fewer objects per redraw", async () => {
  const vp = { x: -3000, y: -2000, zoom: 1 };
  const off = await wheelPans({ wheelNoAlloc: false }, vp, 150);
  const on = await wheelPans({}, vp, 150);
  console.log(`mid: objects per wheel event ${off.perEvent.toFixed(1)} -> ${on.perEvent.toFixed(1)}, draws ${off.draws} -> ${on.draws}`);
  assert.ok(off.draws >= 5, `the pans leave the drawn window (${off.draws})`);
  assert.equal(on.draws, off.draws);
  assert.equal(on.pictures.length, off.pictures.length);
  for (let i = 0; i < on.pictures.length; i += 1) assert.ok(on.pictures[i] === off.pictures[i], `redraw ${i} paints the same`);
  assert.equal(on.missing, 0);
  const offPerDraw = (off.perEvent * 100) / off.draws;
  const onPerDraw = (on.perEvent * 100) / on.draws;
  assert.ok(onPerDraw * 2 < offPerDraw, `objects per redraw ${offPerDraw} -> ${onPerDraw}`);
});
