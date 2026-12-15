import { mkdirSync } from "node:fs";
import path from "node:path";
import { slugify } from "./library.ts";
import type { DeckStore } from "./store.ts";
import { waitForRender, withPage } from "./browser.ts";

export type PdfKind = "slides" | "handout";

const PAGE = {
  slides: { viewport: { width: 1280, height: 720 }, pdf: { width: "1280px", height: "720px" } },
  handout: { viewport: { width: 794, height: 1123 }, pdf: { format: "A4" } },
} as const;

export function pdfName(store: DeckStore, kind: PdfKind) {
  return `${slugify(store.deck.title)}-${kind === "slides" ? "slides" : "slides-and-notes"}.pdf`;
}

export async function exportPdf(baseUrl: string, store: DeckStore, kind: PdfKind, out?: string): Promise<string> {
  const file = out ?? path.join(store.dir, "exports", pdfName(store, kind));
  mkdirSync(path.dirname(file), { recursive: true });
  const { viewport, pdf } = PAGE[kind];
  await withPage(viewport, async (page) => {
    await page.goto(`${baseUrl}/print/${encodeURIComponent(store.id)}?kind=${kind}`);
    await waitForRender(page);
    await page.pdf({ path: file, printBackground: true, margin: { top: "0", right: "0", bottom: "0", left: "0" }, ...pdf });
  });
  return file;
}

export async function slidePictures(baseUrl: string, store: DeckStore, numbers: number[]): Promise<Buffer[]> {
  return withPage({ width: 1280, height: 720 }, async (page) => {
    const pictures: Buffer[] = [];
    for (const number of numbers) {
      await page.goto(`${baseUrl}/print/${encodeURIComponent(store.id)}?kind=picture&slide=${number}`);
      await waitForRender(page);
      pictures.push(await page.screenshot({ type: "png" }));
    }
    return pictures;
  });
}
