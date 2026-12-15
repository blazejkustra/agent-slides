import { parseDocument, type Document } from "yaml";
import { FOCUS_PATTERN, LAYOUTS, MIN_MEDIA_SIZE, THEMES, type Deck, type Layout, type Slide, type Theme } from "./deck.ts";

export type DeckProblem = { message: string; line?: number };

export type ParseResult = { ok: true; deck: Deck; doc: Document; warnings: DeckProblem[]; missingIds: number[] } | { ok: false; errors: DeckProblem[] };

const STRING_FIELDS = ["title", "subtitle", "text", "author", "number", "label", "media", "caption", "code", "language", "notes"] as const;

const asString = (value: unknown) => (value === null || value === undefined ? undefined : String(value));

function lineOf(doc: Document, path: (string | number)[]): number | undefined {
  const node = doc.getIn(path, true) as { range?: [number, number] } | undefined;
  if (!node?.range) return undefined;
  const text = String(doc);
  return text.slice(0, node.range[0]).split("\n").length;
}

function readStrings(raw: Record<string, unknown>, slide: Slide) {
  for (const field of STRING_FIELDS) {
    const value = asString(raw[field]);
    if (value !== undefined) slide[field] = value;
  }
}

function readList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) return [String(value)];
  return value.map((item) => String(item ?? ""));
}

function readSlide(raw: unknown, index: number, problems: DeckProblem[], doc: Document): Slide {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const line = lineOf(doc, ["slides", index]);
  const layout = String(source.layout ?? "bullets");
  const knownLayout = (LAYOUTS as ReadonlyArray<string>).includes(layout);
  if (!knownLayout) problems.push({ message: `Slide ${index + 1}: unknown layout "${layout}", shown as bullets`, line });
  const slide: Slide = { id: asString(source.id) ?? "", layout: (knownLayout ? layout : "bullets") as Layout };
  readStrings(source, slide);
  const bullets = readList(source.bullets);
  if (bullets) slide.bullets = bullets;
  const highlight = readList(source.highlight);
  if (highlight) slide.highlight = highlight;
  if (source.fit === "contain" || source.fit === "cover") slide.fit = source.fit;
  if (source.sound === true) slide.sound = true;
  if (typeof source.focus === "string" && FOCUS_PATTERN.test(source.focus)) slide.focus = source.focus;
  if (typeof source.size === "number" && source.size >= MIN_MEDIA_SIZE && source.size < 100) slide.size = Math.round(source.size);
  if (source.build === true) slide.build = true;
  if (source.hidden === true) slide.hidden = true;
  if (typeof source.time === "number" && source.time >= 0) slide.time = source.time;
  return slide;
}

function checkIds(slides: Slide[], problems: DeckProblem[]): number[] {
  const seen = new Set<string>();
  const missing: number[] = [];
  slides.forEach((slide, index) => {
    if (!slide.id) {
      missing.push(index);
      slide.id = `slide-${index + 1}`;
      return;
    }
    if (seen.has(slide.id)) problems.push({ message: `Slide ${index + 1}: id "${slide.id}" is used twice` });
    seen.add(slide.id);
  });
  return missing;
}

export function parseDeck(text: string): ParseResult {
  const doc = parseDocument(text, { prettyErrors: true });
  if (doc.errors.length) {
    return { ok: false, errors: doc.errors.map((error) => ({ message: error.message.split("\n")[0], line: error.linePos?.[0]?.line })) };
  }
  const root = doc.toJS() as Record<string, unknown> | null;
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    return { ok: false, errors: [{ message: "deck.yaml must be a mapping with title, theme and slides" }] };
  }
  if (root.slides !== undefined && !Array.isArray(root.slides)) {
    return { ok: false, errors: [{ message: "slides must be a list", line: lineOf(doc, ["slides"]) }] };
  }
  const warnings: DeckProblem[] = [];
  const theme = String(root.theme ?? "paper");
  const knownTheme = (THEMES as ReadonlyArray<string>).includes(theme);
  if (!knownTheme) warnings.push({ message: `Unknown theme "${theme}", using paper` });
  const slides = ((root.slides as unknown[]) ?? []).map((raw, index) => readSlide(raw, index, warnings, doc));
  const missingIds = checkIds(slides, warnings);
  const deck: Deck = { title: asString(root.title) ?? "Untitled deck", theme: (knownTheme ? theme : "paper") as Theme, slides };
  const author = asString(root.author);
  if (author) deck.author = author;
  return { ok: true, deck, doc, warnings, missingIds };
}
