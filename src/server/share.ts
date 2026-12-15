import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Deck } from "../core/deck.ts";
import { exportPdf } from "./export.ts";
import { readSettings, DOMAIN } from "./settings.ts";
import type { DeckStore } from "./store.ts";
import { BRAND } from "../brand.ts";

export const WEB_DIST = fileURLToPath(new URL("../../dist/web", import.meta.url));
export const SHARE_WORKER = fileURLToPath(new URL("./share-worker.js", import.meta.url));

export type ShareState = { hash: string; url?: string; publishedAt?: number; includeNotes: boolean; domain?: string };

const VIEWER_FILES = ["viewer.js", "viewer.css", "fonts"];
const ROBOTS_META = '<meta name="robots" content="noindex, nofollow">';

const stateFile = (store: DeckStore) => path.join(store.dataDir, "share.json");

export function shareState(store: DeckStore): ShareState {
  try {
    return JSON.parse(readFileSync(stateFile(store), "utf8")) as ShareState;
  } catch {
    return { hash: randomBytes(6).toString("hex"), includeNotes: false };
  }
}

function saveState(store: DeckStore, state: ShareState) {
  writeFileSync(stateFile(store), JSON.stringify(state, null, 2));
}

export const shareUrl = (hash: string, domain: string) => `https://${hash}.${domain}/`;

function localMedia(deck: Deck): string[] {
  const files = deck.slides.map((slide) => slide.media).filter((media): media is string => Boolean(media));
  return [...new Set(files.filter((media) => !/^[a-z]+:/i.test(media)))];
}

function insideDeck(store: DeckStore, rel: string) {
  const full = path.resolve(store.dir, rel);
  return full.startsWith(store.dir + path.sep) && existsSync(full) ? full : undefined;
}

export function publicDeck(deck: Deck, includeNotes: boolean): Deck {
  const slides = deck.slides.filter((slide) => !slide.hidden).map((slide) => (includeNotes ? slide : { ...slide, notes: undefined }));
  return { ...deck, slides };
}

function viewerHtml(title: string) {
  const escaped = title.replace(/[<>&"]/g, "");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  ${ROBOTS_META}
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escaped}</title>
  <link rel="stylesheet" href="viewer.css">
</head>
<body>
  <div id="app"></div>
  <script type="module" src="viewer.js"></script>
</body>
</html>
`;
}

export async function buildShare(baseUrl: string, store: DeckStore, includeNotes: boolean): Promise<string> {
  const site = path.join(store.dataDir, "share", "site");
  rmSync(site, { recursive: true, force: true });
  mkdirSync(site, { recursive: true });
  for (const name of VIEWER_FILES) cpSync(path.join(WEB_DIST, name), path.join(site, name), { recursive: true });
  for (const rel of localMedia(store.deck)) {
    const full = insideDeck(store, rel);
    if (full) cpSync(full, path.join(site, rel), { recursive: true });
  }
  const pdf = await exportPdf(baseUrl, store, "slides", path.join(site, "slides.pdf"))
    .then(() => "slides.pdf")
    .catch(() => undefined);
  const payload = { deck: publicDeck(store.deck, includeNotes), publishedAt: Date.now(), pdf };
  writeFileSync(path.join(site, "deck.json"), JSON.stringify(payload));
  writeFileSync(path.join(site, "index.html"), viewerHtml(store.deck.title));
  writeFileSync(path.join(site, "_headers"), "/*\n  X-Robots-Tag: noindex, nofollow\n  Cache-Control: no-cache\n");
  writeFileSync(path.join(site, "robots.txt"), "User-agent: *\nDisallow: /\n");
  return site;
}

function wranglerToml(hash: string, domain?: string, accountId?: string) {
  const account = accountId ? [`account_id = "${accountId}"`] : [];
  const routes = domain ? [`routes = [{ pattern = "${hash}.${domain}", custom_domain = true }]`] : [];
  return [
    `name = "${BRAND.workerPrefix}-${hash}"`,
    'main = "worker.js"',
    ...account,
    'compatibility_date = "2026-11-01"',
    "workers_dev = false",
    "preview_urls = false",
    ...routes,
    "",
    "[assets]",
    'directory = "./site"',
    'binding = "ASSETS"',
    "run_worker_first = true",
    "",
  ].join("\n");
}

export function writeWorker(store: DeckStore, hash: string, domain?: string, accountId?: string): string {
  const shareDir = path.join(store.dataDir, "share");
  writeFileSync(path.join(shareDir, "wrangler.toml"), wranglerToml(hash, domain, accountId));
  cpSync(SHARE_WORKER, path.join(shareDir, "worker.js"));
  return shareDir;
}

function runWrangler(cwd: string, log: (line: string) => void): Promise<void> {
  const child = spawn("npx", ["--yes", "wrangler@4", "deploy"], { cwd, env: { ...process.env, FORCE_COLOR: "0" } });
  const forward = (chunk: Buffer) => chunk.toString().split("\n").filter(Boolean).forEach(log);
  child.stdout.on("data", forward);
  child.stderr.on("data", forward);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`wrangler exited with code ${code}. Check the log above; run "npx wrangler login" if you are not signed in.`)),
    );
  });
}

export async function publish(baseUrl: string, store: DeckStore, includeNotes: boolean, log: (line: string) => void): Promise<ShareState> {
  const settings = readSettings();
  const domain = settings.shareDomain;
  if (!domain || !DOMAIN.test(domain)) throw new Error("Set the domain to publish on first (a domain on your Cloudflare account)");
  const state = { ...shareState(store), includeNotes };
  saveState(store, state);
  log("Building the shared copy");
  await buildShare(baseUrl, store, includeNotes);
  const shareDir = writeWorker(store, state.hash, domain, settings.cloudflareAccountId);
  log(`Publishing to ${shareUrl(state.hash, domain)}`);
  await runWrangler(shareDir, log);
  const published: ShareState = { ...state, url: shareUrl(state.hash, domain), publishedAt: Date.now(), domain };
  saveState(store, published);
  return published;
}
