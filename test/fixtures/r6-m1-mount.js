// R6 M1: one board mounted through the real view with a recording session, and the canvas menu driven by id.
import { buildBoard, worldRects } from "../../src/model/board.js";
import { mountBoardView } from "../../src/view/board-view.js";
import { createDomStub } from "./dom-stub.js";

export const BOARD_UID = "board0001";

export const cardPull = (uid, string, x = 0, y = 0, extra = {}) => ({
  ":block/uid": uid,
  ":block/string": string,
  ":block/order": 0,
  ":block/props": { ":plexus": { ":x": x, ":y": y, ":w": 200, ":h": 100, ...extra } },
  ":block/children": [],
});

export const boardPull = (children = []) => ({
  ":block/uid": BOARD_UID,
  ":block/string": "{{[[diagram]]:Scratch}}",
  ":block/props": { ":plexus": { ":v": 2 } },
  ":block/children": children,
});

export function mountM1({ children = [], session: extra = {}, host: hostExtra = {}, options = {} } = {}) {
  const stub = createDomStub({ width: 1400, height: 900 });
  const restore = stub.install();
  const board = buildBoard(boardPull(children));
  const handlers = new Map();
  const calls = [];
  const record = (name, ret) => (...args) => { calls.push([name, ...args]); return typeof ret === "function" ? ret(...args) : ret; };
  const session = {
    uid: board.uid,
    board,
    rects: worldRects(board),
    links: [],
    coveredEdges: new Set(),
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    emit(name, payload) { for (const fn of [...(handlers.get(name) || [])]) fn(payload); },
    setBoard(next) { this.board = next; this.rects = worldRects(next); },
    release() {},
    createText: record("createText", () => Promise.resolve("text0001")),
    createCard: record("createCard", () => Promise.resolve("card0001")),
    createBoard: record("createBoard", () => Promise.resolve("brd00001")),
    addDailyCards: record("addDailyCards", (dates) => Promise.resolve(dates.map((_, i) => `day${i}`))),
    ...extra,
  };
  const host = { graph: "Svy", renderString(el, string) { el.textContent = string; }, renderBlock() {}, unmount() {}, ...hostExtra };
  const mountEl = stub.document.createElement("div");
  stub.document.body.append(mountEl);
  const view = mountBoardView({ host, session, mountEl, settings: { get: () => undefined }, version: "1.0.0", ...options });
  stub.flushFrames();
  const root = view.root;
  const openCanvasMenu = (x = 500, y = 400) => {
    const stage = root.querySelector(".pxd-stage") || root;
    stub.dispatch(stage, "contextmenu", { button: 2, clientX: x, clientY: y });
  };
  const row = (id) => root.querySelectorAll(".pxd-menu__item").find((n) => n.dataset.id === id) || null;
  const pick = (id) => { const r = row(id); if (!r) throw new Error(`no menu row ${id}`); r.click(); };
  const settle = async (n = 4) => {
    for (let i = 0; i < n; i += 1) {
      await new Promise((r) => setTimeout(r, 0));
      stub.flushFrames();
      stub.flushTimers?.();
      stub.flushIdle?.();
    }
  };
  const done = () => { try { view.dispose(); } finally { restore(); } };
  return { stub, restore, root, view, session, host, calls, openCanvasMenu, row, pick, settle, done };
}
