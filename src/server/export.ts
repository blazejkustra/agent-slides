import { mkdirSync } from "node:fs";
import path from "node:path";
import { slugify } from "./library.ts";
import type { DeckStore } from "./store.ts";
import { withPage, type PdfSize, type Viewport } from "./browser.ts";

export type PdfKind = "slides" | "handout";

const PAGE: Record<PdfKind, { viewport: Viewport; size: PdfSize }> = {
  slides: { viewport: { width: 1280, height: 720 }, size: { width: 1280, height: 720 } },
  handout: { viewport: { width: 794, height: 1123 }, size: "A4" },
};

export function pdfName(store: DeckStore, kind: PdfKind) {
  return `${slugify(store.deck.title)}-${kind === "slides" ? "slides" : "slides-and-notes"}.pdf`;
}

export async function exportPdf(baseUrl: string, store: DeckStore, kind: PdfKind, out?: string): Promise<string> {
  const file = out ?? path.join(store.dir, "exports", pdfName(store, kind));
  mkdirSync(path.dirname(file), { recursive: true });
  const { viewport, size } = PAGE[kind];
  await withPage(viewport, async (page) => {
    await page.open(`${baseUrl}/print/${encodeURIComponent(store.id)}?kind=${kind}`);
    await page.pdf(file, size);
  });
  return file;
}

export async function slidePictures(baseUrl: string, store: DeckStore, numbers: number[]): Promise<Buffer[]> {
  return withPage({ width: 1280, height: 720 }, async (page) => {
    const pictures: Buffer[] = [];
    for (const number of numbers) {
      await page.open(`${baseUrl}/print/${encodeURIComponent(store.id)}?kind=picture&slide=${number}`);
      pictures.push(await page.png());
    }
    return pictures;
  });
}
