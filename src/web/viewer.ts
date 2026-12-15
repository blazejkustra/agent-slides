import "./styles/viewer.css";
import type { Deck, Slide } from "../core/deck.ts";
import { notesHtml } from "../core/markdown.ts";
import { h } from "./dom.ts";
import { fitText, fitToBox, renderFinal, watchFit } from "./render.ts";
import { icon } from "./ui.ts";

type Payload = { deck: Deck; publishedAt: number; pdf?: string };

const NARROW = matchMedia("(max-width: 760px)");
const SWIPE_MIN_PX = 50;

const playWhenVisible = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const video = entry.target as HTMLVideoElement;
      if (entry.isIntersecting) video.play().catch(() => {});
      else video.pause();
    }
  },
  { threshold: 0.5 },
);

function slideView(slide: Slide, deck: Deck, play: "now" | "when-visible") {
  const host = h("div", { class: "slide-host viewer-slide" });
  const el = renderFinal(slide, deck, { assetBase: "", playVideo: true });
  host.append(el);
  watchFit(host);
  requestAnimationFrame(() => {
    fitToBox(host, el);
    fitText(el);
  });
  for (const video of el.querySelectorAll("video")) {
    if (play === "now") video.play().catch(() => {});
    else playWhenVisible.observe(video);
  }
  return host;
}

const notesBlock = (slide: Slide) => (slide.notes?.trim() ? h("div", { class: "viewer-notes", html: notesHtml(slide.notes) }) : null);

class Viewer {
  private readonly payload: Payload;
  private readonly root = document.getElementById("app") as HTMLElement;
  private readonly body = h("main", { class: "viewer-body" });
  private mode: "single" | "list" = NARROW.matches ? "list" : "single";
  private index = 0;
  private showNotes = true;
  private touchX: number | null = null;

  constructor(payload: Payload) {
    this.payload = payload;
    this.index = Math.max(0, Math.min(Number(/^#\/(\d+)/.exec(location.hash)?.[1] ?? 1) - 1, payload.deck.slides.length - 1));
  }

  private get hasNotes() {
    return this.payload.deck.slides.some((slide) => slide.notes?.trim());
  }

  start() {
    document.title = this.payload.deck.title;
    this.root.replaceChildren(this.header(), this.body);
    this.render();
    if (this.mode === "list" && this.index > 0) requestAnimationFrame(() => this.scrollToItem(this.index));
    addEventListener("keydown", (event) => this.onKey(event));
    this.body.addEventListener("touchstart", (event) => (this.touchX = event.touches[0]?.clientX ?? null), { passive: true });
    this.body.addEventListener("touchend", (event) => this.onSwipe(event));
  }

  private header() {
    const { deck, publishedAt, pdf } = this.payload;
    const toggle = h("button", { class: "btn quiet", onclick: () => this.setMode(this.mode === "single" ? "list" : "single") });
    const notes = h("button", { class: "btn quiet", "aria-pressed": "true", onclick: () => this.toggleNotes(notes) }, icon("notes"), "Notes");
    this.modeButton = toggle;
    return h(
      "header",
      { class: "viewer-head" },
      h(
        "div",
        { class: "viewer-title" },
        h("h1", {}, deck.title),
        h("p", {}, [deck.author, `Updated ${new Date(publishedAt).toLocaleDateString([], { dateStyle: "medium" })}`].filter(Boolean).join(" · ")),
      ),
      h(
        "div",
        { class: "viewer-actions" },
        toggle,
        this.hasNotes ? notes : null,
        pdf ? h("a", { class: "btn quiet", href: pdf, download: "" }, icon("download"), "PDF") : null,
      ),
    );
  }

  private modeButton?: HTMLButtonElement;

  private scrollToItem(index: number) {
    const item = document.getElementById(`slide-${index + 1}`);
    const head = this.root.querySelector<HTMLElement>(".viewer-head")?.offsetHeight ?? 0;
    if (item) scrollTo({ top: item.getBoundingClientRect().top + scrollY - head - 12 });
  }

  private setMode(mode: "single" | "list") {
    this.mode = mode;
    this.render();
  }

  private toggleNotes(button: HTMLButtonElement) {
    this.showNotes = !this.showNotes;
    button.setAttribute("aria-pressed", String(this.showNotes));
    this.render();
  }

  private go(index: number) {
    this.index = Math.max(0, Math.min(index, this.payload.deck.slides.length - 1));
    history.replaceState(null, "", `#/${this.index + 1}`);
    this.render();
  }

  private render() {
    const { deck } = this.payload;
    this.modeButton?.replaceChildren(icon(this.mode === "single" ? "grid" : "play"), this.mode === "single" ? "All slides" : "One at a time");
    this.body.className = `viewer-body mode-${this.mode}`;
    playWhenVisible.disconnect();
    if (this.mode === "list") {
      this.body.replaceChildren(
        ...deck.slides.map((slide, i) =>
          h(
            "article",
            { class: "viewer-item", id: `slide-${i + 1}` },
            h("span", { class: "viewer-number" }, String(i + 1)),
            slideView(slide, deck, "when-visible"),
            this.showNotes ? notesBlock(slide) : null,
          ),
        ),
      );
      return;
    }
    const slide = deck.slides[this.index];
    if (!slide) return this.body.replaceChildren(h("p", {}, "This deck has no slides yet."));
    this.body.replaceChildren(
      h("div", { class: "viewer-stage" }, slideView(slide, deck, "now")),
      h(
        "nav",
        { class: "viewer-nav" },
        h("button", { class: "btn", disabled: this.index === 0, onclick: () => this.go(this.index - 1), "aria-label": "Previous slide" }, icon("left")),
        h("span", {}, `${this.index + 1} / ${deck.slides.length}`),
        h(
          "button",
          { class: "btn", disabled: this.index === deck.slides.length - 1, onclick: () => this.go(this.index + 1), "aria-label": "Next slide" },
          icon("right"),
        ),
      ),
    );
    const notes = this.showNotes ? notesBlock(slide) : null;
    if (notes) this.body.append(notes);
  }

  private onKey(event: KeyboardEvent) {
    if (this.mode !== "single" || event.metaKey || event.ctrlKey) return;
    if (["ArrowRight", "PageDown", " "].includes(event.key)) this.go(this.index + 1);
    else if (["ArrowLeft", "PageUp"].includes(event.key)) this.go(this.index - 1);
    else return;
    event.preventDefault();
  }

  private onSwipe(event: TouchEvent) {
    if (this.mode !== "single" || this.touchX === null) return;
    const dx = (event.changedTouches[0]?.clientX ?? this.touchX) - this.touchX;
    this.touchX = null;
    if (Math.abs(dx) >= SWIPE_MIN_PX) this.go(this.index + (dx < 0 ? 1 : -1));
  }
}

async function start() {
  const res = await fetch("deck.json", { cache: "no-store" });
  new Viewer((await res.json()) as Payload).start();
}

start().catch(() => {
  document.body.textContent = "This deck could not be loaded.";
});
