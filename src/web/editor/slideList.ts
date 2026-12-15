import { LAYOUTS, LAYOUT_NAMES, newId, templateSlide, type Layout, type Slide } from "../../core/deck.ts";
import { h } from "../dom.ts";
import { fitText, fitToBox, renderFinal } from "../render.ts";
import { icon, menuButton } from "../ui.ts";
import type { EditorContext } from "./context.ts";

export function addSlideOps(ctx: EditorContext, layout: Layout) {
  const taken = new Set(ctx.deck.slides.map((slide) => slide.id));
  const slide = templateSlide(layout, newId(taken));
  return { slide, op: { op: "insertSlide" as const, index: ctx.currentIndex + 1, slide } };
}

export async function addSlide(ctx: EditorContext, layout: Layout) {
  const { slide, op } = addSlideOps(ctx, layout);
  await ctx.send([op]);
  ctx.select(slide.id);
}

export async function duplicateSlide(ctx: EditorContext, slide: Slide) {
  const taken = new Set(ctx.deck.slides.map((s) => s.id));
  const copy = { ...slide, id: newId(taken) };
  await ctx.send([{ op: "insertSlide", index: ctx.deck.slides.indexOf(slide) + 1, slide: copy }]);
  ctx.select(copy.id);
}

export async function deleteSlide(ctx: EditorContext, slide: Slide) {
  if (ctx.deck.slides.length <= 1) return;
  await ctx.send([{ op: "deleteSlide", slide: slide.id }]);
}

export function layoutMenuItems(ctx: EditorContext) {
  return LAYOUTS.map((layout) => ({ label: LAYOUT_NAMES[layout], action: () => addSlide(ctx, layout) }));
}

export class SlideList {
  readonly el: HTMLElement;
  private readonly list: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly rendered = new Map<string, string>();
  private dragId = "";

  constructor(ctx: EditorContext) {
    this.ctx = ctx;
    this.list = h("ol", { class: "thumbs", "aria-label": "Slides" });
    const add = h("button", { class: "btn add-slide" }, icon("plus"), "Add slide");
    this.el = h(
      "aside",
      { class: "slides-pane" },
      this.list,
      menuButton(add, () => layoutMenuItems(ctx)),
    );
    ctx.on("deck", () => this.render());
    ctx.on("select", () => this.markCurrent());
    this.render();
  }

  private thumb(slide: Slide, index: number): HTMLElement {
    const host = h("div", { class: "slide-host thumb-stage" });
    const item = h(
      "li",
      {
        class: `thumb${slide.hidden ? " is-hidden" : ""}`,
        "data-id": slide.id,
        draggable: "true",
        tabindex: "0",
        title: slide.hidden ? "Hidden when presenting" : undefined,
        onclick: () => this.ctx.select(slide.id),
        onkeydown: (event: KeyboardEvent) => event.key === "Enter" && this.ctx.select(slide.id),
        ondragstart: () => (this.dragId = slide.id),
        ondragover: (event: DragEvent) => this.dragOver(event, item),
        ondragleave: () => item.classList.remove("drop-before", "drop-after"),
        ondrop: (event: DragEvent) => this.drop(event, item, index),
      },
      h("span", { class: "thumb-number" }, String(index + 1)),
      host,
    );
    const slideEl = renderFinal(slide, this.ctx.deck, { assetBase: this.ctx.assetBase, thumbnail: true });
    host.append(slideEl);
    requestAnimationFrame(() => {
      fitToBox(host, slideEl);
      fitText(slideEl);
    });
    return item;
  }

  private dragOver(event: DragEvent, item: HTMLElement) {
    if (!this.dragId) return;
    event.preventDefault();
    const after = event.offsetY > item.clientHeight / 2;
    item.classList.toggle("drop-after", after);
    item.classList.toggle("drop-before", !after);
  }

  private drop(event: DragEvent, item: HTMLElement, index: number) {
    event.preventDefault();
    const after = item.classList.contains("drop-after");
    item.classList.remove("drop-before", "drop-after");
    const from = this.ctx.deck.slides.findIndex((slide) => slide.id === this.dragId);
    let to = index + (after ? 1 : 0);
    if (from < to) to -= 1;
    if (from >= 0 && from !== to) this.ctx.send([{ op: "moveSlide", slide: this.dragId, index: to }]);
    this.dragId = "";
  }

  private render() {
    const { slides, theme } = this.ctx.deck;
    const keep = new Map([...this.list.children].map((child) => [(child as HTMLElement).dataset.id ?? "", child as HTMLElement]));
    const items = slides.map((slide, index) => {
      const key = JSON.stringify([slide, theme, index]);
      const existing = keep.get(slide.id);
      if (existing && this.rendered.get(slide.id) === key) return existing;
      this.rendered.set(slide.id, key);
      return this.thumb(slide, index);
    });
    this.list.replaceChildren(...items);
    this.markCurrent();
  }

  private markCurrent() {
    for (const item of this.list.children) {
      const current = (item as HTMLElement).dataset.id === this.ctx.currentId;
      item.classList.toggle("is-current", current);
      if (current) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
      if (current) (item as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }
}
