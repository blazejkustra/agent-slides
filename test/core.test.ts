import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseDeck } from "../src/core/parse.ts";
import { applyOps, assignMissingIds } from "../src/core/ops.ts";
import { revertOps } from "../src/core/revert.ts";
import { inlineHtml, notesHtml } from "../src/core/markdown.ts";
import { spokenWords, stepCount } from "../src/core/deck.ts";

const demo = readFileSync(new URL("../samples/demo/deck.yaml", import.meta.url), "utf8");

function parsed(text: string) {
  const result = parseDeck(text);
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join("; "));
  return result;
}

test("the demo deck parses with every slide id", () => {
  const { deck, warnings } = parsed(demo);
  assert.equal(deck.theme, "paper");
  assert.equal(deck.slides.length, 10);
  assert.deepEqual(warnings, []);
  assert.equal(deck.slides[0].id, "open");
  assert.match(deck.slides[0].notes ?? "", /Holding slide/);
});

test("a YAML error is reported with its line", () => {
  const result = parseDeck("title: x\nslides:\n  - id: a\n    title: [unclosed\n");
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.errors[0].line);
});

test("editing one field keeps comments and the rest of the file", () => {
  const text = "# my talk\ntitle: Demo\nslides:\n  - id: a # first\n    layout: bullets\n    title: Old\n";
  const { doc } = parsed(text);
  applyOps(doc, [{ op: "set", slide: "a", path: ["title"], value: "New" }]);
  assert.equal(String(doc), "# my talk\ntitle: Demo\nslides:\n  - id: a # first\n    layout: bullets\n    title: New\n");
});

test("multi-line notes are written as a block", () => {
  const { doc } = parsed("title: Demo\nslides:\n  - id: a\n    layout: title\n");
  applyOps(doc, [{ op: "set", slide: "a", path: ["notes"], value: "- one\n- two\n" }]);
  assert.match(String(doc), /notes: \|\n\s+- one\n\s+- two/);
  assert.equal(parsed(String(doc)).deck.slides[0].notes, "- one\n- two\n");
});

test("slides can be inserted, moved and deleted by id", () => {
  const { doc } = parsed(demo);
  applyOps(doc, [
    { op: "insertSlide", index: 1, slide: { id: "new1", layout: "section", title: "Inserted" } },
    { op: "moveSlide", slide: "thanks", index: 0 },
    { op: "deleteSlide", slide: "quote" },
  ]);
  const ids = parsed(String(doc)).deck.slides.map((s) => s.id);
  assert.deepEqual(ids.slice(0, 3), ["thanks", "open", "new1"]);
  assert.ok(!ids.includes("quote"));
});

test("bullet items can be inserted and removed", () => {
  const { doc } = parsed(demo);
  applyOps(doc, [
    { op: "insertItem", slide: "what", path: ["bullets"], index: 1, value: "Extra" },
    { op: "deleteItem", slide: "what", path: ["bullets"], index: 0 },
  ]);
  const bullets = parsed(String(doc)).deck.slides[1].bullets;
  assert.equal(bullets?.[0], "Extra");
  assert.equal(bullets?.length, 4);
});

test("missing ids get a temporary id and can be written back", () => {
  const result = parsed("title: Demo\nslides:\n  - layout: title\n    title: Hi\n");
  assert.deepEqual(result.missingIds, [0]);
  assignMissingIds(result.doc, new Map([[0, "abcd"]]));
  assert.match(String(result.doc), /- id: abcd\n\s+layout: title/);
});

test("reverting a turn keeps edits the user made afterwards", () => {
  const before = parsed(demo).deck;
  const afterDoc = parsed(demo).doc;
  applyOps(afterDoc, [
    { op: "set", slide: "what", path: ["title"], value: "Agent title" },
    { op: "set", slide: "quote", path: ["text"], value: "Agent text" },
    { op: "insertSlide", index: 2, slide: { id: "agnt", layout: "bullets", title: "Added by agent" } },
    { op: "deleteSlide", slide: "keys" },
  ]);
  const after = parsed(String(afterDoc)).deck;
  const currentDoc = parsed(String(afterDoc)).doc;
  applyOps(currentDoc, [{ op: "set", slide: "quote", path: ["text"], value: "User rewrote it" }]);
  const current = parsed(String(currentDoc)).deck;
  applyOps(currentDoc, revertOps(before, after, current));
  const reverted = parsed(String(currentDoc)).deck;
  const slide = (id: string) => reverted.slides.find((s) => s.id === id);
  assert.equal(slide("what")?.title, "What Agent Slides does");
  assert.equal(slide("quote")?.text, "User rewrote it");
  assert.equal(slide("agnt"), undefined);
  assert.equal(slide("keys")?.title, "Keys worth remembering");
  assert.deepEqual(
    reverted.slides.map((s) => s.id),
    before.slides.map((s) => s.id),
  );
});

test("build steps follow the layout", () => {
  const { deck } = parsed(demo);
  const steps = Object.fromEntries(deck.slides.map((s) => [s.id, stepCount(s)]));
  assert.deepEqual(steps, { open: 0, what: 4, quote: 0, onefile: 1, loop: 4, format: 3, motion: 0, present: 0, keys: 0, thanks: 0 });
});

test("inline markdown is escaped and formatted", () => {
  assert.equal(inlineHtml("**Bold** <b> `a<b`"), "<strong>Bold</strong> &lt;b&gt; <code>a&lt;b</code>");
  assert.equal(inlineHtml("[x](javascript:alert(1))"), '<a href="#" target="_blank" rel="noopener">x</a>)');
});

test("notes render cues and stage directions", () => {
  const html = notesHtml("- [click] Next point\n- Say it [smile]\n\nA paragraph");
  assert.equal(html, '<ul><li><span class="cue">click</span> Next point</li><li>Say it <span class="dir">[smile]</span></li></ul><p>A paragraph</p>');
  assert.equal(spokenWords("- [click] Next point [smile]"), 2);
});

test("media focus and size are read only when valid", () => {
  const { deck } = parsed(
    "title: x\nslides:\n  - id: a\n    layout: media\n    media: a.png\n    focus: 20% 80%\n    size: 60\n  - id: b\n    layout: media\n    focus: left\n    size: 3\n",
  );
  assert.equal(deck.slides[0].focus, "20% 80%");
  assert.equal(deck.slides[0].size, 60);
  assert.equal(deck.slides[1].focus, undefined);
  assert.equal(deck.slides[1].size, undefined);
});
