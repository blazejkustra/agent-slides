import type { Deck, Slide } from "./deck.ts";
import type { Op } from "./ops.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const byId = (deck: Deck) => new Map(deck.slides.map((slide) => [slide.id, slide]));

function fieldReverts(before: Slide, after: Slide, current: Slide): Op[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const ops: Op[] = [];
  for (const key of keys) {
    const field = key as keyof Slide;
    if (key === "id" || same(before[field], after[field]) || !same(after[field], current[field])) continue;
    ops.push({ op: "set", slide: current.id, path: [key], value: before[field] ?? null });
  }
  return ops;
}

function deckReverts(before: Deck, after: Deck, current: Deck): Op[] {
  const ops: Op[] = [];
  for (const key of ["title", "author", "theme"] as const) {
    if (!same(before[key], after[key]) && same(after[key], current[key])) ops.push({ op: "set", path: [key], value: before[key] ?? null });
  }
  return ops;
}

function orderReverts(before: Deck, after: Deck, current: Deck): Op[] {
  const common = (deck: Deck, keep: Set<string>) => deck.slides.map((slide) => slide.id).filter((id) => keep.has(id));
  const shared = new Set(before.slides.map((slide) => slide.id).filter((id) => after.slides.some((s) => s.id === id)));
  const beforeOrder = common(before, shared);
  if (same(beforeOrder, common(after, shared)) || !same(common(current, shared), common(after, shared))) return [];
  return beforeOrder.map((id, index) => ({ op: "moveSlide", slide: id, index }));
}

export function revertOps(before: Deck, after: Deck, current: Deck): Op[] {
  const beforeSlides = byId(before);
  const afterSlides = byId(after);
  const currentSlides = byId(current);
  const ops: Op[] = [...deckReverts(before, after, current)];
  for (const slide of after.slides) {
    if (!beforeSlides.has(slide.id) && currentSlides.has(slide.id)) ops.push({ op: "deleteSlide", slide: slide.id });
  }
  for (const [id, previous] of beforeSlides) {
    const changed = afterSlides.get(id);
    const now = currentSlides.get(id);
    if (changed && now) ops.push(...fieldReverts(previous, changed, now));
  }
  ops.push(...orderReverts(before, after, current));
  before.slides.forEach((slide, index) => {
    if (!afterSlides.has(slide.id) && !currentSlides.has(slide.id)) ops.push({ op: "insertSlide", index, slide });
  });
  return ops;
}

export function changedSlideCount(before: Deck, after: Deck): number {
  const beforeSlides = byId(before);
  const afterSlides = byId(after);
  let count = 0;
  for (const slide of after.slides) if (!same(slide, beforeSlides.get(slide.id))) count += 1;
  for (const slide of before.slides) if (!afterSlides.has(slide.id)) count += 1;
  return count;
}
