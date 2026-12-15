import { ELEMENT_FIELDS, type Box, type ElementField, type ElementRef } from "../../core/selection.ts";
import { SLIDE_W } from "../render.ts";

export const SELECTABLE = "[data-field], [data-media]";

export function refOf(el: HTMLElement, slideId: string): ElementRef | undefined {
  const field = el.dataset.media ? "media" : el.dataset.field;
  if (!field || !(ELEMENT_FIELDS as ReadonlyArray<string>).includes(field)) return undefined;
  const ref: ElementRef = { slide: slideId, field: field as ElementField };
  if (field === "bullets") ref.index = Number(el.dataset.index ?? 0);
  return ref;
}

export function selectableAt(target: EventTarget | null, slideEl: HTMLElement | undefined): HTMLElement | undefined {
  const el = (target as HTMLElement | null)?.closest?.<HTMLElement>(SELECTABLE);
  return el && slideEl?.contains(el) ? el : undefined;
}

export function findElement(slideEl: HTMLElement | undefined, ref: ElementRef): HTMLElement | null {
  if (!slideEl) return null;
  if (ref.field === "media") return slideEl.querySelector<HTMLElement>("[data-media]");
  if (ref.field === "bullets") return slideEl.querySelector<HTMLElement>(`[data-field="bullets"][data-index="${ref.index ?? 0}"]`);
  return slideEl.querySelector<HTMLElement>(`[data-field="${ref.field}"]`);
}

export function slideScale(slideEl: HTMLElement) {
  return slideEl.getBoundingClientRect().width / SLIDE_W;
}

export function toSlideBox(slideEl: HTMLElement, rect: { left: number; top: number; width: number; height: number }): Box {
  const origin = slideEl.getBoundingClientRect();
  const scale = slideScale(slideEl);
  return { x: (rect.left - origin.left) / scale, y: (rect.top - origin.top) / scale, w: rect.width / scale, h: rect.height / scale };
}

export function toScreenRect(slideEl: HTMLElement, box: Box): DOMRect {
  const origin = slideEl.getBoundingClientRect();
  const scale = slideScale(slideEl);
  return new DOMRect(origin.left + box.x * scale, origin.top + box.y * scale, box.w * scale, box.h * scale);
}

export function intersects(a: DOMRect, b: DOMRect) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function rectBetween(x1: number, y1: number, x2: number, y2: number): DOMRect {
  return new DOMRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
}
