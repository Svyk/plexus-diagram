// Margin notes round, unit BFB item 1: a ^^span^^ whose words hold a {{macro}} or a ((block ref)) is never a span end,
// so neither a quote:: child nor a toQuote ever carries a live macro or a second reference. The arrow lands on the
// block as a whole-block link, as for a span over 500 characters. Spans beside one stay span ends.
import assert from "node:assert/strict";
import test from "node:test";
import { matchRendered, opaqueQuote, spanIndexOf, spanWantsGraphLink } from "../src/model/span-ends.js";

const blockCard = { type: "card", target: { kind: "block", uid: "teablock1" } };

test("a span over a TODO macro gives no span end, and no graph link is wanted for it", () => {
  const s = "Steep the ^^{{[[TODO]]}} green tea^^ for two minutes.";
  assert.deepEqual(matchRendered(s, [" green tea"]), [""]);
  assert.equal(spanIndexOf(s, [" green tea"], "{{[[TODO]]}} green tea"), -1);
  assert.equal(spanWantsGraphLink({ toQuote: "{{[[TODO]]}} green tea", toBlock: "teablock1" }, blockCard), false);
  assert.equal(opaqueQuote("{{[[TODO]]}} green tea"), true);
});

test("a span over a block reference gives no span end, and no graph link is wanted for it", () => {
  const s = "see ^^((abcdefghi)) here^^";
  assert.deepEqual(matchRendered(s, ["the referenced words here"]), [""]);
  assert.deepEqual(matchRendered(s, ["((abcdefghi)) here"]), [""], "even when the rendered words agree");
  assert.equal(spanWantsGraphLink({ toQuote: "((abcdefghi)) here", toBlock: "teablock1" }, blockCard), false);
  assert.equal(spanWantsGraphLink({ toQuote: "a {{embed}} b", toBlock: "teablock1" }, blockCard), false);
});

test("spans beside a macro or a block ref stay span ends; page refs, tags and bold inside a span stay allowed", () => {
  const s = "{{[[TODO]]}} ^^short steep^^ then ((abcdefghi)) and ^^water below boiling^^ ^^((abcdefghi))^^";
  assert.deepEqual(matchRendered(s, ["short steep", "water below boiling", "the ref"]), ["short steep", "water below boiling", ""]);
  assert.equal(spanIndexOf(s, ["short steep", "water below boiling", "the ref"], "water below boiling"), 1);
  assert.equal(spanWantsGraphLink({ toQuote: "short steep", toBlock: "teablock1" }, blockCard), true);
  assert.deepEqual(matchRendered("a ^^[[Oolong]] leaves^^ b", ["Oolong leaves"]), ["Oolong leaves"]);
  assert.deepEqual(matchRendered("a ^^#bridges **arch** span^^ b", ["#bridges arch span"]), ["#bridges arch span"]);
  assert.equal(opaqueQuote("Oolong leaves"), false);
});
