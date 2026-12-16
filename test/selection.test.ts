import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { commentLines, readComment } from "../src/core/comments.ts";
import { parseDeck } from "../src/core/parse.ts";
import { applyOps } from "../src/core/ops.ts";
import { deleteOps, elementId, mentionLabel, readMentions, resolveElement, selectionLines, type Mention } from "../src/core/selection.ts";
import { turnPrompt } from "../src/server/agentPrompt.ts";

const demo = readFileSync(new URL("../samples/demo/deck.yaml", import.meta.url), "utf8");

function deckOf(text: string) {
  const result = parseDeck(text);
  if (!result.ok) throw new Error(result.errors[0].message);
  return result;
}

test("element ids and labels name the slide and the field", () => {
  const { deck } = deckOf(demo);
  assert.equal(elementId({ slide: "what", field: "bullets", index: 2 }), "what.bullets[2]");
  assert.equal(elementId({ slide: "onefile", field: "number" }), "onefile.number");
  assert.equal(mentionLabel(deck, { kind: "element", slide: "what", field: "bullets", index: 2, text: "" }), "Slide 2 bullet 3");
  assert.equal(mentionLabel(deck, { kind: "element", slide: "onefile", field: "number", text: "" }), "Slide 4 big number");
  assert.equal(mentionLabel(deck, { kind: "element", slide: "motion", field: "media", text: "" }), "Slide 7 video");
  assert.equal(mentionLabel(deck, { kind: "notes", slide: "quote", start: 0, end: 5, text: "Pause" }), 'Slide 3 notes "Pause"');
});

test("selection lines give the agent ids, slide numbers and current text", () => {
  const { deck } = deckOf(demo);
  const mentions: Mention[] = [
    { kind: "element", slide: "what", field: "title", text: "What Agent Slides does" },
    { kind: "area", slide: "loop", box: { x: 1000, y: 200, w: 700, h: 600 }, elements: [{ slide: "loop", field: "media" }] },
    { kind: "notes", slide: "quote", start: 2, end: 22, text: deck.slides[2].notes!.slice(2, 22) },
  ];
  const lines = selectionLines(deck, mentions).join("\n");
  assert.match(lines, /what\.title \(title on slide 2, layout bullets\): "What Agent Slides does"/);
  assert.match(lines, /an area of slide 5 \(id "loop"\), x 1000 to 1700, y 200 to 800/);
  assert.match(lines, /loop\.media \(image on slide 5, layout split\): "assets\/loop\.svg"/);
  assert.match(lines, /quote\.notes, characters 2 to 22 of the speaker notes of slide 3/);
});

test("a selected bullet is found again after bullets move", () => {
  const { deck, doc } = deckOf(demo);
  const mention: Mention = { kind: "element", slide: "what", field: "bullets", index: 1, text: deck.slides[1].bullets![1] };
  applyOps(doc, [{ op: "insertItem", slide: "what", path: ["bullets"], index: 0, value: "A new first point" }]);
  const moved = deckOf(String(doc)).deck;
  assert.deepEqual(resolveElement(moved, mention as Extract<Mention, { kind: "element" }>), { slide: "what", field: "bullets", index: 2 });
  assert.match(selectionLines(moved, [mention])[0], /what\.bullets\[2\]/);
});

test("a deleted element is reported with what it said", () => {
  const { deck } = deckOf(demo);
  const lines = selectionLines(deck, [{ kind: "element", slide: "gone", field: "title", text: "Old title" }]);
  assert.match(lines[0], /gone\.title \(no longer in the deck; it said "Old title"\)/);
});

test("deleting a selection removes bullets from the end first and clears fields", () => {
  const { deck, doc } = deckOf(demo);
  const what = deck.slides[1];
  const ops = deleteOps(what, [
    { slide: "what", field: "bullets", index: 0 },
    { slide: "what", field: "bullets", index: 2 },
    { slide: "what", field: "title" },
    { slide: "what", field: "media" },
  ]);
  applyOps(doc, ops);
  const after = deckOf(String(doc)).deck.slides[1];
  assert.equal(after.title, undefined);
  assert.deepEqual(after.bullets, [what.bullets![1], what.bullets![3]]);
});

test("mentions from the browser are checked and trimmed", () => {
  const mentions = readMentions([
    { kind: "element", slide: "a", field: "title", text: "x" },
    { kind: "element", slide: "a", field: "nope" },
    {
      kind: "area",
      slide: "a",
      box: { x: 1, y: 2, w: 3, h: 4 },
      elements: [
        { slide: "a", field: "bullets", index: -1 },
        { slide: "a", field: "code" },
      ],
    },
    { kind: "notes", slide: "a", start: 0 },
    "junk",
  ]);
  assert.equal(mentions.length, 2);
  assert.deepEqual(mentions[1], {
    kind: "area",
    slide: "a",
    box: { x: 1, y: 2, w: 3, h: 4 },
    elements: [
      { slide: "a", field: "bullets" },
      { slide: "a", field: "code" },
    ],
  });
  assert.equal(readMentions(Array.from({ length: 100 }, () => ({ kind: "element", slide: "a", field: "title" }))).length, 40);
});

test("the turn prompt carries selection and open comments", () => {
  const { deck } = deckOf(demo);
  const comment = readComment({ text: "Too long", targets: [{ kind: "element", slide: "quote", field: "text", text: "" }] });
  assert.ok(comment);
  const comments = [
    { id: "c1", at: 1, ...comment },
    { id: "c2", at: 2, text: "Done already", targets: comment.targets, resolved: { at: 3, by: "you" as const } },
  ];
  const prompt = turnPrompt("Make this shorter", {
    slideNumber: 3,
    slideId: "quote",
    slideCount: 10,
    manualEdits: [],
    selection: selectionLines(deck, [{ kind: "element", slide: "quote", field: "text", text: deck.slides[2].text! }]),
    comments: commentLines(deck, comments),
  });
  assert.match(prompt, /<selection>\n- quote\.text \(text on slide 3, layout statement\)/);
  assert.match(prompt, /<comments>\n- comment c1: "Too long", left on:/);
  assert.doesNotMatch(prompt, /c2/);
  assert.ok(prompt.endsWith("\n\nMake this shorter"));
  assert.equal(readComment({ text: "  ", targets: comment.targets }), undefined);
});
