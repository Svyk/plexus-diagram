// R3-8: an uploaded file's name goes into its link label with Roam syntax characters taken out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadString } from "../src/model/upload-plan.js";

test("R3-8: braces, backticks and # in a file name do not reach the block text", () => {
  const s = uploadString("file", { url: "https://f/r.docx", name: "report {{iframe: https://x.example}} `x` #tag [v2].docx" });
  assert.equal(s, "[report iframe: https://x.example x tag v2 .docx](https://f/r.docx)");
  assert.doesNotMatch(s.slice(1, s.indexOf("](")), /[{}`#[\]()]/);
  assert.equal(uploadString("file", { url: "https://f/a", name: "{}#``" }), "[file](https://f/a)");
  assert.equal(uploadString("text", { text: "", name: "#notes.md" }), "notes.md");
});
