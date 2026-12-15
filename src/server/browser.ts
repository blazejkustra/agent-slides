import { NAME, envName } from "../brand.ts";
import { chromium, type Browser, type Page } from "playwright-core";

const NO_BROWSER = `${NAME} needs Google Chrome (or Chromium) to export PDFs and let the agent look at slides. Install Chrome, or run: npx playwright install chromium`;

let launching: Promise<Browser> | undefined;

async function launch(): Promise<Browser> {
  const executablePath = process.env[envName("CHROME")];
  const attempts = executablePath ? [{ executablePath }] : [{ channel: "chrome" }, {}];
  for (const options of attempts) {
    try {
      return await chromium.launch({ ...options, headless: true });
    } catch {}
  }
  throw new Error(NO_BROWSER);
}

export function browser(): Promise<Browser> {
  launching ??= launch().catch((error: unknown) => {
    launching = undefined;
    throw error;
  });
  return launching;
}

export async function withPage<T>(viewport: { width: number; height: number }, work: (page: Page) => Promise<T>): Promise<T> {
  const context = await (await browser()).newContext({ viewport, deviceScaleFactor: 1 });
  try {
    return await work(await context.newPage());
  } finally {
    await context.close();
  }
}

export async function closeBrowser() {
  const pending = launching;
  launching = undefined;
  if (pending) await (await pending).close().catch(() => {});
}

export async function waitForRender(page: Page) {
  await page.waitForFunction(() => (window as unknown as { slidesReady?: boolean }).slidesReady === true, null, { timeout: 30_000 });
}
