export const LAYOUTS = ["title", "section", "bullets", "statement", "number", "media", "split", "code"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const THEMES = ["paper", "night", "signal"] as const;
export type Theme = (typeof THEMES)[number];

export type Slide = {
  id: string;
  layout: Layout;
  title?: string;
  subtitle?: string;
  text?: string;
  author?: string;
  bullets?: string[];
  number?: string;
  label?: string;
  media?: string;
  caption?: string;
  fit?: "cover" | "contain";
  focus?: string;
  size?: number;
  sound?: boolean;
  code?: string;
  language?: string;
  highlight?: string[];
  build?: boolean;
  time?: number;
  hidden?: boolean;
  notes?: string;
};

export type Deck = {
  title: string;
  author?: string;
  theme: Theme;
  slides: Slide[];
};

export const TEXT_FIELDS = ["title", "subtitle", "text", "author", "number", "label", "caption", "code"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

export const LAYOUT_FIELDS: Record<Layout, ReadonlyArray<string>> = {
  title: ["title", "subtitle", "media"],
  section: ["title", "subtitle"],
  bullets: ["title", "bullets"],
  statement: ["text", "author"],
  number: ["number", "label", "text"],
  media: ["title", "media", "caption"],
  split: ["title", "bullets", "media", "caption"],
  code: ["title", "code", "caption"],
};

export const LAYOUT_NAMES: Record<Layout, string> = {
  title: "Title",
  section: "Section",
  bullets: "Bullets",
  statement: "Statement",
  number: "Big number",
  media: "Image or video",
  split: "Bullets and media",
  code: "Code",
};

export const FOCUS_PATTERN = /^(\d{1,3})% (\d{1,3})%$/;
export const MIN_MEDIA_SIZE = 10;

export function focusPoint(focus: string | undefined): [number, number] {
  const match = FOCUS_PATTERN.exec(focus ?? "");
  return match ? [Math.min(100, Number(match[1])), Math.min(100, Number(match[2]))] : [50, 50];
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(\?.*)?$/i;
export const isVideo = (src: string) => VIDEO_EXT.test(src);

export function parseRange(range: string): [number, number] | null {
  const match = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(range);
  if (!match) return null;
  const from = Number(match[1]);
  const to = match[2] ? Number(match[2]) : from;
  return from <= to ? [from, to] : [to, from];
}

export function stepCount(slide: Slide): number {
  if (slide.layout === "code") return slide.highlight?.length ?? 0;
  if (!slide.build) return 0;
  const bullets = slide.bullets?.length ?? 0;
  if (slide.layout === "bullets") return bullets;
  if (slide.layout === "split") return bullets + (slide.media ? 1 : 0);
  if (slide.layout === "number" || slide.layout === "media" || slide.layout === "statement") return 1;
  return 0;
}

export const visibleSlides = (deck: Deck) => deck.slides.filter((slide) => !slide.hidden);

const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function newId(taken: ReadonlySet<string> = new Set()): string {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    let id = "";
    for (let i = 0; i < 4; i += 1) id += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
    if (!taken.has(id)) return id;
  }
  throw new Error("Could not find a free slide id");
}

export function templateSlide(layout: Layout, id: string): Slide {
  const templates: Record<Layout, Omit<Slide, "id" | "layout">> = {
    title: { title: "Talk title", subtitle: "Your name, event, date" },
    section: { title: "Part two", subtitle: "What this part is about" },
    bullets: { title: "Slide title", bullets: ["First point", "Second point", "Third point"] },
    statement: { text: "One sentence the room should remember.", author: "" },
    number: { number: "42%", label: "What the number means" },
    media: { title: "", media: "", caption: "" },
    split: { title: "Slide title", bullets: ["First point", "Second point"], media: "" },
    code: { title: "Code", code: "const answer = 42;\nconsole.log(answer);", language: "ts" },
  };
  return { id, layout, ...templates[layout], notes: "" };
}

export function spokenWords(notes: string): number {
  const spoken = notes.replace(/\[[^\]]*\]/g, " ").replace(/[#*`>_-]/g, " ");
  return spoken.split(/\s+/).filter(Boolean).length;
}

export const WORDS_PER_MINUTE = 140;
export const spokenSeconds = (notes: string) => Math.round((spokenWords(notes) / WORDS_PER_MINUTE) * 60);
