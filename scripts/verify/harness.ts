import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { settingKey } from "../../src/brand.ts";
import { parseDeck } from "../../src/core/parse.ts";
import type { Deck } from "../../src/core/deck.ts";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const out = path.join(root, "test-output");
export const PORT = 4391;
export const BASE = `http://127.0.0.1:${PORT}`;
export const DECK = "tour";
export const SAMPLE = path.join(root, "samples", "demo");
export const MOD = "ControlOrMeta";

export async function endKey(page: Page) {
  const mac = await page.evaluate(() => navigator.platform.startsWith("Mac"));
  return mac ? "Meta+ArrowDown" : "Control+End";
}

const results: string[] = [];

export function check(ok: boolean, what: string) {
  const line = `${ok ? "PASS" : "FAIL"} ${what}`;
  results.push(line);
  process.stdout.write(`${line}\n`);
  return ok;
}

export function skip(what: string) {
  const line = `SKIP ${what}`;
  results.push(line);
  process.stdout.write(`${line}\n`);
}

function stalled(ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no result after ${ms / 60_000} minutes`)), ms);
  });
  return { promise, clear: () => clearTimeout(timer) };
}

export async function step(name: string, run: () => Promise<unknown>, limitMs?: number) {
  const limit = limitMs ? stalled(limitMs) : undefined;
  try {
    await (limit ? Promise.race([run(), limit.promise]) : run());
  } catch (error) {
    check(false, `${name} stopped early: ${(error as Error).message.split("\n")[0]}`);
  } finally {
    limit?.clear();
  }
}

export const summary = () => ({
  passed: results.filter((line) => line.startsWith("PASS")).length,
  failed: results.filter((line) => line.startsWith("FAIL")),
  skipped: results.filter((line) => line.startsWith("SKIP")),
});

export function folder(...parts: string[]) {
  const dir = path.join(out, ...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export const shot = (page: Page, dir: string, name: string) => page.screenshot({ path: path.join(folder(dir), `${name}.png`) });

export function startServer(home: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [path.join(root, "src/server/main.ts"), "--home", home, "--port", String(PORT), "--no-open"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  return new Promise((resolve, reject) => {
    child.stdout?.on("data", (chunk: Buffer) => chunk.toString().includes("running at") && resolve(child));
    child.on("exit", (code) => reject(new Error(`server exited with ${code}`)));
  });
}

export function stopServer(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", () => resolve());
    child.kill();
  });
}

export const deckPath = (home: string, id = DECK) => path.join(home, id, "deck.yaml");
export const deckFile = (home: string, id = DECK) => readFileSync(deckPath(home, id), "utf8");

export function deckOf(home: string, id = DECK): Deck {
  const parsed = parseDeck(deckFile(home, id));
  if (!parsed.ok) throw new Error(parsed.errors[0].message);
  return parsed.deck;
}

export const slideOf = (home: string, slide: string) => deckOf(home).slides.find((candidate) => candidate.id === slide);

export async function resetDeck(home: string) {
  writeFileSync(deckPath(home), readFileSync(path.join(SAMPLE, "deck.yaml")));
  await settle();
}

export const settle = (ms = 700) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(what: string, test: () => boolean | Promise<boolean>, timeoutMs = 8000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await test()) return true;
    await settle(150);
  }
  process.stdout.write(`  (gave up waiting: ${what})\n`);
  return false;
}

type PageOptions = { width?: number; height?: number; dark?: boolean; video?: string; firstRun?: boolean };

export async function newPage(browser: Browser, label: string, options: PageOptions = {}) {
  const viewport = { width: options.width ?? 1440, height: options.height ?? 900 };
  const context = await browser.newContext({
    viewport,
    colorScheme: options.dark ? "dark" : "light",
    recordVideo: options.video ? { dir: folder(options.video), size: viewport } : undefined,
  });
  if (!options.firstRun) await context.addInitScript((key) => localStorage.setItem(key, "1"), settingKey("welcomed"));
  const page = await context.newPage();
  page.on("pageerror", (error) => check(false, `${label}: no page error (${error.message})`));
  return page;
}

export async function openEditor(page: Page, slide: string, id = DECK) {
  await page.goto(`${BASE}/edit/${id}#slide=${slide}`);
  await page.waitForSelector(`.canvas-stage .pd-slide[data-slide="${slide}"]`);
  await page.evaluate(() => document.fonts.ready);
}

export const chips = (page: Page) => page.locator(".composer .context-chip").allTextContents();

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json()) as T;
}

export function pdfPages(file: string): number {
  const text = readFileSync(file).toString("latin1");
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
}
