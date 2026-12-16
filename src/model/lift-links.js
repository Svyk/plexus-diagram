// L7 (margin notes): the label check and the `label:: ((uid))` writes of a lifted note's links. Small on purpose: the
// session imports it for writeLift without the lift piece. checkLinkLabel is the margin-notes core's checkLabel.
import { applyAttrOp, checkLinkLabel as boardCheckLinkLabel, planAddValue } from "./attr-model.js";

export const LINK_LABEL = "about";
export const LINK_LABEL_MAX = 60;

// A link label as the shared core checks it. { ok: true, label } | { ok: false, reason }.
export function checkLinkLabel(label, passThrough = []) {
  return boardCheckLinkLabel(label, { passThrough });
}

// The creates that link a new note block to its targets through the attribute model (planAddValue, chained on a
// working copy): one `label:: ((uid))` block per label, refs of one label in one refs-only tail. links: [{ label,
// uid }]. home: the note's uid. Returns [{ uid, parentUid, string, order: "last" }].
export function linkAttrOps({ links = [], home, generateUid, passThrough } = {}) {
  const ops = [];
  let assertions = [];
  for (const l of links) {
    if (!home || !l?.uid) continue;
    const op = planAddValue({ name: l.label, assertions, ref: `((${l.uid}))`, home, passThrough });
    if (!op) continue;
    if (op.op === "create") {
      const made = { ...op, uid: generateUid() };
      ops.push({ uid: made.uid, parentUid: made.parent, string: made.string, order: "last" });
      assertions = applyAttrOp(assertions, made, { passThrough });
    } else if (op.op === "string") {
      const mine = ops.find((o) => o.uid === op.uid);
      if (mine) mine.string = op.string;
      assertions = applyAttrOp(assertions, op, { passThrough });
    }
  }
  return ops;
}
