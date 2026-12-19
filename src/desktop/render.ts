import { writeFile } from "node:fs/promises";
import { BrowserWindow } from "electron";
import { RENDER_TIMEOUT, type PdfSize, type RenderHost, type RenderPage, type Viewport } from "../server/browser.ts";

const CSS_PX_PER_INCH = 96;
const POLL_MS = 50;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForSlides(win: BrowserWindow) {
  const deadline = Date.now() + RENDER_TIMEOUT;
  while (Date.now() < deadline) {
    if (await win.webContents.executeJavaScript("window.slidesReady === true")) return;
    await sleep(POLL_MS);
  }
  throw new Error(`The slides did not finish rendering within ${RENDER_TIMEOUT / 1000} seconds`);
}

const nextFrames = (win: BrowserWindow) =>
  win.webContents.executeJavaScript("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");

const pageSize = (size: PdfSize) => (size === "A4" ? "A4" : { width: size.width / CSS_PX_PER_INCH, height: size.height / CSS_PX_PER_INCH });

function electronPage(win: BrowserWindow, viewport: Viewport): RenderPage {
  return {
    async open(url) {
      await win.loadURL(url);
      await waitForSlides(win);
    },
    async pdf(file, size) {
      const data = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: pageSize(size),
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      await writeFile(file, data);
    },
    async png() {
      await nextFrames(win);
      const image = await win.webContents.capturePage();
      const { width } = image.getSize();
      return (width === viewport.width ? image : image.resize({ width: viewport.width, height: viewport.height, quality: "best" })).toPNG();
    },
  };
}

export const electronRenderHost: RenderHost = {
  async withPage(viewport, work) {
    const win = new BrowserWindow({
      show: false,
      width: viewport.width,
      height: viewport.height,
      useContentSize: true,
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true },
    });
    win.webContents.setAudioMuted(true);
    try {
      return await work(electronPage(win, viewport));
    } finally {
      win.destroy();
    }
  },
  async close() {},
};
