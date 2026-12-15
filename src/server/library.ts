import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { newId, templateSlide, type Deck } from "../core/deck.ts";
import { parseDeck } from "../core/parse.ts";
import { DECK_FILE, DeckStore } from "./store.ts";
import { NAME } from "../brand.ts";

export const SAMPLE_DIR = fileURLToPath(new URL("../../samples/demo", import.meta.url));

export type DeckSummary = { id: string; title: string; slides: number; modified: number; error?: string };

export function slugify(title: string) {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48);
  return slug || "deck";
}

const VALID_ID = /^[\w.-]+$/;

export class Library {
  readonly home: string;
  private readonly stores = new Map<string, DeckStore>();

  constructor(home: string) {
    this.home = home;
    mkdirSync(home, { recursive: true });
  }

  private dirOf(id: string) {
    if (!VALID_ID.test(id) || id.startsWith(".")) throw new Error(`Not a deck name: ${id}`);
    return path.join(this.home, id);
  }

  exists(id: string) {
    return VALID_ID.test(id) && existsSync(path.join(this.home, id, DECK_FILE));
  }

  list(): DeckSummary[] {
    return readdirSync(this.home, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && this.exists(entry.name))
      .map((entry) => this.summary(entry.name))
      .sort((a, b) => b.modified - a.modified);
  }

  private summary(id: string): DeckSummary {
    const file = path.join(this.dirOf(id), DECK_FILE);
    const result = parseDeck(readFileSync(file, "utf8"));
    const modified = statSync(file).mtimeMs;
    if (!result.ok) return { id, title: id, slides: 0, modified, error: result.errors[0].message };
    return { id, title: result.deck.title, slides: result.deck.slides.length, modified };
  }

  open(id: string): DeckStore {
    const cached = this.stores.get(id);
    if (cached) return cached;
    if (!this.exists(id)) throw new Error(`No deck called ${id}`);
    const store = new DeckStore(id, this.dirOf(id));
    this.stores.set(id, store);
    return store;
  }

  freeId(title: string) {
    const base = slugify(title);
    let id = base;
    for (let n = 2; existsSync(path.join(this.home, id)); n += 1) id = `${base}-${n}`;
    return id;
  }

  createBlank(title: string): string {
    const id = this.freeId(title);
    const dir = this.dirOf(id);
    mkdirSync(path.join(dir, "assets"), { recursive: true });
    const first = templateSlide("title", newId());
    first.title = title;
    const deck: Deck = { title, theme: "paper", slides: [first] };
    writeFileSync(path.join(dir, DECK_FILE), stringify(deck, { lineWidth: 0 }));
    return id;
  }

  createFromSample(title = `${NAME} tour`): string {
    const id = this.freeId(title);
    cpSync(SAMPLE_DIR, this.dirOf(id), { recursive: true });
    return id;
  }

  closeAll() {
    for (const store of this.stores.values()) store.close();
    this.stores.clear();
  }
}
