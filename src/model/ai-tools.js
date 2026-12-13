// PXD-5. Tools for Roam AI agents (extensionAPI.ai.addTool). Pure: the host, the board pull and the session
// come in through deps, so the tools run under node:test without Roam.
import { buildBoard, worldRects } from "./board.js";
import { boardToMarkdown, titleOf } from "./export.js";
import { embedRefUid } from "./shortcut.js";
import {
  ADD_CAP,
  assertBatch,
  assertCardBatch,
  checkRestorePayload,
  colorArg,
  countRestoreBlocks,
  mindMapPoint,
  mindOutlineSpec,
  placeTextItems,
  textItemSpec,
  boardUidOf,
  boardsMatching,
  loadPlexusBoard,
  placeCards,
  prepareEdges,
  prepareSection,
  runBoardWrite,
  writeEdges,
} from "./board-writes.js";
import { DIRS, MIND_MAP_DIRS, MIND_MAP_SPACINGS, PALETTE } from "./schema.js";
import { SHAPES } from "./shapes.js";
import { highlightRows } from "./highlight-pick.js";
import { pdfFileTitle, pdfMacroUrl } from "./pdf.js";

export { autoPlace, boardUidOf } from "./board-writes.js";

const MAX_TOOLS = 25;
const LIST_CAP = 200;
const CARD_CAP = 500;
const TEXT_CAP = 40000;
const HIGHLIGHT_CAP = 500;
const colorProp = (what) => ({ type: "string", description: `${what}: ${PALETTE.join(", ")} or #rrggbb; "none" clears it.` });
const num = (description) => ({ type: "number", description });
const uidList = (description) => ({ type: "array", minItems: 1, maxItems: ADD_CAP, items: { type: "string" }, description });

// A session method the AI tools need; it comes from session-ai-writes.js, which extension.js loads.
const need = (session, name) => {
  if (typeof session?.[name] !== "function") throw new Error("This Plexus build cannot do that yet");
  return session[name].bind(session);
};

const round = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });

const str = (description) => ({ type: "string", description });
const boardProp = str("Board block uid, with or without (( )). Get it from list_boards.");
const mindNodeSchema = {
  type: "object",
  description: "The central topic: { text, color?, children: [nodes of the same shape] }.",
  properties: {
    text: str("Node text."),
    color: colorProp("Branch colour"),
    children: { type: "array", description: "Child nodes, same shape.", items: { type: "object" } },
  },
  required: ["text"],
};

// R10 Y3-5: `blockTexts(uids)` (Map uid -> string) and `blockKids(uids)` (Map uid -> children) let read_board print a
// block reference as the referenced text, the uid kept in the card's `ref` field. Left out, the outline keeps ((uid)).
export function createAiTools(deps) {
  const { listBoards, pullBoard, withSession, blockTexts = null, blockKids = null } = deps;
  // read_pdf_highlights reads through the host: deps.host, else the session's host.
  const hostFor = async (uid) => deps.host ?? (typeof withSession === "function" ? await withSession(uid, (s) => s?.host ?? null) : null);

  const load = (raw) => loadPlexusBoard(raw, pullBoard);
  const run = (context, raw, fn) => runBoardWrite({ context, raw, withSession, pullBoard, fn });

  const list_boards = {
    name: "list_boards",
    scope: "read",
    description: "Lists the Plexus whiteboards in this graph with their uid, title, page and card count. Use it first to find a board uid. Up to 200 boards.",
    inputSchema: {
      type: "object",
      properties: { page: str("Only boards whose page title contains this text (case-insensitive).") },
      additionalProperties: false,
    },
    handler(args) {
      const rows = boardsMatching(listBoards() ?? [], args?.page);
      const boards = rows.slice(0, LIST_CAP).map((r) => ({ uid: r.uid, title: r.title, page: r.pageTitle, pageUid: r.pageUid, cards: Number.isFinite(r.cards) ? r.cards : r.count, ...(Number.isFinite(r.boards) ? { boards: r.boards } : {}) }));
      return { boards, count: rows.length, truncated: rows.length > LIST_CAP };
    },
  };

  const read_board = {
    name: "read_board",
    scope: "read",
    description: "Reads one Plexus board: its outline as text, plus every section, card and arrow with world rectangles. Block references print as the referenced text; a card that is a block reference keeps that block's uid in `ref`. Use it before changing a board. Returns at most 500 cards and 40000 characters of text.",
    inputSchema: {
      type: "object",
      properties: { board: boardProp },
      required: ["board"],
      additionalProperties: false,
    },
    handler(args) {
      const { uid, board } = load(args?.board);
      const rects = worldRects(board);
      const labels = new Map();
      let text = boardToMarkdown(board, rects, { blockTexts, blockKids, labels });
      const named = (item) => labels.get(item.uid) || titleOf(item);
      const refOf = (item) => (item.kind === "block" && item.target?.uid ? item.target.uid : embedRefUid(item.string));
      const top = (item) => (item.parentUid === board.uid ? null : item.parentUid);
      const sections = [];
      const cards = [];
      let truncated = false;
      for (const item of board.items.values()) {
        const r = rects.get(item.uid);
        if (!r) continue;
        if (item.type === "section") {
          sections.push({ uid: item.uid, title: named(item), parent: top(item), rect: round(r) });
        } else if (cards.length < CARD_CAP) {
          const ref = refOf(item);
          cards.push({ uid: item.uid, title: named(item), kind: item.kind, ...(ref ? { ref } : {}), section: top(item), rect: round(r) });
        } else truncated = true;
      }
      const arrows = [...board.edges.values()].filter((e) => e.valid)
        .map((e) => ({ uid: e.uid, from: e.from, to: e.to, label: e.label || "", direction: e.dir }));
      if (text.length > TEXT_CAP) { text = text.slice(0, TEXT_CAP); truncated = true; }
      const out = { uid, title: board.title, text, sections, cards, arrows };
      if (truncated) out.truncated = true;
      return out;
    },
  };

  const add_cards = {
    name: "add_cards",
    // Edit, not append: a card placed in a section can grow that existing section (auto-fit) and push its neighbours.
    scope: "edit",
    description: "Adds cards to a board. Each card is plain text, one [[Page]] link or one ((block uid)). Up to 45 cards per call, one undo step; a section that grows to fit them takes a few writes of that budget, and a call over budget is refused with an error (split it). Cards without x and y are laid out in a grid.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        cards: {
          type: "array",
          minItems: 1,
          maxItems: ADD_CAP,
          description: "The cards to add, at most 45.",
          items: {
            type: "object",
            properties: {
              text: str("Card text: plain text, one [[Page]] or one ((block uid))."),
              x: { type: "number", description: "World x. Leave out to auto-place." },
              y: { type: "number", description: "World y. Leave out to auto-place." },
            },
            required: ["text"],
            additionalProperties: false,
          },
        },
        section: str("Section uid on this board to place the auto-placed cards in."),
      },
      required: ["board", "cards"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const cards = assertCardBatch(args?.cards);
      const { board } = load(args?.board);
      const list = placeCards(board, cards, args?.section, { joinPlaced: false });
      const added = await run(context, args.board, (session) => session.addRefCards(list));
      return { added: added ?? [], count: (added ?? []).length };
    },
  };

  const add_section = {
    name: "add_section",
    scope: "append",
    description: "Adds an empty titled section (a frame that groups cards) to a board. Defaults to 640 by 400 below the existing content. One undo step.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        title: str("Section title."),
        x: { type: "number", description: "World x of the left edge." },
        y: { type: "number", description: "World y of the top edge." },
        w: { type: "number", description: "Width, default 640." },
        h: { type: "number", description: "Height, default 400." },
      },
      required: ["board", "title"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const { board } = load(args?.board);
      const prepared = prepareSection(board, args);
      const uid = await run(context, args.board, (session) => session.createSection(prepared));
      return { uid };
    },
  };

  const connect_cards = {
    name: "connect_cards",
    scope: "append",
    description: "Draws an arrow between two items on a board, with an optional label. One undo step.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        from: str("Uid of the item the arrow starts at."),
        to: str("Uid of the item the arrow ends at."),
        label: str("Text on the arrow."),
        direction: { type: "string", enum: DIRS, description: "one = arrowhead at the end (default), two = both ends, none = a plain line." },
      },
      required: ["board", "from", "to"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const { board } = load(args?.board);
      const [edge] = prepareEdges(board, { from: args?.from, to: args?.to, label: args?.label, direction: args?.direction });
      const [uid] = await run(context, args.board, (session) => writeEdges(session, [edge]));
      if (!uid) throw new Error("Could not connect these two");
      return { uid };
    },
  };

  const arrange_board = {
    name: "arrange_board",
    scope: "edit",
    description: "Re-lays out cards in a grid, a row, a column or an outline. Targets the given cards, else one section, else the whole board. Moves existing cards; one undo step.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        mode: { type: "string", enum: ["grid", "row", "column", "outline"], description: "The layout to apply." },
        section: str("Arrange the members of this section."),
        cards: { type: "array", items: { type: "string" }, description: "Uids of the cards to arrange." },
      },
      required: ["board", "mode"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const { board } = load(args?.board);
      if (!["grid", "row", "column", "outline"].includes(args.mode)) throw new Error("mode must be grid, row, column or outline");
      let uids;
      if (Array.isArray(args.cards) && args.cards.length) uids = args.cards.map(boardUidOf);
      else if (args.section) uids = [boardUidOf(args.section)];
      else uids = [...board.items.values()].filter((i) => i.parentUid === board.uid).map((i) => i.uid);
      for (const id of uids) if (!board.items.has(id)) throw new Error(`Not an item on this board: ${id}`);
      const moved = await run(context, args.board, (session) => session.tidyItems(uids, args.mode));
      return { moved: Number(moved) || 0 };
    },
  };

  const add_text_or_shape = {
    name: "add_text_or_shape",
    scope: "edit",
    description: `Places text items or shapes on a board. kind "text" is a free text label; kind "shape" is one of ${SHAPES.length} outlines (default rectangle) with optional text inside. Up to 45 per call, one undo step. Items without x and y are laid out in a grid below the board (or inside the section, which they then join).`,
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        items: {
          type: "array",
          minItems: 1,
          maxItems: ADD_CAP,
          description: "The text items and shapes, at most 45.",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["text", "shape"], description: "text (default) or shape." },
              text: str("The text. Required for kind text; optional inside a shape."),
              shape: { type: "string", enum: [...SHAPES, "rect", "rounded"], description: "Shape outline, default rectangle." },
              color: colorProp("Colour"),
              borderWidth: { type: "string", enum: ["thin", "regular", "thick"], description: "Shape border width." },
              borderStyle: { type: "string", enum: ["solid", "dashed"], description: "Shape border style." },
              textAlign: { type: "string", enum: ["left", "center", "right", "justify"], description: "Text alignment." },
              fontSize: { type: "integer", minimum: 10, maximum: 48, description: "Font size in px." },
              x: num("World x of the left edge. Leave out to auto-place."),
              y: num("World y of the top edge. Leave out to auto-place."),
              w: num("Width."),
              h: num("Height."),
            },
            additionalProperties: false,
          },
        },
        section: str("Section uid on this board to put the auto-placed items in."),
      },
      required: ["board", "items"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const specs = assertBatch(args?.items, "item").map(textItemSpec);
      const { board } = load(args?.board);
      const list = placeTextItems(board, specs, args?.section);
      const added = await run(context, args.board, (session) => need(session, "aiAddTexts")(list));
      return { added: added ?? [], count: (added ?? []).length };
    },
  };

  const add_mindmap = {
    name: "add_mindmap",
    scope: "edit",
    description: "Builds a mind map card on a board from a nested outline {text, color?, children?}. The root is the central topic; every node is an ordinary Roam block, so the outline stays editable in Roam. At most 45 nodes per call (one undo step); add more nodes later with another call or in Roam.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        outline: mindNodeSchema,
        direction: { type: "string", enum: [...MIND_MAP_DIRS], description: "Which way the branches grow." },
        spacing: { type: "string", enum: [...MIND_MAP_SPACINGS], description: "Space between nodes." },
        x: num("World x of the central topic. Leave out to auto-place."),
        y: num("World y of the central topic. Leave out to auto-place."),
        section: str("Section uid on this board to put the map in."),
      },
      required: ["board", "outline"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const { tree, count } = mindOutlineSpec(args?.outline);
      const mind = {};
      if (args?.direction != null) {
        if (!MIND_MAP_DIRS.includes(args.direction)) throw new Error(`direction must be one of ${MIND_MAP_DIRS.join(", ")}`);
        mind.dir = args.direction;
      }
      if (args?.spacing != null) {
        if (!MIND_MAP_SPACINGS.includes(args.spacing)) throw new Error(`spacing must be one of ${MIND_MAP_SPACINGS.join(", ")}`);
        mind.spacing = args.spacing;
      }
      const { board } = load(args?.board);
      const at = mindMapPoint(board, args ?? {});
      const out = await run(context, args.board, (session) => need(session, "aiAddMindMap")({ tree, point: { x: at.x, y: at.y }, into: at.into, mind }));
      if (!out?.uid) throw new Error("Roam did not make the mind map");
      return { uid: out.uid, nodes: out.nodes.length, count };
    },
  };

  const recolor_items = {
    name: "recolor_items",
    scope: "edit",
    description: `Recolours cards, text items, shapes, sections, arrows or mind map branch nodes (a branch colour carries to the nodes under it). Colours: ${PALETTE.join(", ")}, #rrggbb, or null to clear. Up to 45 per call, one undo step. Block text is not changed.`,
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        updates: {
          type: "array",
          minItems: 1,
          maxItems: ADD_CAP,
          description: "The colour changes, at most 45.",
          items: {
            type: "object",
            properties: { uid: str("Item, arrow or mind map node uid."), color: colorProp("New colour") },
            required: ["uid", "color"],
            additionalProperties: false,
          },
        },
      },
      required: ["board", "updates"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const updates = assertBatch(args?.updates, "update").map((u) => ({ uid: boardUidOf(u?.uid), color: colorArg(u?.color) }));
      load(args?.board);
      const n = await run(context, args.board, (session) => {
        const kind = need(session, "aiKindOf");
        for (const u of updates) if (!kind(u.uid)) throw new Error(`Not an item, arrow or mind map node on this board: ${u.uid}`);
        return need(session, "aiRecolor")(updates);
      });
      return { recolored: Number(n) || 0 };
    },
  };

  const move_items = {
    name: "move_items",
    scope: "edit",
    description: "Moves and resizes cards, text items, shapes, sections or mind maps (world units, as read_board reports them). section: a section uid moves the item into it, null moves it out onto the board, left out keeps its place in the tree. Up to 45 per call, one undo step.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        moves: {
          type: "array",
          minItems: 1,
          maxItems: ADD_CAP,
          description: "The moves, at most 45.",
          items: {
            type: "object",
            properties: {
              uid: str("Item uid."),
              x: num("New world x of the left edge."),
              y: num("New world y of the top edge."),
              w: num("New width."),
              h: num("New height."),
              section: str('Section uid to move into; "" or null moves it out onto the board itself.'),
            },
            required: ["uid"],
            additionalProperties: false,
          },
        },
      },
      required: ["board", "moves"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const seen = new Set();
      const moves = assertBatch(args?.moves, "move").map((m) => {
        const out = { uid: boardUidOf(m?.uid) };
        if (seen.has(out.uid)) throw new Error(`${out.uid} is listed twice`);
        seen.add(out.uid);
        for (const k of ["x", "y", "w", "h"]) {
          if (m[k] == null) continue;
          if (!Number.isFinite(m[k])) throw new Error(`${k} must be a number`);
          if ((k === "w" || k === "h") && !(m[k] > 0)) throw new Error(`${k} must be above 0`);
          out[k] = m[k];
        }
        if (Object.prototype.hasOwnProperty.call(m, "section")) out.section = m.section == null || m.section === "" ? null : boardUidOf(m.section);
        if (Object.keys(out).length === 1) throw new Error(`Nothing to change for ${out.uid}`);
        return out;
      });
      load(args?.board);
      const n = await run(context, args.board, (session) => {
        need(session, "aiCheckMoves")(moves);
        return need(session, "aiMoveItems")(moves);
      });
      return { moved: Number(n) || 0 };
    },
  };

  const delete_items = {
    name: "delete_items",
    scope: "edit",
    description: "Deletes cards, sections (with what is inside them) or arrows from a board; arrows that end on a deleted item go too. One undo step. Returns `restore`: pass it unchanged to restore_items to put everything back. Refused when the deleted blocks would take more than 45 writes to restore.",
    inputSchema: {
      type: "object",
      properties: { board: boardProp, uids: uidList("Uids of the cards, sections and arrows to delete, at most 45.") },
      required: ["board", "uids"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const uids = [...new Set(assertBatch(args?.uids, "uid").map(boardUidOf))];
      const { uid } = load(args?.board);
      let plan = null;
      await run(context, args.board, (session) => {
        plan = need(session, "aiDeletePlan")(uids);
        const n = countRestoreBlocks(plan.restore.blocks);
        if (n > ADD_CAP) throw new Error(`These items hold ${n} blocks: restoring them would need ${n} writes, but one undo step holds ${ADD_CAP}. Delete fewer at a time.`);
        return need(session, "aiDelete")(plan.top);
      });
      const out = { deleted: plan.items, arrows: plan.edges, restore: { ...plan.restore, board: uid } };
      if (plan.lossy.length) out.note = `Only Plexus layout props come back on restore; other props on ${plan.lossy.join(", ")} would not.`;
      return out;
    },
  };

  const restore_items = {
    name: "restore_items",
    scope: "edit",
    description: "Puts back what delete_items removed: pass the `restore` object it returned, unchanged. The blocks come back with their uids, text, layout, order and parents. Up to 45 blocks, one undo step.",
    inputSchema: {
      type: "object",
      properties: {
        board: boardProp,
        restore: { type: "object", description: "The restore object from delete_items." },
      },
      required: ["board", "restore"],
      additionalProperties: false,
    },
    async handler(args, context) {
      const { uid } = load(args?.board);
      const { blocks, count } = checkRestorePayload(args?.restore, uid);
      const made = await run(context, args.board, (session) => need(session, "aiRestore")(blocks));
      return { restored: (made ?? []).length, count };
    },
  };

  const read_pdf_highlights = {
    name: "read_pdf_highlights",
    scope: "read",
    description: "Reads every PDF card on a board with its Roam PDF highlights: uid, page, colour, the highlighted text, note children, and whether the highlight is already a card on the board. Use it to turn highlights into cards (add_cards with ((uid))). At most 500 highlights and 40000 characters.",
    inputSchema: {
      type: "object",
      properties: { board: boardProp },
      required: ["board"],
      additionalProperties: false,
    },
    async handler(args) {
      const { uid, board } = load(args?.board);
      const pdfItems = [...board.items.values()].filter((i) => i.kind === "pdf");
      if (!pdfItems.length) return { uid, pdfs: [], count: 0 };
      const host = await hostFor(uid);
      const placed = [...board.items.values()];
      let used = 0;
      let total = 0;
      let truncated = false;
      const pdfs = [];
      for (const item of pdfItems) {
        let source = item.string || "";
        if (item.target?.kind === "block" && item.target.uid) {
          try { source = host?.blockString?.(item.target.uid) || source; } catch { /* keep the card string */ }
        }
        const url = pdfMacroUrl(source);
        let cover = null;
        try { cover = host?.pdfCover?.(source, { fresh: true }) ?? null; } catch { cover = null; }
        const pageUid = cover?.pageUid || null;
        let tree = [];
        try { tree = pageUid ? host?.pdfHighlightTree?.(pageUid) ?? [] : []; } catch { tree = []; }
        const byUid = new Map();
        const walk = (list) => { for (const n of list || []) { byUid.set(n.uid, n); walk(n.children); } };
        walk(tree);
        const rows = highlightRows(tree, { placed });
        const highlights = [];
        for (const row of rows) {
          if (total >= HIGHLIGHT_CAP || used >= TEXT_CAP) { truncated = true; break; }
          const node = byUid.get(row.uid);
          const text = String(node?.string ?? row.snippet).replace(/#h\/[A-Za-z]+/g, " ").replace(/[ \t]{2,}/g, " ").trim();
          const notes = (node?.children || []).filter((k) => !rows.some((r) => r.uid === k.uid)).map((k) => String(k.string || "")).filter(Boolean);
          used += text.length + notes.reduce((a, t) => a + t.length, 0);
          total += 1;
          highlights.push({ uid: row.uid, page: row.page, color: row.color, text, notes, placed: row.placed, ...(row.group ? { group: row.group } : {}), ...(row.image ? { image: true } : {}) });
        }
        pdfs.push({ card: item.uid, title: cover?.pageTitle || (url ? pdfFileTitle(url) : "") || "", url, pageUid, highlights });
        if (truncated) break;
      }
      const out = { uid, pdfs, count: total };
      if (truncated) out.truncated = true;
      return out;
    },
  };

  return [list_boards, read_board, add_cards, add_section, connect_cards, arrange_board,
    add_text_or_shape, add_mindmap, recolor_items, move_items, read_pdf_highlights, delete_items, restore_items];
}

export function installAiTools(extensionAPI, tools) {
  const ai = extensionAPI?.ai;
  if (typeof ai?.addTool !== "function") return () => {};
  const added = [];
  let warned = false;
  for (const tool of (tools ?? []).slice(0, MAX_TOOLS)) {
    try {
      ai.addTool({ name: tool.name, description: tool.description, scope: tool.scope, inputSchema: tool.inputSchema, handler: tool.handler });
      added.push(tool.name);
    } catch (err) {
      if (!warned) { warned = true; console.warn("[plexus] AI tool not registered", tool.name, err); }
    }
  }
  return () => {
    for (const name of added.splice(0)) {
      try { ai.removeTool?.({ name }); } catch { /* already removed */ }
    }
  };
}

// Tool Hub (roam-tool-hub v0.5.0+) merges this guide onto the native extension in Roam's chat catalog.
export const AI_META_KEY = "plexus-diagram-meta";

export const AI_META = Object.freeze({
  nativeExtension: "https://svyk.github.io/plexus-diagram/",
  name: "Plexus Diagram",
  description: "Spatial whiteboards on {{[[diagram]]}} blocks: cards, colored sections and arrows stored as real Roam blocks. Not the Plexus Excalidraw drawing regions.",
  guide: "Boards are spatial whiteboards on {{[[diagram]]}} blocks; cards, sections and arrows are real Roam blocks. Call list_boards first to find a board uid, then read_board to see its cards, sections, arrows and positions before changing it. Use add_cards (plain text, one [[Page]] or one ((uid)); up to 45 per call), add_text_or_shape, add_mindmap, add_section, connect_cards, recolor_items, move_items and arrange_board, not raw blocks. read_pdf_highlights lists PDF highlights. delete_items returns a restore object for restore_items. No tool creates a new board: if list_boards finds none, ask the user to create one with Plexus Diagram: New whiteboard here or open an existing board. For layout requests (align, tidy, spread out, bring cards closer together) use arrange_board with mode grid, row, column or outline, on chosen cards, one section or the whole board. Each write is one undo step.",
  keywords: Object.freeze(["whiteboard", "board", "diagram", "canvas", "mind map", "sticky", "cards", "section", "arrows", "connect", "arrange", "layout", "align", "spread", "closer", "flowchart", "shape", "color", "move", "delete", "restore", "highlights", "pdf"]),
  examples: Object.freeze(["what whiteboards do I have", "add a sticky note to my board", "draw the cards on my board closer together", "arrange my diagram cards cleanly", "connect these two cards with an arrow", "add a section called Ideas to my board", "make a mind map of this topic on my board", "colour the risks section red", "list the PDF highlights on my board"]),
  tools: Object.freeze([]),
});

export function installAiMeta(extensionAPI, win) {
  if (typeof extensionAPI?.ai?.addTool !== "function" || !win) return () => {};
  const entry = { ...AI_META, keywords: [...AI_META.keywords], examples: [...AI_META.examples], tools: [] };
  try {
    win.RoamExtensionTools ??= {};
    win.RoamExtensionTools[AI_META_KEY] = entry;
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (win.RoamExtensionTools?.[AI_META_KEY] === entry) delete win.RoamExtensionTools[AI_META_KEY];
    } catch { /* registry gone */ }
  };
}
