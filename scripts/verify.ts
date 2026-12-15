import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BRAND, settingKey } from "../src/brand.ts";
import { parseDeck } from "../src/core/parse.ts";
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "test-output");
const PORT = 4391;
const BASE = `http://127.0.0.1:${PORT}`;
const DECK = "tour";
const withAgent = process.argv.includes("--agent");
const engines = process.argv.includes("--webkit-only") ? [webkit] : process.argv.includes("--chromium-only") ? [chromium] : [chromium, webkit];

const results: string[] = [];
const check = (ok: boolean, what: string) => {
  results.push(`${ok ? "PASS" : "FAIL"} ${what}`);
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${what}\n`);
};

function startServer(home: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [path.join(root, "src/server/main.ts"), "--home", home, "--port", String(PORT), "--no-open"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise((resolve) => child.stdout?.on("data", (chunk: Buffer) => chunk.toString().includes("running at") && resolve(child)));
}

const deckFile = (home: string) => readFileSync(path.join(home, DECK, "deck.yaml"), "utf8");

async function newPage(browser: Browser, options: { width?: number; height?: number; dark?: boolean; video?: string; firstRun?: boolean } = {}) {
  const context = await browser.newContext({
    viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
    colorScheme: options.dark ? "dark" : "light",
    recordVideo: options.video ? { dir: options.video, size: { width: options.width ?? 1440, height: options.height ?? 900 } } : undefined,
  });
  if (!options.firstRun) await context.addInitScript((key) => localStorage.setItem(key, "1"), settingKey("welcomed"));
  const page = await context.newPage();
  page.on("pageerror", (error) => check(false, `no page error (${error.message})`));
  return page;
}

const END_KEY = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End";
const SELECT_ALL = process.platform === "darwin" ? "Meta+A" : "Control+A";
const bulletsOf = (yaml: string, id: string) => {
  const parsed = parseDeck(yaml);
  return parsed.ok ? (parsed.deck.slides.find((slide) => slide.id === id)?.bullets ?? []) : [];
};

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });

async function editorFlow(browser: Browser, engine: string, home: string) {
  const page = await newPage(browser);
  await page.goto(`${BASE}/edit/${DECK}#slide=what`);
  await page.waitForSelector(".canvas-stage .pd-slide");
  await shot(page, `${engine}-editor`);

  const title = page.locator(".canvas-stage .pd-heading");
  await title.click();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type("What Podium does for you");
  await page.keyboard.press("Enter");
  const notes = page.locator(".notes-text");
  await notes.click();
  await notes.press(END_KEY);
  await page.keyboard.type(` [${engine} edit]`);
  await page.locator(".agent-input").click();
  await page.waitForTimeout(900);
  const afterEdits = deckFile(home);
  check(afterEdits.includes("title: What Podium does for you"), `${engine}: inline title edit is saved to deck.yaml`);
  check(afterEdits.includes(`[${engine} edit]`), `${engine}: notes edit is saved to deck.yaml`);

  const original = bulletsOf(deckFile(home), "what");
  const bullet = page.locator(".canvas-stage .pd-bullets li").nth(1);
  await bullet.click();
  await page.keyboard.press(END_KEY);
  await page.keyboard.press("Enter");
  await page.keyboard.type("A bullet added by hand");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(900);
  const split = bulletsOf(deckFile(home), "what");
  const expected = [...original.slice(0, 2), "A bullet added by hand", ...original.slice(2)];
  check(JSON.stringify(split) === JSON.stringify(expected), `${engine}: Enter at the end of a bullet adds one new bullet (${split.length} bullets)`);
  await shot(page, `${engine}-editor-edited`);

  await bullet.click();
  await page.keyboard.press(END_KEY);
  for (const _ of "side by side") await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(900);
  const middle = bulletsOf(deckFile(home), "what");
  check(middle[1]?.endsWith("live") && middle[2] === "side by side", `${engine}: Enter mid-bullet splits it in two (${middle[1]} | ${middle[2]})`);

  await page.locator('button[title^="Undo"]').click();
  await page.waitForTimeout(600);
  check(JSON.stringify(bulletsOf(deckFile(home), "what")) === JSON.stringify(split), `${engine}: Undo reverts the split in one step`);
  await page.locator('button[title^="Undo"]').click();
  await page.waitForTimeout(600);
  check(JSON.stringify(bulletsOf(deckFile(home), "what")) === JSON.stringify(original), `${engine}: Undo reverts the new bullet and its text in one step`);
  await page.locator('button[title="History"]').click();
  await page.waitForSelector(".history-list");
  await shot(page, `${engine}-history`);
  await page.keyboard.press("Escape");
  await page.context().close();
}

async function presentFlow(browser: Browser, engine: string) {
  const page = await newPage(browser, { width: 1280, height: 720, video: path.join(out, `${engine}-present-video`) });
  await page.goto(`${BASE}/present/${DECK}#/2`);
  await page.waitForSelector(".present-stage .pd-slide");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(600);
  check(page.url().endsWith("#/2/2"), `${engine}: Right reveals builds one at a time (${page.url().split("#")[1]})`);
  await shot(page, `${engine}-present-build`);
  await page.keyboard.press("?");
  await shot(page, `${engine}-present-help`);
  await page.keyboard.press("?");
  const [presenter] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("s")]);
  await presenter.setViewportSize({ width: 1280, height: 800 });
  await presenter.waitForSelector(".p-current .pd-slide");
  await presenter.waitForTimeout(500);
  await presenter.keyboard.press("ArrowRight");
  await presenter.waitForTimeout(600);
  check(page.url().endsWith("#/2/3"), `${engine}: Right in the presenter window moves the audience window (${page.url().split("#")[1]})`);
  const label = await presenter.locator(".p-position").textContent();
  check(label === "Slide 2 of 10", `${engine}: presenter shows the slide count (${label})`);
  await shot(presenter, `${engine}-presenter`);
  await page.keyboard.press("7");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  const playing = await page.evaluate(() => [...document.querySelectorAll("video")].some((video) => !video.paused));
  check(playing, `${engine}: the video plays on slide 7`);
  await presenter.bringToFront();
  await presenter.waitForTimeout(1500);
  const stillPlaying = await page.evaluate(() => [...document.querySelectorAll("video")].some((video) => !video.paused));
  check(stillPlaying, `${engine}: the video keeps playing while the presenter window has focus`);
  await shot(presenter, `${engine}-presenter-video`);
  await shot(page, `${engine}-present-video`);
  await page.context().close();
}

async function viewerFlow(browser: Browser, engine: string) {
  for (const dark of [false, true]) {
    for (const width of [1440, 390]) {
      const page = await newPage(browser, { width, height: width > 600 ? 900 : 844, dark });
      await page.goto(`${BASE}/shared/${DECK}/`);
      await page.waitForSelector(".viewer-slide .pd-slide");
      await page.waitForTimeout(700);
      const name = `${engine}-shared-${width}-${dark ? "dark" : "light"}`;
      await shot(page, name);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      check(!overflow, `${engine}: shared page has no sideways scroll at ${width}px ${dark ? "dark" : "light"}`);
      await page.context().close();
    }
  }
}

async function editorAppearance(browser: Browser, engine: string) {
  const page = await newPage(browser, { dark: true });
  await page.goto(`${BASE}/edit/${DECK}#slide=format`);
  await page.waitForSelector(".canvas-stage .pd-slide");
  await page.waitForTimeout(500);
  await shot(page, `${engine}-editor-dark`);
  await page.goto(`${BASE}/`);
  await page.waitForSelector(".home-deck");
  await page.waitForTimeout(500);
  await shot(page, `${engine}-home-dark`);
  await page.context().close();
  const light = await newPage(browser, { firstRun: true });
  await light.goto(`${BASE}/`);
  await light.waitForSelector(".dialog");
  await shot(light, `${engine}-welcome`);
  await light.context().close();
}

function bottomRow(pgm: Buffer) {
  const [, width, height] = /^P5\s+(\d+)\s+(\d+)\s+\d+\s/.exec(pgm.subarray(0, 40).toString("latin1"))?.map(Number) ?? [];
  return [...pgm.subarray(pgm.length - width, pgm.length)].slice(0, height ? width : 0);
}

async function exportFlow(engine: string) {
  for (const kind of ["slides", "handout"] as const) {
    const res = await fetch(`${BASE}/api/decks/${DECK}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
    });
    const { file } = (await res.json()) as { file: string };
    const target = path.join(out, `${engine}-${kind}.pdf`);
    cpSync(file, target);
    const pages = execFileSync("pdfinfo", [target], { encoding: "utf8" }).match(/Pages:\s+(\d+)/)?.[1];
    check(pages === "10", `${kind} PDF has one page per slide (${pages})`);
    execFileSync("pdftoppm", ["-q", "-png", "-r", "40", target, path.join(out, `${engine}-${kind}-page`)]);
  }
  const gray = execFileSync("pdftoppm", ["-q", "-gray", "-r", "10", "-f", "3", "-l", "3", "-singlefile", path.join(out, `${engine}-slides.pdf`)]);
  const lastRow = bottomRow(gray);
  check(
    lastRow.some((value) => value < 250),
    "slides PDF fills the whole page down to the bottom edge",
  );
}

async function agentFlow(browser: Browser, home: string) {
  const page = await newPage(browser, { video: path.join(out, "agent-video") });
  await page.goto(`${BASE}/edit/${DECK}#slide=quote`);
  await page.waitForSelector(".canvas-stage .pd-slide");
  await shot(page, "agent-before");
  const before = deckFile(home);
  await page
    .locator(".agent-input")
    .fill(
      "On slide 3, change the statement to say: Spend your time on the **story** and let the agent move the boxes. Put a one line note under it about why that matters.",
    );
  await page.keyboard.press("Enter");
  await page.waitForSelector(".turn-foot.working", { timeout: 30_000 });
  await page.waitForTimeout(4000);
  await shot(page, "agent-working");
  await page.waitForSelector(".turn:not(.status-running)", { timeout: 300_000 });
  await page.waitForTimeout(1200);
  await shot(page, "agent-after");
  const after = deckFile(home);
  check(after !== before && /let the agent move the boxes/i.test(after), "agent: the prompt changed slide 3 in deck.yaml and on screen");
  const onScreen = await page.locator(".canvas-stage .pd-quote").textContent();
  check(/agent move the boxes/i.test(onScreen ?? ""), `agent: the canvas shows the new text (${onScreen})`);
  const undo = page.getByRole("button", { name: "Undo these changes" });
  if (await undo.count()) {
    await undo.click();
    await page.waitForTimeout(1200);
    check(deckFile(home).includes("Spend your time on the **story**, not on nudging text boxes."), "agent: Undo these changes restores the slide");
    await shot(page, "agent-undone");
  } else {
    check(false, "agent: turn offers Undo these changes");
  }
  await page.context().close();
}

async function resetDeck(home: string) {
  writeFileSync(path.join(home, DECK, "deck.yaml"), readFileSync(path.join(root, "samples/demo/deck.yaml")));
  await new Promise((resolve) => setTimeout(resolve, 800));
}

async function main() {
  mkdirSync(out, { recursive: true });
  execFileSync(process.execPath, [path.join(root, "scripts/build.ts")]);
  const home = mkdtempSync(path.join(os.tmpdir(), `${BRAND.slug}-verify-`));
  cpSync(path.join(root, "samples/demo"), path.join(home, DECK), { recursive: true });
  const server = await startServer(home);
  try {
    const built = await fetch(`${BASE}/api/decks/${DECK}/share/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ includeNotes: true }),
    });
    check(built.ok, "share copy builds");
    for (const engine of engines as BrowserType[]) {
      await resetDeck(home);
      const browser = await engine.launch();
      const name = engine.name();
      await editorFlow(browser, name, home);
      await presentFlow(browser, name);
      await viewerFlow(browser, name);
      await editorAppearance(browser, name);
      if (withAgent && name === "chromium") await agentFlow(browser, home);
      await browser.close();
    }
    await exportFlow("export");
  } finally {
    server.kill();
    rmSync(home, { recursive: true, force: true });
  }
  const failed = results.filter((line) => line.startsWith("FAIL"));
  process.stdout.write(`\n${results.length - failed.length} passed, ${failed.length} failed. Screenshots in ${path.relative(root, out)}/\n`);
  process.exitCode = failed.length ? 1 : 0;
}

await main();
