import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium, type BrowserContext, type Page } from "playwright";
import { parseDeck } from "../../src/core/parse.ts";
import type { Deck } from "../../src/core/deck.ts";
import { BRAND } from "../../src/brand.ts";
import { root } from "../verify/harness.ts";

const USAGE = `Usage: node scripts/desktop/check-app.ts --port <devtools port> --home <decks folder> [--agent]

Drives a running desktop app (started with --remote-debugging-port) through the release flows
and saves screenshots and PDFs to test-output/release/.`;

const { values } = parseArgs({ options: { port: { type: "string" }, home: { type: "string" }, agent: { type: "boolean" } } });
if (!values.port || !values.home) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(1);
}

const home = path.resolve(values.home);
const out = path.join(root, "test-output", "release");
const TURN_MS = 300_000;
const results: string[] = [];
mkdirSync(out, { recursive: true });

function check(ok: boolean, what: string) {
  const line = `${ok ? "PASS" : "FAIL"} ${what}`;
  results.push(line);
  process.stdout.write(`${line}\n`);
}

const settle = (ms = 700) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(test: () => boolean | Promise<boolean>, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await test()) return true;
    await settle(150);
  }
  return false;
}

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });

function deckOf(id: string): Deck {
  const parsed = parseDeck(readFileSync(path.join(home, id, "deck.yaml"), "utf8"));
  if (!parsed.ok) throw new Error(parsed.errors[0].message);
  return parsed.deck;
}

const playing = (page: Page) => page.evaluate(() => [...document.querySelectorAll("video")].some((video) => !video.paused && video.currentTime > 0));
const hashOf = (page: Page) => page.url().split("#")[1] ?? "";
const isFullScreen = (page: Page) => page.evaluate(() => window.innerWidth === screen.width && window.innerHeight === screen.height);

async function newWindow(context: BrowserContext, open: () => Promise<unknown>, pathStart: string) {
  const [page] = await Promise.all([
    context.waitForEvent("page", { predicate: (candidate) => new URL(candidate.url()).pathname.startsWith(pathStart) }),
    open(),
  ]);
  await page.waitForLoadState();
  return page;
}

async function pickMenu(page: Page, button: string, item: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function openSlide(page: Page, deck: string, slide: string) {
  await page.goto(`${new URL(page.url()).origin}/edit/${deck}#slide=${slide}`);
  await page.waitForSelector(`.canvas-stage .pd-slide[data-slide="${slide}"]`);
  await page.evaluate(() => document.fonts.ready);
}

async function welcome(page: Page) {
  const dialog = await until(() => page.locator(".dialog").isVisible());
  check(dialog, "first run shows the welcome dialog");
  await shot(page, "01-welcome");
  if (dialog) await page.getByRole("button", { name: "Start" }).click();
  await page.locator(".home-deck").first().click();
  await page.waitForSelector(".canvas-stage .pd-slide");
  await settle();
  await shot(page, "02-tour-deck");
  return new URL(page.url()).pathname.split("/")[2]!;
}

async function editInPlace(page: Page, deck: string) {
  await openSlide(page, deck, "what");
  await page.locator(".canvas-stage .pd-heading").click();
  await shot(page, "03-selected");
  await page.locator(".canvas-stage .pd-heading").dblclick();
  await page.keyboard.press("Meta+A");
  await page.keyboard.type("Edited in the app");
  await page.keyboard.press("Escape");
  check(
    await until(() => deckOf(deck).slides.find((slide) => slide.id === "what")?.title === "Edited in the app"),
    "editing the title in place saves deck.yaml",
  );
  await shot(page, "04-edited");
  await page.locator(".notes-text").click();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type(" [typed in the app]");
  const saved = await until(
    () =>
      deckOf(deck)
        .slides.find((slide) => slide.id === "what")
        ?.notes?.includes("[typed in the app]") ?? false,
  );
  check(saved, "typing in the speaker notes saves deck.yaml");
  await shot(page, "05-notes");
}

async function agentTurn(page: Page, deck: string) {
  await openSlide(page, deck, "quote");
  await page.locator(".canvas-stage .pd-quote").click();
  const before = deckOf(deck).slides.find((slide) => slide.id === "quote")?.text ?? "";
  const turns = await page.locator(".turn").count();
  await page.locator(".agent-input").fill("Make this shorter. Keep the word story. Then look at the slide to check it fits.");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".turn-foot.working", { timeout: 30_000 });
  await settle(5000);
  await shot(page, "06-agent-working");
  await page.waitForFunction((count) => document.querySelectorAll(".turn:not(.status-running)").length > count, turns, { timeout: TURN_MS });
  await settle(1200);
  await shot(page, "07-agent-done");
  const turn = page.locator(".turn").last();
  check(!(await turn.evaluate((el) => el.classList.contains("status-error"))), "the agent turn finished without an error");
  const after = deckOf(deck).slides.find((slide) => slide.id === "quote")?.text ?? "";
  check(after !== before && after.length < before.length, `the agent shortened the selected quote ("${after}")`);
  const looked = (await turn.innerText()).includes("Looked at slide");
  check(looked, "the agent looked at the slide (rendered by the app's own Chromium)");
  await turn.getByRole("button", { name: "Undo these changes" }).click();
  check(await until(() => deckOf(deck).slides.find((slide) => slide.id === "quote")?.text === before), "Undo these changes restores the quote");
  await shot(page, "08-agent-undone");
}

async function present(context: BrowserContext, page: Page) {
  const audience = await newWindow(context, () => pickMenu(page, "Present", "From the start"), "/present/");
  await audience.waitForSelector(".present-stage .pd-slide");
  check(await until(() => isFullScreen(audience), 5000), "Present opens in a fullscreen window");
  await settle(1500);
  await shot(audience, "09-present-fullscreen");
  await audience.keyboard.press("ArrowRight");
  check(await until(() => hashOf(audience) === "/2"), `Right moves to the next slide (${hashOf(audience)})`);
  const presenter = await newWindow(context, () => audience.keyboard.press("s"), "/presenter/");
  await presenter.waitForSelector(".p-current .pd-slide");
  await settle(800);
  await presenter.keyboard.press("ArrowRight");
  check(await until(() => hashOf(audience) === "/2/1"), `Right in the presenter window moves the audience window (${hashOf(audience)})`);
  await audience.keyboard.press("ArrowLeft");
  check(
    await until(async () => (await presenter.locator(".p-position").textContent())?.startsWith("Slide 2") ?? false),
    "Left in the audience window moves the presenter",
  );
  await shot(presenter, "10-presenter");
  await audience.keyboard.press("7");
  await audience.keyboard.press("Enter");
  check(await until(() => playing(audience)), "the video plays on slide 7");
  await presenter.bringToFront();
  await settle(1500);
  check(await playing(audience), "the video keeps playing while the presenter window has focus");
  await shot(audience, "11-present-video");
  await shot(presenter, "12-presenter-video");
  await presenter.close();
  await audience.close();
  await settle(1500);
}

async function exportPdfs(context: BrowserContext, page: Page, deck: string) {
  const kinds = [
    { item: "Slides (PDF)", name: "slides", file: "-slides.pdf", size: /960 x 540/ },
    { item: "Slides with notes (PDF)", name: "handout", file: "-slides-and-notes.pdf", size: /A4/ },
  ];
  for (const kind of kinds) {
    const viewer = await newWindow(context, () => pickMenu(page, "Export", kind.item), `/decks/${deck}/exports/`);
    await settle(2500);
    await shot(viewer, `13-pdf-${kind.name}-window`);
    const file = path.join(home, deck, "exports", decodeURIComponent(path.basename(new URL(viewer.url()).pathname)));
    check(file.endsWith(kind.file), `${kind.item} opens the exported file (${path.basename(file)})`);
    const copy = path.join(out, `${kind.name}.pdf`);
    cpSync(file, copy);
    const info = execFileSync("pdfinfo", [copy], { encoding: "utf8" });
    const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1]);
    check(pages === deckOf(deck).slides.filter((slide) => !slide.hidden).length, `${kind.item}: one page per visible slide (${pages})`);
    check(kind.size.test(info), `${kind.item}: page size ${/Page size:\s+(.+)/.exec(info)?.[1]}`);
    execFileSync("pdftoppm", ["-q", "-png", "-r", "40", "-f", "1", "-l", "3", copy, path.join(out, `14-pdf-${kind.name}-page`)]);
    await viewer.close();
  }
}

async function shareBuild(context: BrowserContext, page: Page, deck: string) {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const viewer = await newWindow(context, () => page.getByRole("button", { name: "Preview locally" }).click(), "/shared/");
  await viewer.waitForSelector(".viewer-slide .pd-slide");
  await settle(1000);
  await shot(viewer, "15-share-preview");
  const site = path.join(home, deck, BRAND.dataDir, "share", "site");
  const files = ["index.html", "deck.json", "viewer.js", "slides.pdf"].filter((name) => {
    try {
      return readFileSync(path.join(site, name)).length > 0;
    } catch {
      return false;
    }
  });
  check(files.length === 4, `the share build has the viewer, deck.json and slides.pdf (${files.join(", ")})`);
  await viewer.close();
  await page.keyboard.press("Escape");
}

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${values.port}`);
const context = browser.contexts()[0]!;
const editor = context.pages().find((page) => !page.url().includes("/print/"))!;
const deck = await welcome(editor);
await editInPlace(editor, deck);
if (values.agent) await agentTurn(editor, deck);
await present(context, editor);
await exportPdfs(context, editor, deck);
await shareBuild(context, editor, deck);
await browser.close();

const failed = results.filter((line) => line.startsWith("FAIL"));
process.stdout.write(`\n${results.length - failed.length} passed, ${failed.length} failed. Output in ${path.relative(root, out)}/\n`);
process.exitCode = failed.length ? 1 : 0;
