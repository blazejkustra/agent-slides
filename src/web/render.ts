import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import python from "highlight.js/lib/languages/python";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { isVideo, parseRange, stepCount, type Deck, type Slide } from "../core/deck.ts";
import { escapeHtml, inlineHtml } from "../core/markdown.ts";
import { h } from "./dom.ts";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("python", python);
hljs.registerLanguage("swift", swift);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerAliases(["ts", "tsx"], { languageName: "typescript" });
hljs.registerAliases(["js", "jsx"], { languageName: "javascript" });
hljs.registerAliases(["sh", "shell", "zsh"], { languageName: "bash" });
hljs.registerAliases(["html", "svg"], { languageName: "xml" });
hljs.registerAliases(["yml"], { languageName: "yaml" });
hljs.registerAliases(["py"], { languageName: "python" });
hljs.registerAliases(["kt"], { languageName: "kotlin" });

export const SLIDE_W = 1920;
export const SLIDE_H = 1080;

export type RenderOptions = {
  assetBase: string;
  editable?: boolean;
  playVideo?: boolean;
  thumbnail?: boolean;
};

const MIN_FIT = 0.55;

export function mediaUrl(src: string, base: string) {
  return /^([a-z]+:|\/)/i.test(src) ? src : base + src.split("/").map(encodeURIComponent).join("/");
}

function textField(tag: "h1" | "h2" | "p" | "div", cls: string, field: string, value: string | undefined, options: RenderOptions) {
  if (!value && !options.editable) return null;
  return h(tag, {
    class: `${cls}${value ? "" : " is-empty"}`,
    "data-field": field,
    "data-placeholder": options.editable ? placeholderFor(field) : undefined,
    html: inlineHtml(value ?? ""),
  });
}

function placeholderFor(field: string) {
  const names: Record<string, string> = {
    title: "Title",
    subtitle: "Subtitle",
    text: "Text",
    author: "Who said it",
    number: "42",
    label: "What it means",
    caption: "Caption",
  };
  return names[field] ?? field;
}

function mediaStyle(slide: Slide): string | undefined {
  const rules = [slide.focus ? `--media-focus: ${slide.focus}` : "", slide.size ? `--media-size: ${slide.size}%` : ""].filter(Boolean);
  return rules.length ? rules.join("; ") : undefined;
}

function mediaElement(slide: Slide, options: RenderOptions, step?: number) {
  const src = slide.media ?? "";
  if (!src) {
    return options.editable ? h("div", { class: "pd-media pd-media-empty", "data-media": "1" }, "Drop an image or video here") : null;
  }
  const url = mediaUrl(src, options.assetBase);
  const attrs = {
    class: `pd-media fit-${slide.fit ?? (slide.layout === "title" ? "cover" : "contain")}`,
    "data-media": "1",
    "data-step": step,
    style: mediaStyle(slide),
  };
  if (!isVideo(src)) return h("div", attrs, h("img", { src: url, alt: slide.caption ?? "", draggable: "false" }));
  const video = h("video", { src: options.playVideo ? url : `${url}#t=0.5`, playsinline: true, loop: true, preload: "auto" });
  video.muted = !slide.sound || !options.playVideo;
  if (video.muted) video.setAttribute("muted", "");
  if (options.playVideo) video.dataset.autoplay = "1";
  return h("div", attrs, video);
}

function bulletList(slide: Slide, options: RenderOptions) {
  const bullets = slide.bullets ?? [];
  const items = bullets.map((text, index) =>
    h("li", { "data-field": "bullets", "data-index": index, "data-step": slide.build ? index + 1 : undefined, html: inlineHtml(text) }),
  );
  if (!items.length && options.editable) items.push(h("li", { class: "is-empty", "data-field": "bullets", "data-index": 0, "data-placeholder": "A point" }));
  return h("ul", { class: "pd-bullets" }, ...items);
}

function balancedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = "";
  for (const token of html.split(/(<[^>]+>|\n)/)) {
    if (token === "\n") {
      lines.push(current + "</span>".repeat(open.length));
      current = open.join("");
    } else if (token.startsWith("</")) {
      open.pop();
      current += token;
    } else if (token.startsWith("<")) {
      open.push(token);
      current += token;
    } else {
      current += token;
    }
  }
  lines.push(current + "</span>".repeat(open.length));
  return lines;
}

function highlighted(code: string, language?: string): string {
  const lang = language && hljs.getLanguage(language) ? language : undefined;
  return lang ? hljs.highlight(code, { language: lang }).value : escapeHtml(code);
}

function codeBlock(slide: Slide) {
  const code = (slide.code ?? "").replace(/\n$/, "");
  const lines = balancedLines(highlighted(code, slide.language));
  const ranges = (slide.highlight ?? []).map(parseRange);
  const pre = h("pre", { class: "pd-code", "data-field": "code", "data-language": slide.language ?? "" });
  const codeEl = h("code");
  lines.forEach((line, i) => {
    const number = i + 1;
    const steps = ranges.flatMap((range, s) => (range && number >= range[0] && number <= range[1] ? [s + 1] : []));
    codeEl.append(h("span", { class: "pd-line", "data-hl": steps.join(" ") || undefined, html: line || " " }), "\n");
  });
  pre.append(codeEl);
  return pre;
}

function body(slide: Slide, options: RenderOptions): (HTMLElement | null)[] {
  const field = (tag: "h1" | "h2" | "p" | "div", cls: string, name: keyof Slide) => textField(tag, cls, name, slide[name] as string | undefined, options);
  const buildStep = slide.build ? 1 : undefined;
  switch (slide.layout) {
    case "title":
      return [
        slide.media ? h("div", { class: "pd-backdrop" }, mediaElement(slide, options)) : null,
        h("div", { class: "pd-title-block" }, field("h1", "pd-title", "title"), field("p", "pd-subtitle", "subtitle")),
      ];
    case "section":
      return [h("div", { class: "pd-section-block" }, field("h1", "pd-title", "title"), field("p", "pd-subtitle", "subtitle"))];
    case "bullets":
      return [field("h2", "pd-heading", "title"), bulletList(slide, options)];
    case "statement": {
      const block = h("figure", { class: "pd-statement", "data-step": buildStep }, field("p", "pd-quote", "text"), field("p", "pd-author", "author"));
      return [block];
    }
    case "number": {
      const big = field("div", "pd-number", "number");
      if (big && buildStep) big.dataset.step = "1";
      return [h("div", { class: "pd-number-block" }, big, field("p", "pd-label", "label"), field("p", "pd-detail", "text"))];
    }
    case "media":
      return [field("h2", "pd-heading", "title"), mediaElement(slide, options, buildStep), field("p", "pd-caption", "caption")];
    case "split": {
      const mediaStep = slide.build ? (slide.bullets?.length ?? 0) + 1 : undefined;
      const right = h("div", { class: "pd-split-media" }, mediaElement(slide, options, mediaStep), field("p", "pd-caption", "caption"));
      return [field("h2", "pd-heading", "title"), h("div", { class: "pd-split" }, bulletList(slide, options), right)];
    }
    case "code":
      return [field("h2", "pd-heading", "title"), codeBlock(slide), field("p", "pd-caption", "caption")];
  }
}

export function renderSlide(slide: Slide, deck: Deck, options: RenderOptions): HTMLElement {
  const classes = ["pd-slide", `theme-${deck.theme}`, `layout-${slide.layout}`];
  if (slide.layout === "media" && !slide.title) classes.push("no-heading");
  if (slide.layout === "title" && slide.media) classes.push("has-backdrop");
  if (options.editable) classes.push("is-editable");
  const el = h("div", { class: classes.join(" "), "data-slide": slide.id, "data-steps": stepCount(slide) });
  for (const part of body(slide, options)) if (part) el.append(part);
  return el;
}

export function renderFinal(slide: Slide, deck: Deck, options: RenderOptions): HTMLElement {
  const el = renderSlide(slide, deck, options);
  el.classList.add("no-motion");
  applyStep(el, slide.layout === "code" ? 0 : stepCount(slide));
  return el;
}

export function applyStep(el: HTMLElement, step: number) {
  for (const part of el.querySelectorAll<HTMLElement>("[data-step]")) part.classList.toggle("shown", step >= Number(part.dataset.step));
  const code = el.querySelector(".pd-code");
  if (code) {
    const active = el.classList.contains("layout-code") && step > 0 && step <= Number(el.dataset.steps);
    code.classList.toggle("is-highlighting", active);
    for (const line of code.querySelectorAll<HTMLElement>(".pd-line"))
      line.classList.toggle("hl", active && (line.dataset.hl ?? "").split(" ").includes(String(step)));
  }
}

const FIT_BOXES = ".pd-split, .pd-split > *";

function overflowsBox(el: Element) {
  return el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2;
}

function overflows(el: HTMLElement) {
  return overflowsBox(el) || [...el.querySelectorAll(FIT_BOXES)].some(overflowsBox);
}

function fontOf(el: Element) {
  const style = getComputedStyle(el);
  return `${style.fontStyle} ${style.fontWeight} 16px ${style.fontFamily}`;
}

function refitWhenFontsLoad(el: HTMLElement) {
  const code = el.querySelector("pre, code");
  const fonts = [el, ...(code ? [code] : [])].map(fontOf).filter((font) => !document.fonts.check(font));
  if (!fonts.length) return;
  Promise.all(fonts.map((font) => document.fonts.load(font)))
    .then(() => {
      if (fonts.every((font) => document.fonts.check(font))) fitText(el);
    })
    .catch(() => {});
}

export function fitText(el: HTMLElement, retry = true) {
  if (!el.isConnected) {
    if (retry) requestAnimationFrame(() => fitText(el, false));
    return;
  }
  refitWhenFontsLoad(el);
  let fit = 1;
  el.style.setProperty("--fit", "1");
  while (overflows(el) && fit > MIN_FIT) {
    fit = Math.round((fit - 0.05) * 100) / 100;
    el.style.setProperty("--fit", String(fit));
  }
}

export function fitToBox(host: HTMLElement, slideEl: HTMLElement) {
  const scale = Math.min(host.clientWidth / SLIDE_W, host.clientHeight / SLIDE_H);
  slideEl.style.transform = `scale(${scale})`;
  slideEl.style.left = `${(host.clientWidth - SLIDE_W * scale) / 2}px`;
  slideEl.style.top = `${(host.clientHeight - SLIDE_H * scale) / 2}px`;
}

export function mountScaled(host: HTMLElement, slideEl: HTMLElement) {
  host.replaceChildren(slideEl);
  fitToBox(host, slideEl);
  fitText(slideEl);
}

export function watchFit(host: HTMLElement) {
  const observer = new ResizeObserver(() => {
    const slide = host.querySelector<HTMLElement>(".pd-slide");
    if (slide) fitToBox(host, slide);
  });
  observer.observe(host);
  return observer;
}

export function playVideos(root: ParentNode, play: boolean) {
  for (const video of root.querySelectorAll<HTMLVideoElement>("video[data-autoplay]")) {
    if (play) {
      video.currentTime = 0;
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }
}

export async function mediaReady(root: ParentNode, timeoutMs = 8000) {
  const waits = [...root.querySelectorAll<HTMLImageElement | HTMLVideoElement>("img, video")].map(
    (el) =>
      new Promise<void>((resolve) => {
        const done = () => resolve();
        if (el instanceof HTMLImageElement) {
          if (el.complete) return done();
          el.addEventListener("load", done, { once: true });
        } else {
          if (el.readyState >= 2) return done();
          el.addEventListener("loadeddata", done, { once: true });
        }
        el.addEventListener("error", done, { once: true });
      }),
  );
  await Promise.race([Promise.all(waits), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}
