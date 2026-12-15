import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, type HTMLElement } from "node-html-parser";
import { stringify } from "yaml";
import { newId, type Deck, type Slide } from "../core/deck.ts";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

function notesMarkdown(aside: HTMLElement | null): string {
  if (!aside) return "";
  for (const cue of aside.querySelectorAll(".cue")) cue.replaceWith(`[${clean(cue.text)}]`);
  const items = aside.querySelectorAll("li");
  if (items.length) return items.map((li) => `- ${clean(li.text)}`).join("\n") + "\n";
  return (
    aside
      .querySelectorAll("p")
      .map((p) => clean(p.text))
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}

function onScreenText(section: HTMLElement, selector: string): string[] {
  return section
    .querySelectorAll(selector)
    .filter((el) => !el.closest("aside"))
    .map((el) => clean(el.text))
    .filter((text) => text.length > 1);
}

function firstMedia(section: HTMLElement): string | undefined {
  const el = section.querySelector("video source[src], video[src], img[src]");
  return el?.getAttribute("src") ?? undefined;
}

type Imported = { slide: Slide; media?: string };

function importSection(section: HTMLElement, taken: Set<string>): Imported {
  const sourceId = section.getAttribute("data-id");
  const id = sourceId && /^[\w-]+$/.test(sourceId) && !taken.has(sourceId) ? sourceId : newId(taken);
  taken.add(id);
  const heading = onScreenText(section, "h1, h2, h3")[0];
  const title = heading ?? section.getAttribute("data-name") ?? "";
  const bullets = onScreenText(section, "li").slice(0, 8);
  const paragraphs = onScreenText(section, "p, blockquote").slice(0, 3);
  const media = firstMedia(section);
  const slide: Slide = { id, layout: "title", title };
  if (bullets.length) Object.assign(slide, { layout: media ? "split" : "bullets", bullets });
  else if (media) slide.layout = "media";
  else if (paragraphs.length) slide.subtitle = paragraphs.join(" ");
  const secs = Number(section.getAttribute("data-secs"));
  if (secs > 0) slide.time = secs;
  if (section.hasAttribute("data-appendix")) slide.hidden = true;
  const notes = notesMarkdown(section.querySelector("aside.notes"));
  if (notes.trim()) slide.notes = notes;
  return { slide, media };
}

function copyMedia(sourceDir: string, deckDir: string, media: string): string | undefined {
  if (/^https?:/i.test(media)) return media;
  const from = path.resolve(sourceDir, media);
  if (!existsSync(from) || !statSync(from).isFile()) return undefined;
  const name = path.basename(from);
  mkdirSync(path.join(deckDir, "assets"), { recursive: true });
  copyFileSync(from, path.join(deckDir, "assets", name));
  return `assets/${name}`;
}

export function importHtmlDeck(htmlFile: string, deckDir: string): Deck {
  const root = parse(readFileSync(htmlFile, "utf8"));
  const sections = root.querySelectorAll("section.slide, section[data-id], .slides > section");
  if (!sections.length) throw new Error("No slides found: expected <section> elements, one per slide");
  const taken = new Set<string>();
  const slides = sections.map((section) => {
    const { slide, media } = importSection(section, taken);
    const copied = media ? copyMedia(path.dirname(htmlFile), deckDir, media) : undefined;
    if (copied) slide.media = copied;
    else if (slide.layout === "media") slide.layout = "title";
    else if (slide.layout === "split") slide.layout = "bullets";
    return slide;
  });
  const title = clean(root.querySelector("title")?.text ?? "") || "Imported deck";
  const deck: Deck = { title, theme: "paper", slides };
  mkdirSync(deckDir, { recursive: true });
  writeFileSync(path.join(deckDir, "deck.yaml"), stringify(deck, { lineWidth: 0 }));
  return deck;
}
