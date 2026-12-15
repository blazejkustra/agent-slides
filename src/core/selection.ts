import { isVideo, LAYOUT_FIELDS, type Deck, type Slide } from "./deck.ts";
import type { Op } from "./ops.ts";

export const ELEMENT_FIELDS = ["title", "subtitle", "text", "author", "number", "label", "caption", "code", "bullets", "media"] as const;
export type ElementField = (typeof ELEMENT_FIELDS)[number];

export type ElementRef = { slide: string; field: ElementField; index?: number };
export type Box = { x: number; y: number; w: number; h: number };

export type Mention =
  | { kind: "element"; slide: string; field: ElementField; index?: number; text: string }
  | { kind: "area"; slide: string; box: Box; elements: ElementRef[] }
  | { kind: "notes"; slide: string; start: number; end: number; text: string };

export const MAX_MENTIONS = 40;
const QUOTE_CHARS = 48;
const TEXT_CHARS = 2000;

const FIELD_NAMES: Record<ElementField, string> = {
  title: "title",
  subtitle: "subtitle",
  text: "text",
  author: "author",
  number: "number",
  label: "label",
  caption: "caption",
  code: "code",
  bullets: "bullet",
  media: "media",
};

export const sameRef = (a: ElementRef, b: ElementRef) => a.slide === b.slide && a.field === b.field && (a.index ?? -1) === (b.index ?? -1);

export function elementId(ref: ElementRef): string {
  return ref.field === "bullets" ? `${ref.slide}.bullets[${ref.index ?? 0}]` : `${ref.slide}.${ref.field}`;
}

export function elementText(slide: Slide | undefined, ref: Pick<ElementRef, "field" | "index">): string | undefined {
  if (!slide) return undefined;
  if (ref.field === "bullets") return slide.bullets?.[ref.index ?? 0];
  const value = slide[ref.field];
  return typeof value === "string" ? value : undefined;
}

export function elementName(slide: Slide | undefined, ref: Pick<ElementRef, "field" | "index">): string {
  if (ref.field === "bullets") return `bullet ${(ref.index ?? 0) + 1}`;
  if (ref.field === "media") return slide?.media && isVideo(slide.media) ? "video" : "image";
  if (ref.field === "number" && slide?.layout === "number") return "big number";
  if (ref.field === "code") return "code block";
  return FIELD_NAMES[ref.field];
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function quote(text: string, max = QUOTE_CHARS): string {
  const line = oneLine(text);
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

const slideNumber = (deck: Deck, id: string) => deck.slides.findIndex((slide) => slide.id === id) + 1;

export function mentionLabel(deck: Deck, mention: Mention): string {
  const number = slideNumber(deck, mention.slide);
  const where = number ? `Slide ${number}` : "A deleted slide";
  if (mention.kind === "area") return `${where}, area`;
  if (mention.kind === "notes") return `${where} notes "${quote(mention.text, 28)}"`;
  const slide = deck.slides.find((candidate) => candidate.id === mention.slide);
  return `${where} ${elementName(slide, mention)}`;
}

export function resolveElement(deck: Deck, mention: Extract<Mention, { kind: "element" }>): ElementRef | undefined {
  const slide = deck.slides.find((candidate) => candidate.id === mention.slide);
  if (!slide) return undefined;
  const ref: ElementRef = { slide: slide.id, field: mention.field, index: mention.index };
  if (mention.field !== "bullets") return elementText(slide, ref) !== undefined ? ref : undefined;
  if (elementText(slide, ref) === mention.text) return ref;
  const moved = slide.bullets?.indexOf(mention.text) ?? -1;
  if (moved >= 0) return { ...ref, index: moved };
  return elementText(slide, ref) !== undefined ? ref : undefined;
}

function elementLine(deck: Deck, ref: ElementRef): string {
  const slide = deck.slides.find((candidate) => candidate.id === ref.slide);
  const text = elementText(slide, ref) ?? "";
  const what = elementName(slide, ref);
  return `${elementId(ref)} (${what} on slide ${slideNumber(deck, ref.slide)}, layout ${slide?.layout}): ${JSON.stringify(text.slice(0, TEXT_CHARS))}`;
}

function areaLine(deck: Deck, mention: Extract<Mention, { kind: "area" }>): string[] {
  const { x, y, w, h } = mention.box;
  const box = `x ${Math.round(x)} to ${Math.round(x + w)}, y ${Math.round(y)} to ${Math.round(y + h)} of the 1920x1080 slide`;
  const inside = mention.elements.filter((ref) => slideNumber(deck, ref.slide) > 0);
  const head = `an area of slide ${slideNumber(deck, mention.slide)} (id "${mention.slide}"), ${box}`;
  if (!inside.length) return [`${head}, with nothing but background in it`];
  return [`${head}, containing:`, ...inside.map((ref) => `    ${elementLine(deck, ref)}`)];
}

function notesLine(deck: Deck, mention: Extract<Mention, { kind: "notes" }>): string {
  const slide = deck.slides.find((candidate) => candidate.id === mention.slide);
  const still = slide?.notes?.slice(mention.start, mention.end) === mention.text;
  const where = still ? `characters ${mention.start} to ${mention.end}` : "a passage the user selected (it has changed since)";
  return `${mention.slide}.notes, ${where} of the speaker notes of slide ${slideNumber(deck, mention.slide)}: ${JSON.stringify(mention.text.slice(0, TEXT_CHARS))}`;
}

export function selectionLines(deck: Deck, mentions: ReadonlyArray<Mention>): string[] {
  const lines: string[] = [];
  for (const mention of mentions) {
    if (mention.kind === "notes") lines.push(`- ${notesLine(deck, mention)}`);
    else if (mention.kind === "area") lines.push(`- ${areaLine(deck, mention).join("\n")}`);
    else {
      const ref = resolveElement(deck, mention);
      lines.push(ref ? `- ${elementLine(deck, ref)}` : `- ${elementId(mention)} (no longer in the deck; it said ${JSON.stringify(quote(mention.text, 120))})`);
    }
  }
  return lines;
}

const isBox = (value: unknown): value is Box =>
  Boolean(value) && ["x", "y", "w", "h"].every((key) => typeof (value as Record<string, unknown>)[key] === "number");

function asRef(value: unknown): ElementRef | undefined {
  const raw = value as Partial<ElementRef> | null;
  if (!raw || typeof raw.slide !== "string" || !(ELEMENT_FIELDS as ReadonlyArray<string>).includes(String(raw.field))) return undefined;
  const ref: ElementRef = { slide: raw.slide.slice(0, 100), field: raw.field as ElementField };
  if (typeof raw.index === "number" && Number.isInteger(raw.index) && raw.index >= 0) ref.index = raw.index;
  return ref;
}

export function readMentions(value: unknown): Mention[] {
  if (!Array.isArray(value)) return [];
  const mentions: Mention[] = [];
  for (const raw of value.slice(0, MAX_MENTIONS) as Record<string, unknown>[]) {
    if (!raw || typeof raw !== "object" || typeof raw.slide !== "string") continue;
    const text = String(raw.text ?? "").slice(0, TEXT_CHARS);
    if (raw.kind === "element") {
      const ref = asRef(raw);
      if (ref) mentions.push({ kind: "element", ...ref, text });
    } else if (raw.kind === "area" && isBox(raw.box)) {
      const elements = Array.isArray(raw.elements) ? raw.elements.map(asRef).filter((ref): ref is ElementRef => Boolean(ref)) : [];
      mentions.push({ kind: "area", slide: raw.slide, box: raw.box, elements });
    } else if (raw.kind === "notes" && typeof raw.start === "number" && typeof raw.end === "number") {
      mentions.push({ kind: "notes", slide: raw.slide, start: raw.start, end: raw.end, text });
    }
  }
  return mentions;
}

export function canDelete(slide: Slide, ref: ElementRef): boolean {
  if (ref.field === "bullets") return (slide.bullets?.length ?? 0) > 0;
  return elementText(slide, ref) !== undefined && LAYOUT_FIELDS[slide.layout].includes(ref.field);
}

export function deleteOps(slide: Slide, refs: ReadonlyArray<ElementRef>): Op[] {
  const own = refs.filter((ref) => ref.slide === slide.id && canDelete(slide, ref));
  const bullets = [...new Set(own.filter((ref) => ref.field === "bullets").map((ref) => ref.index ?? 0))].sort((a, b) => b - a);
  const fields = [...new Set(own.filter((ref) => ref.field !== "bullets").map((ref) => ref.field))];
  return [
    ...fields.map((field): Op => ({ op: "set", slide: slide.id, path: [field], value: null })),
    ...bullets.map((index): Op => ({ op: "deleteItem", slide: slide.id, path: ["bullets"], index })),
  ];
}
