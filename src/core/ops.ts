import { isMap, isScalar, isSeq, visit, type Document, type Node, type YAMLSeq } from "yaml";
import type { Slide } from "./deck.ts";

export type Path = (string | number)[];

export type Op =
  | { op: "set"; slide?: string; path: Path; value: unknown }
  | { op: "insertSlide"; index: number; slide: Slide }
  | { op: "deleteSlide"; slide: string }
  | { op: "moveSlide"; slide: string; index: number }
  | { op: "insertItem"; slide: string; path: Path; index: number; value: unknown }
  | { op: "deleteItem"; slide: string; path: Path; index: number };

const isEmpty = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);

function useBlockStyle(node: Node) {
  visit(node, {
    Scalar(_key, scalar) {
      if (typeof scalar.value === "string" && scalar.value.includes("\n")) scalar.type = "BLOCK_LITERAL";
    },
  });
  if (isScalar(node) && typeof node.value === "string" && node.value.includes("\n")) node.type = "BLOCK_LITERAL";
}

function createNode(doc: Document, value: unknown): Node {
  const node = doc.createNode(value) as Node;
  useBlockStyle(node);
  return node;
}

function slidesSeq(doc: Document): YAMLSeq {
  let slides = doc.get("slides", true);
  if (!isSeq(slides)) {
    slides = doc.createNode([]);
    doc.set("slides", slides);
  }
  return slides as YAMLSeq;
}

function slideIndex(doc: Document, id: string): number {
  const index = slidesSeq(doc).items.findIndex((item) => isMap(item) && String(item.get("id")) === id);
  if (index < 0) throw new Error(`No slide with id "${id}"`);
  return index;
}

function seqAt(doc: Document, path: Path): YAMLSeq {
  const node = doc.getIn(path, true);
  if (isSeq(node)) return node;
  const seq = doc.createNode([]) as YAMLSeq;
  doc.setIn(path, seq);
  return seq;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function slidePath(doc: Document, slide: string | undefined, path: Path): Path {
  return slide === undefined ? path : ["slides", slideIndex(doc, slide), ...path];
}

function applySet(doc: Document, op: Extract<Op, { op: "set" }>) {
  const full = slidePath(doc, op.slide, op.path);
  const inList = typeof op.path[op.path.length - 1] === "number";
  if (isEmpty(op.value) && !inList) {
    if (doc.hasIn(full)) doc.deleteIn(full);
    return;
  }
  doc.setIn(full, createNode(doc, op.value));
}

export function applyOp(doc: Document, op: Op) {
  if (op.op === "set") return applySet(doc, op);
  const slides = slidesSeq(doc);
  if (op.op === "insertSlide") {
    slides.items.splice(clamp(op.index, 0, slides.items.length), 0, createNode(doc, op.slide));
    return;
  }
  if (op.op === "deleteSlide") {
    slides.items.splice(slideIndex(doc, op.slide), 1);
    return;
  }
  if (op.op === "moveSlide") {
    const [node] = slides.items.splice(slideIndex(doc, op.slide), 1);
    slides.items.splice(clamp(op.index, 0, slides.items.length), 0, node);
    return;
  }
  const seq = seqAt(doc, slidePath(doc, op.slide, op.path));
  if (op.op === "insertItem") seq.items.splice(clamp(op.index, 0, seq.items.length), 0, createNode(doc, op.value));
  if (op.op === "deleteItem") seq.items.splice(op.index, 1);
}

export function applyOps(doc: Document, ops: ReadonlyArray<Op>) {
  for (const op of ops) applyOp(doc, op);
}

export function assignMissingIds(doc: Document, ids: ReadonlyMap<number, string>) {
  const slides = slidesSeq(doc);
  for (const [index, id] of ids) {
    const node = slides.items[index];
    if (isMap(node)) node.items.unshift(doc.createPair("id", id) as never);
  }
}

export function opLabel(op: Op): string {
  if (op.op === "insertSlide") return "Added a slide";
  if (op.op === "deleteSlide") return "Deleted a slide";
  if (op.op === "moveSlide") return "Moved a slide";
  if (op.op === "insertItem" || op.op === "deleteItem") return "Edited bullets";
  const field = String(op.path[0]);
  if (op.slide === undefined) return field === "theme" ? "Changed the theme" : "Renamed the deck";
  if (field === "notes") return "Edited notes";
  if (field === "layout") return "Changed the layout";
  return `Edited ${field}`;
}
