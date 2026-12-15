import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { BRAND } from "../src/brand.ts";
import { permissionFor, toolLabel } from "../src/server/agent.ts";
import { History } from "../src/server/history.ts";
import { importHtmlDeck } from "../src/server/import.ts";
import { publicDeck } from "../src/server/share.ts";
import { DeckStore } from "../src/server/store.ts";

const sample = fileURLToPath(new URL("../samples/demo", import.meta.url));
const stores: DeckStore[] = [];
after(() => stores.forEach((store) => store.close()));

function scratch() {
  return mkdtempSync(path.join(os.tmpdir(), `${BRAND.slug}-test-`));
}

function sampleStore() {
  const dir = path.join(scratch(), "tour");
  cpSync(sample, dir, { recursive: true });
  const store = new DeckStore("tour", dir);
  stores.push(store);
  return store;
}

test("agent may write inside the deck, also through a symlinked path", () => {
  const real = path.join(scratch(), "deck");
  mkdirSync(real);
  const link = `${real}-link`;
  symlinkSync(real, link);
  for (const [dir, file] of [
    [link, path.join(real, "deck.yaml")],
    [real, path.join(link, "deck.yaml")],
    [link, "assets/new.svg"],
  ]) {
    assert.deepEqual(permissionFor(dir, "Edit", { file_path: file }), { allow: true }, `${dir} -> ${file}`);
  }
});

test("agent may not write outside the deck or into its data folder", () => {
  const dir = path.join(scratch(), "deck");
  mkdirSync(dir);
  assert.equal(permissionFor(dir, "Write", { file_path: path.join(dir, "..", "other.yaml") }).allow, false);
  assert.equal(permissionFor(dir, "Edit", { file_path: path.join(dir, BRAND.dataDir, "agent.json") }).allow, false);
  assert.equal(permissionFor(dir, "Bash", { command: "ls" }).allow, false);
});

test("agent may read widely but not secrets", () => {
  const dir = scratch();
  assert.equal(permissionFor(dir, "Read", { file_path: path.join(os.homedir(), "notes.md") }).allow, true);
  assert.equal(permissionFor(dir, "Read", { file_path: path.join(os.homedir(), ".ssh", "id_ed25519") }).allow, false);
  assert.equal(permissionFor(dir, "Read", { file_path: path.join(dir, ".env") }).allow, false);
  assert.equal(permissionFor(dir, `mcp__${BRAND.mcpServer}__look_at_slides`, {}).allow, true);
});

test("tool labels show paths relative to the deck", () => {
  const real = path.join(scratch(), "deck");
  mkdirSync(real);
  symlinkSync(real, `${real}-link`);
  assert.equal(toolLabel(`${real}-link`, "Edit", { file_path: path.join(real, "deck.yaml") }), "Edited deck.yaml");
  assert.equal(toolLabel(real, "Read", { file_path: "assets/a.png" }), "Read assets/a.png");
});

test("history groups edits with the same key and keeps different keys apart", () => {
  const history = new History(scratch());
  history.record("a", { actor: "you", label: "Opened" });
  history.record("b", { actor: "you", label: "Typing", key: "s1:title:" });
  history.record("c", { actor: "you", label: "Typing", key: "s1:title:" });
  history.record("d", { actor: "you", label: "Split", key: "s1:split:1" });
  history.record("e", { actor: "you", label: "Split", key: "s1:split:2" });
  assert.equal(history.list().entries.length, 4);
  assert.equal(history.undo()?.text, "d");
  assert.equal(history.undo()?.text, "c");
  assert.equal(history.undo()?.text, "a");
  assert.equal(history.redo()?.text, "c");
});

test("store applies ops to deck.yaml and undoes them", () => {
  const store = sampleStore();
  const before = readFileSync(store.file, "utf8");
  store.apply([{ op: "set", slide: "quote", path: ["text"], value: "Changed" }], { actor: "you", label: "Edited" });
  assert.match(readFileSync(store.file, "utf8"), /text: Changed/);
  assert.equal(store.deck.slides.find((slide) => slide.id === "quote")?.text, "Changed");
  store.undo();
  assert.equal(readFileSync(store.file, "utf8"), before);
});

test("store picks up edits made to deck.yaml by other programs", () => {
  const store = sampleStore();
  writeFileSync(store.file, readFileSync(store.file, "utf8").replace("title: Talks you build by talking", "title: Edited elsewhere"));
  store.reload();
  assert.equal(store.deck.title, "Edited elsewhere");
  assert.equal(store.snapshot().actor, "file");
});

test("store keeps the last good deck when the file has a YAML error", () => {
  const store = sampleStore();
  const slides = store.deck.slides.length;
  writeFileSync(store.file, "title: [broken");
  store.reload();
  assert.equal(store.errors.length, 1);
  assert.equal(store.deck.slides.length, slides);
});

test("shared deck drops hidden slides and, unless asked, notes", () => {
  const store = sampleStore();
  const deck = { ...store.deck, slides: store.deck.slides.map((slide, i) => (i === 0 ? { ...slide, hidden: true } : slide)) };
  const withoutNotes = publicDeck(deck, false);
  assert.equal(withoutNotes.slides.length, deck.slides.length - 1);
  assert.ok(withoutNotes.slides.every((slide) => slide.notes === undefined));
  assert.ok(publicDeck(deck, true).slides.some((slide) => slide.notes));
});

test("imports an HTML deck with sections, notes and media", () => {
  const dir = scratch();
  writeFileSync(path.join(dir, "pic.png"), "png");
  writeFileSync(
    path.join(dir, "talk.html"),
    `<html><head><title>My talk</title></head><body>
      <section class="slide" data-id="intro"><h1>Hello</h1><aside class="notes"><p>Say hi <span class="cue">click</span></p></aside></section>
      <section class="slide"><h2>Points</h2><ul><li>One</li><li>Two</li></ul></section>
      <section class="slide"><h2>Look</h2><img src="pic.png"></section>
    </body></html>`,
  );
  const deck = importHtmlDeck(path.join(dir, "talk.html"), path.join(dir, "out"));
  assert.equal(deck.title, "My talk");
  assert.equal(deck.slides.length, 3);
  assert.equal(deck.slides[0].id, "intro");
  assert.match(deck.slides[0].notes ?? "", /Say hi \[click\]/);
  assert.deepEqual(deck.slides[1].bullets, ["One", "Two"]);
  assert.equal(deck.slides[2].media, "assets/pic.png");
  assert.equal(readFileSync(path.join(dir, "out", "assets", "pic.png"), "utf8"), "png");
});

test("import keeps words apart across block-like elements and joins inline ones", () => {
  const dir = scratch();
  writeFileSync(
    path.join(dir, "talk.html"),
    `<section class="slide"><h1><span class="line">Mobile &amp; AI meet-up</span><span class="line">Berlin</span></h1>
      <ul><li><span>18:30</span><div><b>Welcome</b></div></li><li>Spend time on the <strong>story</strong>, always</li></ul></section>`,
  );
  const deck = importHtmlDeck(path.join(dir, "talk.html"), path.join(dir, "out"));
  assert.equal(deck.slides[0].title, "Mobile & AI meet-up Berlin");
  assert.deepEqual(deck.slides[0].bullets, ["18:30 Welcome", "Spend time on the story, always"]);
});

test("comments are saved next to the deck, resolved and announced", () => {
  const store = sampleStore();
  const events: string[] = [];
  store.subscribe((event) => events.push(event.type));
  const comment = store.comments.add("Too long", [{ kind: "element", slide: "quote", field: "text", text: "x" }]);
  store.comments.resolve(comment.id, "agent", "Cut it to six words");
  const saved = JSON.parse(readFileSync(path.join(store.dataDir, "comments.json"), "utf8"));
  assert.equal(saved.comments[0].resolved.by, "agent");
  assert.equal(saved.comments[0].resolved.reply, "Cut it to six words");
  assert.deepEqual(events, ["comments", "comments"]);
  store.comments.remove(comment.id);
  assert.equal(store.comments.all().length, 0);
  assert.throws(() => store.comments.resolve("nope", "you"));
});
