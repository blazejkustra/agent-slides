import { LAYOUTS, LAYOUT_FIELDS, LAYOUT_NAMES, MIN_MEDIA_SIZE, focusPoint, isVideo, stepCount, type Layout, type Slide } from "../../core/deck.ts";
import { inlineHtml } from "../../core/markdown.ts";
import type { Op } from "../../core/ops.ts";
import { deleteOps, elementName, elementText, type ElementRef } from "../../core/selection.ts";
import { debounce, h, isTyping } from "../dom.ts";
import { applyStep, fitText, fitToBox, renderSlide, watchFit } from "../render.ts";
import { icon, toast } from "../ui.ts";
import type { EditorContext } from "./context.ts";
import { findElement, intersects, rectBetween, refOf, selectableAt, toSlideBox } from "./elements.ts";
import { SelectionLayer, type LayerAction } from "./selectionLayer.ts";
import { deleteSlide, duplicateSlide } from "./slideList.ts";

const SINGLE_LINE = new Set(["title", "subtitle", "number", "label", "author", "caption"]);
const BUILDABLE: ReadonlySet<Layout> = new Set(["bullets", "split", "number", "media", "statement"]);
const MEDIA_TYPES = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm,video/quicktime";
const SAVE_MS = 350;
const DRAG_PX = 4;
const KEY_ACTIONS: Record<string, LayerAction> = { Enter: "edit", Delete: "delete", Backspace: "delete", Escape: "clear", c: "comment", C: "comment" };

type Press = { pointer: number; x: number; y: number; lastX: number; lastY: number; ref?: ElementRef; shift: boolean; moved: boolean };
type Drag = { move: (event: PointerEvent) => void; end: () => void };

function rawValue(slide: Slide, el: HTMLElement): string {
  const field = el.dataset.field ?? "";
  if (field === "bullets") return slide.bullets?.[Number(el.dataset.index)] ?? "";
  return String(slide[field as keyof Slide] ?? "");
}

function caretOffset(el: HTMLElement): number {
  const selection = getSelection();
  if (!selection?.rangeCount) return 0;
  const range = selection.getRangeAt(0).cloneRange();
  range.selectNodeContents(el);
  range.setEnd(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset);
  return range.toString().length;
}

function placeCaret(el: HTMLElement, atEnd: boolean) {
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(!atEnd);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
}

function caretRangeAt(x: number, y: number): Range | null {
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const position = doc.caretPositionFromPoint?.(x, y);
  if (position) {
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    return range;
  }
  return document.caretRangeFromPoint?.(x, y) ?? null;
}

function placeCaretAt(el: HTMLElement, x: number, y: number) {
  const range = caretRangeAt(x, y);
  if (!range || !el.contains(range.startContainer)) return;
  range.collapse(true);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
}

const textOf = (el: HTMLElement) => el.innerText.replace(/\n$/, "");
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const isCover = (slide: Slide) => (slide.fit ?? (slide.layout === "title" ? "cover" : "contain")) === "cover";

function accessibleName(slide: Slide, ref: ElementRef) {
  const text = ref.field === "media" ? slide.media || "empty" : elementText(slide, ref) || "empty";
  const name = elementName(slide, ref);
  return `${name[0].toUpperCase()}${name.slice(1)}: ${text.slice(0, 80)}`;
}

export class Canvas {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly host: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly layer: SelectionLayer;
  private readonly toolbar: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private slideEl?: HTMLElement;
  private editingEl?: HTMLElement;
  private press?: Press;
  private drag?: Drag;
  private pointerFocus = false;
  private renderedKey = "";
  private stale = false;
  private readonly saveField = debounce(SAVE_MS, (el: HTMLElement) => this.commit(el));

  constructor(ctx: EditorContext) {
    this.ctx = ctx;
    this.host = h("div", { class: "slide-host canvas-stage" });
    this.toolbar = h("div", { class: "slide-toolbar" });
    this.fileInput = h("input", { type: "file", accept: MEDIA_TYPES, hidden: true, onchange: () => this.pickedFile() });
    this.frame = h("div", { class: "canvas-frame" }, this.host);
    this.layer = new SelectionLayer(ctx, this.frame, {
      slide: () => this.slideEl,
      editing: () => this.editingEl,
      action: (action) => this.act(action),
      resize: (event, ref) => this.startResize(event, ref),
      comment: (text) => this.addComment(text),
    });
    this.frame.append(this.layer.el);
    this.el = h("section", { class: "canvas-pane", "aria-label": "Slide" }, this.toolbar, this.frame, this.fileInput);
    watchFit(this.host);
    this.host.addEventListener("focusin", (event) => this.onFocusIn(event.target as HTMLElement));
    this.host.addEventListener("focusout", (event) => this.endEdit(event));
    this.host.addEventListener("input", (event) => this.onInput(event.target as HTMLElement));
    this.host.addEventListener("keydown", (event) => this.onFieldKey(event));
    this.host.addEventListener("paste", (event) => this.onPaste(event));
    this.host.addEventListener("dblclick", (event) => this.onDoubleClick(event));
    this.frame.addEventListener("pointerdown", (event) => this.onPointerDown(event));
    this.frame.addEventListener("pointermove", (event) => this.onPointerMove(event));
    this.frame.addEventListener("pointerup", () => this.onPointerUp());
    this.frame.addEventListener("pointercancel", () => this.cancelPointer());
    document.addEventListener("keydown", (event) => this.onSelectionKey(event));
    this.el.addEventListener("dragover", (event) => this.onDragOver(event));
    this.el.addEventListener("dragleave", () => this.el.classList.remove("is-dropping"));
    this.el.addEventListener("drop", (event) => this.onDrop(event));
    ctx.on("deck", () => this.refresh());
    ctx.on("select", () => this.render());
    ctx.on("step", () => this.render());
    this.render();
  }

  private refresh() {
    if (this.editingEl) {
      this.stale = true;
      this.renderToolbar();
      return;
    }
    this.render();
  }

  render() {
    const slide = this.ctx.current;
    this.renderToolbar();
    if (!slide) {
      this.slideEl = undefined;
      this.host.replaceChildren(h("p", { class: "canvas-empty" }, "No slides yet. Add one, or ask the agent to write the deck."));
      this.layer.draw();
      return;
    }
    const key = JSON.stringify([slide, this.ctx.deck.theme, this.ctx.step]);
    if (key === this.renderedKey && this.slideEl?.isConnected && !this.stale) return;
    this.renderedKey = key;
    this.stale = false;
    const slideEl = renderSlide(slide, this.ctx.deck, { assetBase: this.ctx.assetBase, editable: true, playVideo: true });
    const steps = stepCount(slide);
    const step = this.ctx.step ?? steps;
    if (this.ctx.step === null) slideEl.classList.add("is-ghost", "no-motion");
    applyStep(slideEl, step);
    for (const el of slideEl.querySelectorAll<HTMLElement>("[data-field], [data-media]")) {
      const ref = refOf(el, slide.id);
      if (!ref) continue;
      el.tabIndex = 0;
      el.setAttribute("aria-label", accessibleName(slide, ref));
    }
    this.slideEl = slideEl;
    this.host.replaceChildren(slideEl);
    fitToBox(this.host, slideEl);
    fitText(slideEl);
    for (const video of slideEl.querySelectorAll<HTMLVideoElement>("video[data-autoplay]")) video.play().catch(() => {});
    this.layer.schedule();
    document.fonts.ready.then(() => this.layer.schedule());
  }

  private onFocusIn(el: HTMLElement) {
    const slide = this.ctx.current;
    const ref = slide && refOf(el, slide.id);
    if (!ref) return;
    if (el.isContentEditable) {
      this.startEdit(el);
      if (!this.ctx.isSelected(ref) || this.ctx.selection.elements.length > 1) this.ctx.selectElements([ref]);
      this.layer.schedule();
      return;
    }
    if (!this.pointerFocus && !this.ctx.isSelected(ref)) this.ctx.selectElements([ref]);
  }

  private makeEditable(el: HTMLElement) {
    el.contentEditable = "plaintext-only";
    el.spellcheck = true;
  }

  private beginEdit(el: HTMLElement, point?: { x: number; y: number }) {
    const slide = this.ctx.current;
    const ref = slide && refOf(el, slide.id);
    if (!ref) return;
    if (ref.field === "media") {
      this.fileInput.click();
      return;
    }
    this.makeEditable(el);
    if (document.activeElement === el) this.onFocusIn(el);
    else el.focus();
    if (point) placeCaretAt(el, point.x, point.y);
  }

  private startEdit(el: HTMLElement) {
    const slide = this.ctx.current;
    if (!slide || el.dataset.field === undefined || el.dataset.editing) return;
    this.editingEl = el;
    el.dataset.editing = "1";
    el.classList.remove("is-empty");
    if (el.dataset.field === "code") return;
    el.textContent = rawValue(slide, el);
    placeCaret(el, true);
  }

  private endEdit(event: FocusEvent) {
    const el = event.target as HTMLElement;
    if (el.dataset.field === undefined || !el.isContentEditable) return;
    this.saveField.flush();
    delete el.dataset.editing;
    el.removeAttribute("contenteditable");
    if (this.editingEl === el) this.editingEl = undefined;
    const next = event.relatedTarget as HTMLElement | null;
    if (next && this.host.contains(next) && next.isContentEditable) {
      el.innerHTML = inlineHtml(textOf(el));
      return;
    }
    this.stale = true;
    requestAnimationFrame(() => this.render());
    this.layer.schedule();
  }

  private onInput(el: HTMLElement) {
    if (el.dataset.field === undefined) return;
    this.saveField(el);
    if (this.slideEl) fitText(this.slideEl);
    this.layer.schedule();
  }

  private fieldOp(slide: Slide, el: HTMLElement, value: string): Op {
    const field = el.dataset.field ?? "";
    if (field !== "bullets") return { op: "set", slide: slide.id, path: [field], value };
    if (!slide.bullets?.length) return { op: "insertItem", slide: slide.id, path: ["bullets"], index: 0, value };
    return { op: "set", slide: slide.id, path: ["bullets", Number(el.dataset.index)], value };
  }

  private commit(el: HTMLElement) {
    const slide = this.ctx.current;
    if (!slide || !el.isConnected) return;
    const value = textOf(el);
    if (value === rawValue(slide, el)) return;
    const key = el.dataset.historyKey ?? `${slide.id}:${el.dataset.field}:${el.dataset.index ?? ""}`;
    this.ctx.send([this.fieldOp(slide, el, value)], key);
  }

  private refocus(ref: ElementRef) {
    const again = findElement(this.slideEl, ref);
    if (!again) return;
    this.pointerFocus = true;
    again.focus();
    this.pointerFocus = false;
  }

  private stopEditing(el: HTMLElement) {
    const slide = this.ctx.current;
    const ref = slide && refOf(el, slide.id);
    el.blur();
    if (ref) requestAnimationFrame(() => requestAnimationFrame(() => this.refocus(ref)));
  }

  private onFieldKey(event: KeyboardEvent) {
    const el = event.target as HTMLElement;
    const field = el.dataset.field;
    if (field === undefined || !el.isContentEditable) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return this.stopEditing(el);
    }
    if (field === "bullets") return this.bulletKey(event, el);
    if (field === "code" && event.key === "Tab") {
      event.preventDefault();
      document.execCommand("insertText", false, "  ");
      return;
    }
    if (event.key === "Enter" && SINGLE_LINE.has(field)) {
      event.preventDefault();
      this.stopEditing(el);
    }
  }

  private bulletKey(event: KeyboardEvent, el: HTMLElement) {
    const slide = this.ctx.current;
    if (!slide) return;
    const index = Number(el.dataset.index);
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      this.saveField.flush();
      const text = textOf(el);
      const at = caretOffset(el);
      const before = text.slice(0, at).trimEnd();
      const after = text.slice(at).trimStart();
      el.textContent = before;
      const created = this.insertBulletElement(el, after);
      const ops: Op[] = [this.fieldOp(slide, el, before), { op: "insertItem", slide: slide.id, path: ["bullets"], index: index + 1, value: after }];
      created.dataset.historyKey = `${slide.id}:split:${Date.now()}`;
      this.ctx.send(ops, created.dataset.historyKey);
      placeCaret(created, false);
      return;
    }
    if (event.key === "Backspace" && caretOffset(el) === 0 && !textOf(el) && index > 0) {
      event.preventDefault();
      const previous = el.previousElementSibling as HTMLElement;
      el.remove();
      this.reindexBullets();
      this.ctx.send([{ op: "deleteItem", slide: slide.id, path: ["bullets"], index }]);
      this.makeEditable(previous);
      placeCaret(previous, true);
    }
  }

  private insertBulletElement(after: HTMLElement, text: string) {
    const li = h("li", { "data-field": "bullets", "data-index": Number(after.dataset.index) + 1, tabindex: "0" });
    li.textContent = text;
    li.dataset.editing = "1";
    this.makeEditable(li);
    after.after(li);
    this.reindexBullets();
    this.editingEl = li;
    return li;
  }

  private reindexBullets() {
    this.host.querySelectorAll<HTMLElement>(".pd-bullets li").forEach((li, i) => (li.dataset.index = String(i)));
  }

  private onPaste(event: ClipboardEvent) {
    const el = event.target as HTMLElement;
    if (el.dataset?.field === undefined || !el.isContentEditable) return;
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") ?? "";
    document.execCommand("insertText", false, el.dataset.field === "code" ? text : text.replace(/\s*\n\s*/g, " "));
  }

  private onDoubleClick(event: MouseEvent) {
    const el = selectableAt(event.target, this.slideEl);
    if (!el || el.isContentEditable) return;
    this.beginEdit(el, { x: event.clientX, y: event.clientY });
  }

  private onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || !this.slideEl) return;
    const target = event.target as HTMLElement;
    if (target.closest(".sel-toolbar, .sel-marker, .sel-handle")) return;
    if (this.editingEl?.contains(target)) return;
    const el = selectableAt(target, this.slideEl);
    const ref = el ? refOf(el, this.ctx.currentId) : undefined;
    const slide = this.ctx.current;
    if (el && slide && ref?.field === "media" && slide.media && isCover(slide) && this.ctx.isSelected(ref) && this.ctx.selection.elements.length === 1) {
      event.preventDefault();
      this.startPan(event, el, slide);
      return;
    }
    this.pointerFocus = true;
    this.press = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      ref,
      shift: event.shiftKey,
      moved: false,
    };
  }

  private onPointerMove(event: PointerEvent) {
    if (this.drag) return this.drag.move(event);
    const press = this.press;
    if (!press) return;
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    if (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DRAG_PX) return;
    if (!press.moved) this.frame.setPointerCapture(press.pointer);
    press.moved = true;
    getSelection()?.removeAllRanges();
    this.layer.showMarquee(rectBetween(press.x, press.y, press.lastX, press.lastY));
  }

  private onPointerUp() {
    if (this.drag) {
      this.drag.end();
      this.drag = undefined;
      return;
    }
    const press = this.press;
    this.press = undefined;
    requestAnimationFrame(() => (this.pointerFocus = false));
    if (!press) return;
    if (press.moved) return this.finishMarquee(press);
    if (!press.ref) {
      if (!press.shift) this.ctx.clearSlideSelection();
      return;
    }
    if (press.shift) this.ctx.toggleElement(press.ref);
    else if (!this.ctx.isSelected(press.ref) || this.ctx.selection.elements.length !== 1) this.ctx.selectElements([press.ref]);
  }

  private cancelPointer() {
    this.press = undefined;
    this.drag = undefined;
    this.pointerFocus = false;
    this.layer.showMarquee(undefined);
  }

  private finishMarquee(press: Press) {
    this.layer.showMarquee(undefined);
    const slideEl = this.slideEl;
    const slide = this.ctx.current;
    if (!slideEl || !slide) return;
    const bounds = slideEl.getBoundingClientRect();
    const area = rectBetween(
      clamp(press.x, bounds.left, bounds.right),
      clamp(press.y, bounds.top, bounds.bottom),
      clamp(press.lastX, bounds.left, bounds.right),
      clamp(press.lastY, bounds.top, bounds.bottom),
    );
    if (area.width < 2 || area.height < 2) return;
    const elements = [...slideEl.querySelectorAll<HTMLElement>("[data-field], [data-media]")]
      .filter((el) => intersects(el.getBoundingClientRect(), area))
      .map((el) => refOf(el, slide.id))
      .filter((ref): ref is ElementRef => Boolean(ref));
    this.ctx.setSelection({ elements: [], area: { box: toSlideBox(slideEl, area), elements } });
  }

  private startPan(event: PointerEvent, el: HTMLElement, slide: Slide) {
    this.frame.setPointerCapture(event.pointerId);
    const [startX, startY] = focusPoint(slide.focus);
    const rect = el.getBoundingClientRect();
    let focus = slide.focus ?? "50% 50%";
    this.drag = {
      move: (move) => {
        const x = Math.round(clamp(startX - ((move.clientX - event.clientX) / rect.width) * 100, 0, 100));
        const y = Math.round(clamp(startY - ((move.clientY - event.clientY) / rect.height) * 100, 0, 100));
        focus = `${x}% ${y}%`;
        el.style.setProperty("--media-focus", focus);
      },
      end: () => {
        if (focus !== (slide.focus ?? "50% 50%")) this.ctx.send([{ op: "set", slide: slide.id, path: ["focus"], value: focus === "50% 50%" ? null : focus }]);
      },
    };
  }

  private startResize(event: PointerEvent, ref: ElementRef) {
    const slide = this.ctx.current;
    const el = findElement(this.slideEl, ref);
    if (!slide || !el) return;
    event.preventDefault();
    event.stopPropagation();
    this.frame.setPointerCapture(event.pointerId);
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    let size = slide.size ?? 100;
    this.drag = {
      move: (move) => {
        const reach = Math.max(Math.abs(move.clientX - centerX) / (rect.width / 2), Math.abs(move.clientY - centerY) / (rect.height / 2));
        size = Math.round(clamp(reach * 100, MIN_MEDIA_SIZE, 100));
        el.style.setProperty("--media-size", `${size}%`);
      },
      end: () => {
        if (size !== (slide.size ?? 100)) this.ctx.send([{ op: "set", slide: slide.id, path: ["size"], value: size >= 100 ? null : size }]);
      },
    };
  }

  private onSelectionKey(event: KeyboardEvent) {
    if (event.defaultPrevented || isTyping(event.target) || document.querySelector(".dialog-backdrop")) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const { elements, area } = this.ctx.selection;
    const action = KEY_ACTIONS[event.key];
    if (!action || (!elements.length && !area)) return;
    event.preventDefault();
    this.act(action);
  }

  private act(action: LayerAction) {
    const slide = this.ctx.current;
    if (!slide) return;
    const { elements, area } = this.ctx.selection;
    if (action === "clear") return this.ctx.clearSlideSelection();
    if (action === "ask") return this.ctx.compose();
    if (action === "comment") return this.layer.openComment();
    if (action === "replace") return this.fileInput.click();
    if (action === "delete" && !area) return this.deleteSelection(slide, elements);
    if (action === "edit" && elements.length === 1) {
      const el = findElement(this.slideEl, elements[0]);
      if (el) this.beginEdit(el);
      return;
    }
    if (action === "fit") return void this.ctx.send([{ op: "set", slide: slide.id, path: ["fit"], value: isCover(slide) ? "contain" : "cover" }]);
    if (action === "reset") {
      return void this.ctx.send([
        { op: "set", slide: slide.id, path: ["size"], value: null },
        { op: "set", slide: slide.id, path: ["focus"], value: null },
      ]);
    }
  }

  private deleteSelection(slide: Slide, elements: ElementRef[]) {
    const ops = deleteOps(slide, elements);
    if (!ops.length) return;
    this.ctx.selectElements([]);
    this.ctx.send(ops);
  }

  private async addComment(text: string) {
    try {
      await this.ctx.api.comment(text, this.ctx.mentions());
      this.layer.closeComment();
      toast("Comment added. The agent sees it with your next message.");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  private onDragOver(event: DragEvent) {
    if (![...(event.dataTransfer?.types ?? [])].includes("Files")) return;
    event.preventDefault();
    this.el.classList.add("is-dropping");
  }

  private async onDrop(event: DragEvent) {
    this.el.classList.remove("is-dropping");
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    await this.useMedia(file);
  }

  private async pickedFile() {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = "";
    if (file) await this.useMedia(file);
  }

  private async useMedia(file: File) {
    const slide = this.ctx.current;
    if (!slide) return;
    try {
      const media = await this.ctx.api.upload(file);
      const ops: Op[] = [{ op: "set", slide: slide.id, path: ["media"], value: media }];
      if (!LAYOUT_FIELDS[slide.layout].includes("media"))
        ops.push({ op: "set", slide: slide.id, path: ["layout"], value: slide.bullets?.length ? "split" : "media" });
      await this.ctx.send(ops);
      toast(`${isVideo(media) ? "Video" : "Image"} added to ${media}`);
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  private renderToolbar() {
    const slide = this.ctx.current;
    if (!slide) return this.toolbar.replaceChildren();
    const layout = h("select", {
      class: "field",
      "aria-label": "Layout",
      onchange: () => this.ctx.send([{ op: "set", slide: slide.id, path: ["layout"], value: layout.value }]),
    });
    for (const name of LAYOUTS) layout.append(h("option", { value: name, selected: name === slide.layout }, LAYOUT_NAMES[name]));
    const build = h("input", {
      type: "checkbox",
      id: "build-toggle",
      checked: Boolean(slide.build),
      onchange: () => this.ctx.send([{ op: "set", slide: slide.id, path: ["build"], value: build.checked || null }]),
    });
    const parts: (HTMLElement | null)[] = [
      layout,
      BUILDABLE.has(slide.layout)
        ? h("label", { class: "toggle", for: "build-toggle", title: "Reveal one item per click when presenting" }, build, "Builds")
        : null,
      this.stepControl(slide),
      LAYOUT_FIELDS[slide.layout].includes("media")
        ? h("button", { class: "btn quiet", onclick: () => this.fileInput.click() }, icon("image"), slide.media ? "Replace media" : "Add media")
        : null,
      h("span", { class: "spacer" }),
      h(
        "button",
        {
          class: "btn quiet icon",
          title: slide.hidden ? "Show this slide when presenting" : "Hide this slide when presenting",
          "aria-pressed": slide.hidden ? "true" : "false",
          onclick: () => this.ctx.send([{ op: "set", slide: slide.id, path: ["hidden"], value: slide.hidden ? null : true }]),
        },
        icon(slide.hidden ? "eyeOff" : "eye"),
      ),
      h("button", { class: "btn quiet icon", title: "Duplicate slide", onclick: () => duplicateSlide(this.ctx, slide) }, icon("copy")),
      h(
        "button",
        { class: "btn quiet icon danger", title: "Delete slide", disabled: this.ctx.deck.slides.length <= 1, onclick: () => deleteSlide(this.ctx, slide) },
        icon("trash"),
      ),
    ];
    this.toolbar.replaceChildren(...parts.filter((part): part is HTMLElement => part !== null));
  }

  private stepControl(slide: Slide) {
    const steps = stepCount(slide);
    if (!steps) return null;
    const step = this.ctx.step;
    const label = step === null ? `${steps} build${steps === 1 ? "" : "s"}, all shown` : `Build ${step} of ${steps}`;
    const go = (next: number | null) => this.ctx.setStep(next);
    return h(
      "div",
      { class: "step-control" },
      h(
        "button",
        { class: "btn quiet icon", title: "Previous build", disabled: step === 0, onclick: () => go(Math.max(0, (step ?? steps) - 1)) },
        icon("left"),
      ),
      h("span", { class: "step-label" }, label),
      h(
        "button",
        { class: "btn quiet icon", title: "Next build", disabled: step === null, onclick: () => go(step !== null && step < steps ? step + 1 : null) },
        icon("right"),
      ),
    );
  }
}
