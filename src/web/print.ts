import "./styles/present.css";
import { visibleSlides, type Deck, type Slide } from "../core/deck.ts";
import { notesHtml } from "../core/markdown.ts";
import { api, assetBase, deckIdFromPath, type DeckSnapshot } from "./api.ts";
import { h } from "./dom.ts";
import { SLIDE_H, SLIDE_W, fitText, mediaReady, renderFinal } from "./render.ts";

type Kind = "slides" | "handout" | "picture";

function slideHost(slide: Slide, deck: Deck, base: string, cls: string) {
  const host = h("div", { class: `slide-host ${cls}` });
  host.append(renderFinal(slide, deck, { assetBase: base }));
  return host;
}

function handoutPage(slide: Slide, deck: Deck, base: string, index: number, total: number) {
  return h(
    "section",
    { class: "print-page handout" },
    h("header", {}, h("span", {}, deck.title), h("span", {}, `Slide ${index + 1} of ${total}`)),
    slideHost(slide, deck, base, "handout-slide"),
    h("div", { class: "handout-notes", html: slide.notes?.trim() ? notesHtml(slide.notes) : '<p class="empty">No notes.</p>' }),
  );
}

function pages(kind: Kind, deck: Deck, base: string, pictureNumber: number): HTMLElement[] {
  if (kind === "picture") {
    const slide = deck.slides[pictureNumber - 1];
    return slide ? [h("section", { class: "print-page picture" }, slideHost(slide, deck, base, "picture-slide"))] : [];
  }
  const slides = visibleSlides(deck);
  if (kind === "handout") return slides.map((slide, i) => handoutPage(slide, deck, base, i, slides.length));
  return slides.map((slide) => h("section", { class: "print-page slides" }, slideHost(slide, deck, base, "page-slide")));
}

function zoomToBox(host: HTMLElement, el: HTMLElement) {
  el.style.zoom = String(Math.min(host.clientWidth / SLIDE_W, host.clientHeight / SLIDE_H));
}

async function seekVideos() {
  const videos = [...document.querySelectorAll("video")];
  await Promise.all(
    videos.map(
      (video) =>
        new Promise<void>((resolve) => {
          const done = () => resolve();
          video.addEventListener("seeked", done, { once: true });
          video.addEventListener("error", done, { once: true });
          setTimeout(done, 3000);
          video.currentTime = Math.min(0.5, Number.isFinite(video.duration) ? video.duration / 2 : 0.5);
        }),
    ),
  );
}

async function start() {
  const id = deckIdFromPath();
  const params = new URLSearchParams(location.search);
  const kind = (params.get("kind") ?? "slides") as Kind;
  document.body.className = `print kind-${kind}`;
  const info = await api<DeckSnapshot>(`/api/decks/${encodeURIComponent(id)}`);
  document.title = info.deck.title;
  document.body.append(...pages(kind, info.deck, assetBase(id), Number(params.get("slide") ?? 1)));
  await document.fonts.ready;
  for (const host of document.querySelectorAll<HTMLElement>(".slide-host")) {
    const el = host.querySelector<HTMLElement>(".pd-slide");
    if (!el) continue;
    zoomToBox(host, el);
    fitText(el);
  }
  await mediaReady(document);
  await seekVideos();
  (window as unknown as { podiumReady: boolean }).podiumReady = true;
}

start().catch((error: unknown) => {
  document.body.textContent = (error as Error).message;
  (window as unknown as { podiumReady: boolean }).podiumReady = true;
});
