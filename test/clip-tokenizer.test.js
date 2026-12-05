import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { CLIP_MAX_LENGTH, createClipTokenizer } from "../src/model/clip/tokenizer.js";

const REF = JSON.parse(readFileSync(new URL("./fixtures/clip-tokenizer-ref.json", import.meta.url), "utf8"));
const SUBSET = JSON.parse(readFileSync(new URL("./fixtures/clip-tokenizer-subset.json", import.meta.url), "utf8"));

test("CLIP tokenizer matches transformers.js reference exactly on all 50 fixture strings", () => {
  assert.ok(REF.cases.length >= 40, `expected >= 40 reference cases, got ${REF.cases.length}`);
  const tok = createClipTokenizer(SUBSET);
  assert.equal(tok.maxLength, CLIP_MAX_LENGTH);
  assert.equal(tok.bosId, 49406);
  assert.equal(tok.eosId, 49407);
  assert.equal(tok.padId, 0);

  for (let i = 0; i < REF.cases.length; i += 1) {
    const item = REF.cases[i];
    // transformers.js truncates past 77 tokens without restoring EOS; pass preserveEos: false for parity.
    const { inputIds, attentionMask } = tok.encode(item.text, { preserveEos: false });
    assert.equal(inputIds.length, 77, `case ${i} inputIds length`);
    assert.equal(attentionMask.length, 77, `case ${i} attentionMask length`);
    assert.deepEqual(Array.from(inputIds), item.inputIds, `case ${i} inputIds mismatch for ${JSON.stringify(item.text.slice(0, 50))}`);
    assert.deepEqual(Array.from(attentionMask), item.attentionMask, `case ${i} attentionMask mismatch for ${JSON.stringify(item.text.slice(0, 50))}`);
  }
});

test("CLIP tokenizer preserves EOS by default on strings over 75 tokens and supports JSON string input", () => {
  const tok = createClipTokenizer(JSON.stringify(SUBSET));
  const a = tok.encode("a photo of a cat");
  const b = tok.encode("a photo of a cat");
  assert.deepEqual(Array.from(a.inputIds), Array.from(b.inputIds));
  assert.deepEqual(Array.from(a.attentionMask), Array.from(b.attentionMask));

  const longText = "word ".repeat(100).trim();
  const kept = tok.encode(longText);
  assert.equal(kept.inputIds[0], 49406);
  assert.equal(kept.inputIds[76], 49407);
  assert.equal(kept.attentionMask[76], 1);

  const dropped = tok.encode(longText, { preserveEos: false });
  assert.equal(dropped.inputIds[0], 49406);
  assert.notEqual(dropped.inputIds[76], 49407);
});

test("CLIP tokenizer maps unknown vocab tokens to unkId and validates inputs", () => {
  const tiny = createClipTokenizer({
    added_tokens: [
      { id: 10, content: "<|startoftext|>", normalized: true, special: true },
      { id: 11, content: "<|endoftext|>", normalized: false, special: true },
    ],
    post_processor: {
      cls: ["<|startoftext|>", 10],
      sep: ["<|endoftext|>", 11],
    },
    model: {
      unk_token: "<|endoftext|>",
      end_of_word_suffix: "</w>",
      vocab: { "!": 0, "a</w>": 1, "<|startoftext|>": 10, "<|endoftext|>": 11 },
      merges: [],
    },
  });
  const out = tiny.encode("a z");
  assert.deepEqual(Array.from(out.inputIds.slice(0, 5)), [10, 1, 11, 11, 0]);
  assert.deepEqual(Array.from(out.attentionMask.slice(0, 5)), [1, 1, 1, 1, 0]);

  assert.throws(() => createClipTokenizer(null), TypeError);
  assert.throws(() => tiny.encode("a", { maxLength: 1 }), RangeError);
});

test("CLIP tokenizer matches reference on full tokenizer.json when PXD_CLIP_MODELS is set", { skip: !process.env.PXD_CLIP_MODELS }, () => {
  const full = JSON.parse(readFileSync(resolve(process.env.PXD_CLIP_MODELS, "tokenizer.json"), "utf8"));
  const tok = createClipTokenizer(full);
  assert.equal(tok.vocabSize, 49408);
  for (let i = 0; i < REF.cases.length; i += 1) {
    const item = REF.cases[i];
    const { inputIds, attentionMask } = tok.encode(item.text, { preserveEos: false });
    assert.deepEqual(Array.from(inputIds), item.inputIds, `full case ${i} inputIds`);
    assert.deepEqual(Array.from(attentionMask), item.attentionMask, `full case ${i} attentionMask`);
  }
});
