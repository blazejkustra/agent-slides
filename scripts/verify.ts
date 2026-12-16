import { execFileSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit, type Browser } from "playwright";
import { BRAND } from "../src/brand.ts";
import { agentFlows } from "./verify/agent.ts";
import { edgeCases } from "./verify/edge.ts";
import { editorFlows } from "./verify/editor.ts";
import { exportPdfs } from "./verify/export.ts";
import { BASE, DECK, SAMPLE, out, resetDeck, root, skip, startServer, step, stopServer, summary } from "./verify/harness.ts";
import { iosFlows } from "./verify/ios.ts";
import { appearance, presentFlows, viewerFlows } from "./verify/present.ts";
import { WORKER_BASE, buildShare, rangeRequests, startWorker, stopWorker, type WorkerDev } from "./verify/share.ts";
import { smokeFlows } from "./verify/smoke.ts";

const ENGINE_STEP_MS = 5 * 60_000;

const flag = (name: string) => process.argv.includes(`--${name}`);
const option = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const firefoxServer = option("firefox-server");

const ENGINES: Record<string, () => Promise<Browser>> = {
  chromium: () => chromium.launch(),
  firefox: () => (firefoxServer ? firefox.connect(firefoxServer, { exposeNetwork: "<loopback>" }) : firefox.launch()),
  webkit: () => webkit.launch(),
  chrome: () => chromium.launch({ channel: "chrome" }),
};
const engines = option("engines")?.split(",") ?? Object.keys(ENGINES);

let server: ChildProcess;

async function restartServer(home: string) {
  await stopServer(server);
  server = await startServer(home);
}

function launchError(error: Error) {
  const lines = error.message.split("\n");
  return lines.findLast((line) => line.includes("[err]") && !line.includes("headless mode"))?.replace(/^.*\[err\]\s*/, "") ?? lines[0];
}

async function launch(engine: string) {
  try {
    return await ENGINES[engine]();
  } catch (error) {
    skip(`${engine}: the browser did not start here (${launchError(error as Error)})`);
    return undefined;
  }
}

async function engineFlows(engine: string, home: string, worker?: WorkerDev) {
  const browser = await launch(engine);
  if (!browser) return;
  const engineStep = (name: string, run: () => Promise<unknown>) => step(`${engine}: ${name}`, run, ENGINE_STEP_MS);
  try {
    await engineStep("editor", () => editorFlows(browser, engine, home));
    await resetDeck(home);
    await engineStep("present", () => presentFlows(browser, engine));
    await engineStep("shared page", () => viewerFlows(browser, engine, `${BASE}/shared/${DECK}/`, "shared-local"));
    if (worker) await engineStep("shared worker", () => viewerFlows(browser, engine, `${WORKER_BASE}/`, "shared-worker"));
    await engineStep("appearance", () => appearance(browser, engine));
  } finally {
    await browser.close();
  }
}

async function withChromium(home: string, run: (browser: Browser) => Promise<void>) {
  const browser = await chromium.launch();
  try {
    await resetDeck(home);
    await run(browser);
  } finally {
    await browser.close();
  }
}

async function full(home: string) {
  const shareDir = await buildShare(home);
  const worker = await startWorker(shareDir).catch((error: Error) => {
    skip(`share worker: wrangler dev did not start (${error.message.split("\n")[0]})`);
    return undefined;
  });
  try {
    if (worker) await rangeRequests(shareDir);
    for (const engine of engines) await engineFlows(engine, home, worker);
    await resetDeck(home);
    await step("export", () => exportPdfs(10));
    if (flag("ios") && worker) await step("ios", () => iosFlows(`${WORKER_BASE}/#/7`, "ios", worker));
    if (!flag("no-edge")) await step("edge cases", () => withChromium(home, (browser) => edgeCases(browser, home, () => restartServer(home))));
    if (flag("agent")) await step("agent", () => withChromium(home, (browser) => agentFlows(browser, home)));
  } finally {
    if (worker) stopWorker(worker);
  }
}

async function main() {
  execFileSync(process.execPath, [path.join(root, "scripts/build.ts")]);
  const home = mkdtempSync(path.join(os.tmpdir(), `${BRAND.slug}-verify-`));
  cpSync(SAMPLE, path.join(home, DECK), { recursive: true });
  server = await startServer(home);
  try {
    if (flag("smoke")) await withChromium(home, (browser) => smokeFlows(browser, home));
    else await full(home);
  } finally {
    await stopServer(server);
    rmSync(home, { recursive: true, force: true });
  }
  const { passed, failed, skipped } = summary();
  process.stdout.write(`\n${passed} passed, ${failed.length} failed, ${skipped.length} skipped. Screenshots in ${path.relative(root, out)}/\n`);
  for (const line of failed) process.stdout.write(`${line}\n`);
  process.exitCode = failed.length ? 1 : 0;
}

await main();
