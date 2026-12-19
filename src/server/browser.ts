import type { Browser, Page } from "playwright-core";
import { NAME, envName } from "../brand.ts";

export type Viewport = { width: number; height: number };
export type PdfSize = Viewport | "A4";

export type RenderPage = {
  open(url: string): Promise<void>;
  pdf(file: string, size: PdfSize): Promise<void>;
  png(): Promise<Buffer>;
};

export type RenderHost = {
  withPage<T>(viewport: Viewport, work: (page: RenderPage) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export const RENDER_TIMEOUT = 30_000;

const NO_BROWSER = `${NAME} needs Google Chrome (or Chromium) to export PDFs and let the agent look at slides. Install Chrome, or run: npx playwright install chromium`;

let launching: Promise<Browser> | undefined;

async function launch(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  const executablePath = process.env[envName("CHROME")];
  const attempts = executablePath ? [{ executablePath }] : [{ channel: "chrome" }, {}];
  for (const options of attempts) {
    try {
      return await chromium.launch({ ...options, headless: true });
    } catch {}
  }
  throw new Error(NO_BROWSER);
}

function browser(): Promise<Browser> {
  launching ??= launch().catch((error: unknown) => {
    launching = undefined;
    throw error;
  });
  return launching;
}

function playwrightPage(page: Page): RenderPage {
  return {
    async open(url) {
      await page.goto(url);
      await page.waitForFunction(() => (window as unknown as { slidesReady?: boolean }).slidesReady === true, null, { timeout: RENDER_TIMEOUT });
    },
    async pdf(file, size) {
      const format = size === "A4" ? { format: "A4" } : { width: `${size.width}px`, height: `${size.height}px` };
      await page.pdf({ path: file, printBackground: true, margin: { top: "0", right: "0", bottom: "0", left: "0" }, ...format });
    },
    png: () => page.screenshot({ type: "png" }),
  };
}

const playwrightHost: RenderHost = {
  async withPage(viewport, work) {
    const context = await (await browser()).newContext({ viewport, deviceScaleFactor: 1 });
    try {
      return await work(playwrightPage(await context.newPage()));
    } finally {
      await context.close();
    }
  },
  async close() {
    const pending = launching;
    launching = undefined;
    if (pending) await (await pending).close().catch(() => {});
  },
};

let host = playwrightHost;

export function useRenderHost(next: RenderHost) {
  host = next;
}

export function withPage<T>(viewport: Viewport, work: (page: RenderPage) => Promise<T>): Promise<T> {
  return host.withPage(viewport, work);
}

export function closeBrowser() {
  return host.close();
}
