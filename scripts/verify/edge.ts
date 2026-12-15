import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { stringify } from "yaml";
import type { Slide } from "../../src/core/deck.ts";
import { exportPdfs } from "./export.ts";
import { BASE, DECK, MOD, SAMPLE, check, deckFile, deckOf, deckPath, newPage, openEditor, resetDeck, settle, shot, slideOf, step, until } from "./harness.ts";

const DIR = "edge";
const POLISH = "Zażółć gęślą jaźń, Łódź i Kraków";
const LONG = "This bullet keeps going ".repeat(30).trim();

function writeDeck(home: string, id: string, slides: Slide[], title = id) {
  mkdirSync(path.join(home, id, "assets"), { recursive: true });
  writeFileSync(deckPath(home, id), stringify({ title, theme: "paper", slides }, { lineWidth: 0 }));
}

async function emptyDeck(browser: Browser, home: string) {
  writeDeck(home, "empty", []);
  const page = await newPage(browser, "edge");
  await page.goto(`${BASE}/edit/empty`);
  await page.waitForSelector(".canvas-empty");
  check(true, "edge: an empty deck opens with a hint instead of a slide");
  await shot(page, DIR, "empty-deck");
  await page.goto(`${BASE}/present/empty`);
  await settle(600);
  await shot(page, DIR, "empty-present");
  const { file } = (await (
    await fetch(`${BASE}/api/decks/empty/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"kind":"slides"}' })
  ).json()) as { file?: string };
  check(Boolean(file), "edge: an empty deck still exports a PDF");
  await page.goto(`${BASE}/edit/empty`);
  await page.waitForSelector(".canvas-empty");
  await page.getByRole("button", { name: "Add slide" }).click();
  await page
    .locator(".menu-list button, .layout-picker button")
    .first()
    .click()
    .catch(() => {});
  check(await until("first slide", () => deckOf(home, "empty").slides.length === 1), "edge: Add slide works on an empty deck");
  await page.context().close();
}

async function longText(browser: Browser, home: string) {
  writeDeck(home, "long", [
    { id: "long", layout: "bullets", title: "A title that runs on and on to see how the slide copes with it", bullets: [LONG, LONG, "Short"] },
  ]);
  const page = await newPage(browser, "edge");
  await openEditor(page, "long", "long");
  await page.locator(".canvas-stage .pd-bullets li").first().click();
  await settle(400);
  const overflow = () =>
    page.evaluate(() => {
      const slide = document.querySelector<HTMLElement>(".canvas-stage .pd-slide");
      return slide ? slide.scrollHeight - slide.clientHeight : Infinity;
    });
  const fits = await until("long text fits", async () => (await overflow()) <= 2);
  check(fits, `edge: very long text shrinks to fit the slide (${await overflow()} px over)`);
  await shot(page, DIR, "long-text");
  await page.context().close();
}

async function manySlides(browser: Browser, home: string) {
  const slides: Slide[] = Array.from({ length: 60 }, (_, i) => ({
    id: `s${i + 1}`,
    layout: "bullets",
    title: `Slide number ${i + 1}`,
    bullets: ["One", "Two"],
    notes: `Notes ${i + 1}`,
  }));
  writeDeck(home, "many", slides);
  const page = await newPage(browser, "edge");
  const started = Date.now();
  await openEditor(page, "s55", "many");
  check((await page.locator(".thumbs .thumb").count()) === 60, `edge: a 60 slide deck opens in the editor (${Date.now() - started} ms)`);
  await page.locator(".canvas-stage .pd-heading").click();
  check(
    (await page.locator(".composer .context-chip").allTextContents())[0]?.startsWith("Slide 55 title") ?? false,
    "edge: selection on slide 55 names the right slide",
  );
  await shot(page, DIR, "sixty-slides");
  await page.goto(`${BASE}/present/many#/58`);
  await page.waitForSelector(".present-stage .pd-slide");
  check((await page.locator(".present-stage .pd-heading").textContent()) === "Slide number 58", "edge: present mode jumps to slide 58");
  await page.context().close();
  await exportPdfs(60, "many", "edge/export-sixty");
}

async function polishText(browser: Browser, home: string) {
  const page = await newPage(browser, "edge");
  await openEditor(page, "what");
  await page.locator(".canvas-stage .pd-heading").dblclick();
  await page.keyboard.press(`${MOD}+A`);
  await page.keyboard.type(POLISH);
  await page.keyboard.press("Escape");
  check(await until("polish", () => slideOf(home, "what")?.title === POLISH), "edge: Polish diacritics typed on the slide are saved as typed");
  await page.locator(".notes-text").fill(`- ${POLISH}\n`);
  await page.locator(".agent-input").click();
  check(await until("polish notes", () => slideOf(home, "what")?.notes?.includes(POLISH) ?? false), "edge: Polish diacritics in the notes are saved");
  await shot(page, DIR, "polish");
  const files = await exportPdfs(10, DECK, "edge/export-polish");
  const text = execFileSync("pdftotext", [files.slides, "-"], { encoding: "utf8" });
  check(text.includes("gęślą jaźń"), "edge: the PDF keeps the Polish letters as text");
  await page.context().close();
}

async function editedOnDisk(browser: Browser, home: string) {
  await resetDeck(home);
  const page = await newPage(browser, "edge");
  await openEditor(page, "what");
  await page.locator(".canvas-stage .pd-heading").dblclick();
  await page.keyboard.press(`${MOD}+A`);
  await page.keyboard.type("Typed while the file changes");
  writeFileSync(deckPath(home), deckFile(home).replace("Four things, one per click", "Changed in another editor"));
  await settle(900);
  await page.keyboard.press("Escape");
  const both = await until("both kept", () => {
    const slide = slideOf(home, "what");
    return slide?.title === "Typed while the file changes" && (slide.notes?.includes("Changed in another editor") ?? false);
  });
  check(both, "edge: a change made on disk while typing on the slide keeps both");
  check(
    await until("notes refresh", async () => (await page.locator(".notes-text").inputValue()).includes("Changed in another editor")),
    "edge: the notes box shows the change from disk",
  );
  writeFileSync(deckPath(home), deckFile(home).replace("title: Typed while the file changes", "title: Renamed on disk"));
  check(
    await until("canvas refresh", async () => (await page.locator(".canvas-stage .pd-heading").textContent()) === "Renamed on disk"),
    "edge: the slide updates when deck.yaml changes on disk",
  );
  await shot(page, DIR, "edited-on-disk");
  await page.context().close();
}

async function twoTabs(browser: Browser, home: string) {
  const first = await newPage(browser, "edge");
  const second = await first.context().newPage();
  await openEditor(first, "quote");
  await openEditor(second, "quote");
  await first.locator(".canvas-stage .pd-quote").dblclick();
  await first.keyboard.press(`${MOD}+A`);
  await first.keyboard.type("Edited in the first tab");
  await first.keyboard.press("Escape");
  check(
    await until("second tab", async () => (await second.locator(".canvas-stage .pd-quote").textContent()) === "Edited in the first tab"),
    "edge: an edit in one tab shows up in the other",
  );
  await second.locator(".notes-text").fill("Notes from the second tab\n");
  await second.locator(".agent-input").click();
  check(
    await until("first tab notes", async () => (await first.locator(".notes-text").inputValue()).startsWith("Notes from the second tab")),
    "edge: notes typed in the second tab reach the first",
  );
  check(slideOf(home, "quote")?.text === "Edited in the first tab", "edge: both tabs saved to the same deck.yaml");
  await shot(second, DIR, "second-tab");
  await first.context().close();
}

async function serverRestart(browser: Browser, home: string, restart: () => Promise<void>) {
  const page = await newPage(browser, "edge");
  await openEditor(page, "onefile");
  await restart();
  await settle(2500);
  await page.locator(".canvas-stage .pd-label").dblclick();
  await page.keyboard.press(`${MOD}+A`);
  await page.keyboard.type("Saved after a restart");
  await page.keyboard.press("Escape");
  check(
    await until("after restart", () => slideOf(home, "onefile")?.label === "Saved after a restart", 10_000),
    "edge: edits still save after the server restarts mid-session",
  );
  writeFileSync(deckPath(home), deckFile(home).replace("label: Saved after a restart", "label: Pushed after restart"));
  check(
    await until("push after restart", async () => (await page.locator(".canvas-stage .pd-label").textContent()) === "Pushed after restart", 10_000),
    "edge: live updates resume after the restart",
  );
  await page.context().close();
}

export async function edgeCases(browser: Browser, home: string, restart: () => Promise<void>) {
  await step("edge: empty deck", () => emptyDeck(browser, home));
  await step("edge: long text", () => longText(browser, home));
  await step("edge: sixty slides", () => manySlides(browser, home));
  cpSync(path.join(SAMPLE, "deck.yaml"), deckPath(home));
  await settle();
  await step("edge: Polish text", () => polishText(browser, home));
  await step("edge: edited on disk", () => editedOnDisk(browser, home));
  await step("edge: two tabs", () => twoTabs(browser, home));
  await step("edge: server restart", () => serverRestart(browser, home, restart));
}
