import { openComments, type Comment } from "../../core/comments.ts";
import { elementName, type ElementRef } from "../../core/selection.ts";
import { h } from "../dom.ts";
import { icon } from "../ui.ts";
import { commentForm } from "./commentForm.ts";
import type { EditorContext } from "./context.ts";
import { findElement, toScreenRect } from "./elements.ts";

export type Corner = "nw" | "ne" | "sw" | "se";
export type LayerAction = "edit" | "replace" | "fit" | "reset" | "comment" | "ask" | "delete" | "clear";

type Hooks = {
  slide: () => HTMLElement | undefined;
  editing: () => HTMLElement | undefined;
  action: (action: LayerAction) => void;
  resize: (event: PointerEvent, ref: ElementRef, corner: Corner) => void;
  comment: (text: string) => void;
};

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
const TOOLBAR_GAP = 10;

function union(rects: DOMRect[]): DOMRect | undefined {
  if (!rects.length) return undefined;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

function place(el: HTMLElement, rect: DOMRect, origin: DOMRect) {
  el.style.left = `${rect.left - origin.left}px`;
  el.style.top = `${rect.top - origin.top}px`;
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
}

function toolButton(label: string, iconName: string, onClick: () => void, options: { keys?: string; danger?: boolean; pressed?: boolean } = {}) {
  return h(
    "button",
    {
      class: `btn quiet small${options.danger ? " danger" : ""}`,
      title: options.keys ? `${label} (${options.keys})` : label,
      "aria-pressed": options.pressed === undefined ? undefined : String(options.pressed),
      onclick: onClick,
    },
    icon(iconName),
    label,
  );
}

export class SelectionLayer {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly frame: HTMLElement;
  private readonly hooks: Hooks;
  private readonly boxes = h("div", { class: "sel-boxes" });
  private readonly markers = h("div", { class: "sel-markers" });
  private readonly buttons = h("div", { class: "sel-buttons" });
  private readonly toolbar = h("div", { class: "sel-toolbar", role: "toolbar", "aria-label": "Selection" }, this.buttons);
  private readonly marquee = h("div", { class: "sel-marquee", hidden: true });
  private form?: HTMLElement;
  private scheduled = false;

  constructor(ctx: EditorContext, frame: HTMLElement, hooks: Hooks) {
    this.ctx = ctx;
    this.frame = frame;
    this.hooks = hooks;
    this.el = h("div", { class: "sel-layer" }, this.boxes, this.markers, this.marquee, this.toolbar);
    ctx.on("selection", () => {
      this.closeForm();
      this.draw();
    });
    ctx.on("comments", () => this.draw());
    new ResizeObserver(() => this.draw()).observe(frame);
  }

  private refRects(refs: ElementRef[]): DOMRect[] {
    const slide = this.hooks.slide();
    return refs.map((ref) => findElement(slide, ref)?.getBoundingClientRect()).filter((rect): rect is DOMRect => Boolean(rect?.width));
  }

  schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.draw();
    });
  }

  draw() {
    const origin = this.frame.getBoundingClientRect();
    const slide = this.hooks.slide();
    const { elements, area } = this.ctx.selection;
    const boxes: HTMLElement[] = [];
    const editing = this.hooks.editing();
    for (const ref of elements) {
      const target = findElement(slide, ref);
      if (!target) continue;
      const box = h("div", { class: `sel-box${target === editing ? " is-editing" : ""}` });
      place(box, target.getBoundingClientRect(), origin);
      if (target !== editing && elements.length === 1) box.append(...this.handles(ref));
      boxes.push(box);
    }
    if (area && slide) {
      const box = h("div", { class: "sel-box is-area" });
      place(box, toScreenRect(slide, area.box), origin);
      boxes.push(box);
      for (const rect of this.refRects(area.elements)) {
        const inside = h("div", { class: "sel-box is-inside" });
        place(inside, rect, origin);
        boxes.push(inside);
      }
    }
    this.boxes.replaceChildren(...boxes);
    this.drawMarkers(origin);
    this.drawToolbar(origin, editing);
  }

  private handles(ref: ElementRef) {
    const live = ref.field === "media" && Boolean(this.ctx.current?.media);
    return CORNERS.map((corner) => {
      const handle = h("span", { class: `sel-handle ${corner}${live ? " is-live" : ""}`, "aria-hidden": "true" });
      if (live) handle.addEventListener("pointerdown", (event) => this.hooks.resize(event, ref, corner));
      return handle;
    });
  }

  private drawMarkers(origin: DOMRect) {
    const slideId = this.ctx.currentId;
    const slide = this.hooks.slide();
    const open = openComments(this.ctx.comments).filter((comment) => comment.targets.some((target) => target.slide === slideId && target.kind !== "notes"));
    const markers = open.map((comment, i) => this.marker(comment, i + 1, origin, slide)).filter((marker): marker is HTMLButtonElement => Boolean(marker));
    const taken = new Map<string, number>();
    for (const marker of markers) {
      const spot = `${marker.style.left},${marker.style.top}`;
      const stacked = taken.get(spot) ?? 0;
      taken.set(spot, stacked + 1);
      marker.style.translate = `${-stacked * 16}px 0`;
    }
    this.markers.replaceChildren(...markers);
  }

  private marker(comment: Comment, number: number, origin: DOMRect, slide: HTMLElement | undefined) {
    const target = comment.targets.find((candidate) => candidate.slide === this.ctx.currentId && candidate.kind !== "notes");
    if (!target || target.kind === "notes" || !slide) return null;
    const rect = target.kind === "area" ? toScreenRect(slide, target.box) : findElement(slide, target)?.getBoundingClientRect();
    if (!rect?.width) return null;
    const marker = h(
      "button",
      {
        class: "sel-marker",
        title: comment.text,
        "aria-label": `Comment ${number}: ${comment.text}`,
        onclick: () => {
          if (target.kind === "element") this.ctx.selectElements([{ slide: target.slide, field: target.field, index: target.index }]);
          else if (target.kind === "area") this.ctx.setSelection({ elements: [], area: { box: target.box, elements: target.elements } });
        },
      },
      String(number),
    );
    marker.style.left = `${rect.right - origin.left - 10}px`;
    marker.style.top = `${rect.top - origin.top - 10}px`;
    return marker;
  }

  private toolbarButtons(): HTMLElement[] {
    const { elements, area } = this.ctx.selection;
    const act = this.hooks.action;
    const slide = this.ctx.current;
    const common = [
      toolButton("Comment", "comment", () => this.openComment(), { keys: "C" }),
      toolButton("Ask agent", "send", () => act("ask"), { keys: "/" }),
    ];
    if (area)
      return [
        h("span", { class: "sel-label" }, `Area, ${area.elements.length} inside`),
        ...common,
        toolButton("Clear", "close", () => act("clear"), { keys: "Esc" }),
      ];
    if (elements.length > 1)
      return [
        h("span", { class: "sel-label" }, `${elements.length} selected`),
        ...common,
        toolButton("Delete", "trash", () => act("delete"), { danger: true, keys: "Del" }),
      ];
    const ref = elements[0];
    if (ref.field !== "media")
      return [
        toolButton("Edit", "pencil", () => act("edit"), { keys: "Enter" }),
        ...common,
        toolButton("Delete", "trash", () => act("delete"), { danger: true, keys: "Del" }),
      ];
    if (!slide?.media) return [toolButton("Add media", "image", () => act("replace"), { keys: "Enter" }), ...common];
    const cover = (slide.fit ?? (slide.layout === "title" ? "cover" : "contain")) === "cover";
    return [
      h("span", { class: "sel-label" }, elementName(slide, ref)),
      toolButton("Replace", "image", () => act("replace"), { keys: "Enter" }),
      toolButton(cover ? "Fill" : "Fit", "fit", () => act("fit"), { pressed: cover }),
      slide.size || slide.focus ? toolButton("Reset", "undo", () => act("reset")) : null,
      ...common,
      toolButton("Delete", "trash", () => act("delete"), { danger: true, keys: "Del" }),
    ].filter((part): part is HTMLElement => Boolean(part));
  }

  private drawToolbar(origin: DOMRect, editing: HTMLElement | undefined) {
    const { elements, area } = this.ctx.selection;
    const slide = this.hooks.slide();
    const rects = [...this.refRects(elements), ...(area && slide ? [toScreenRect(slide, area.box)] : [])];
    const bounds = union(rects);
    if (!bounds || editing) {
      this.toolbar.hidden = true;
      return;
    }
    this.toolbar.hidden = false;
    this.buttons.replaceChildren(...this.toolbarButtons());
    if (this.form && this.form.parentElement !== this.toolbar) this.toolbar.append(this.form);
    const width = this.toolbar.offsetWidth;
    const height = this.toolbar.offsetHeight;
    const above = bounds.top - origin.top - height - TOOLBAR_GAP;
    const top = above >= 4 ? above : Math.min(bounds.bottom - origin.top + TOOLBAR_GAP, origin.height - height - 4);
    const left = Math.max(4, Math.min(bounds.left - origin.left, origin.width - width - 4));
    this.toolbar.style.left = `${left}px`;
    this.toolbar.style.top = `${Math.max(4, top)}px`;
  }

  openComment() {
    this.form ??= commentForm(
      (text) => this.hooks.comment(text),
      () => this.closeComment(),
    );
    this.draw();
    this.form.querySelector("textarea")?.focus();
  }

  private closeForm() {
    this.form?.remove();
    this.form = undefined;
  }

  closeComment() {
    this.closeForm();
    this.draw();
  }

  showMarquee(rect: DOMRect | undefined) {
    this.marquee.hidden = !rect;
    if (rect) place(this.marquee, rect, this.frame.getBoundingClientRect());
  }
}
