import { LAYOUTS, LAYOUT_FIELDS, LAYOUT_NAMES, isVideo, stepCount, type Layout, type Slide } from "../../core/deck.ts";
import { inlineHtml } from "../../core/markdown.ts";
import type { Op } from "../../core/ops.ts";
import { debounce, h } from "../dom.ts";
import { applyStep, fitText, fitToBox, renderSlide, watchFit } from "../render.ts";
import { icon, toast } from "../ui.ts";
import type { EditorContext } from "./context.ts";
import { deleteSlide, duplicateSlide } from "./slideList.ts";

const SINGLE_LINE = new Set(["title", "subtitle", "number", "label", "author", "caption"]);
const BUILDABLE: ReadonlySet<Layout> = new Set(["bullets", "split", "number", "media", "statement"]);
const MEDIA_TYPES = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm,video/quicktime";
const SAVE_MS = 350;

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

const textOf = (el: HTMLElement) => el.innerText.replace(/\n$/, "");

export class Canvas {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly host: HTMLElement;
  private readonly toolbar: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private slideEl?: HTMLElement;
  private renderedKey = "";
  private stale = false;
  private readonly saveField = debounce(SAVE_MS, (el: HTMLElement) => this.commit(el));

  constructor(ctx: EditorContext) {
    this.ctx = ctx;
    this.host = h("div", { class: "slide-host canvas-stage" });
    this.toolbar = h("div", { class: "slide-toolbar" });
    this.fileInput = h("input", { type: "file", accept: MEDIA_TYPES, hidden: true, onchange: () => this.pickedFile() });
    this.el = h("section", { class: "canvas-pane", "aria-label": "Slide" }, this.toolbar, h("div", { class: "canvas-frame" }, this.host), this.fileInput);
    watchFit(this.host);
    this.host.addEventListener("focusin", (event) => this.startEdit(event.target as HTMLElement));
    this.host.addEventListener("focusout", (event) => this.endEdit(event));
    this.host.addEventListener("input", (event) => this.onInput(event.target as HTMLElement));
    this.host.addEventListener("keydown", (event) => this.onKey(event));
    this.host.addEventListener("paste", (event) => this.onPaste(event));
    this.host.addEventListener("click", (event) => this.onClick(event));
    this.el.addEventListener("dragover", (event) => this.onDragOver(event));
    this.el.addEventListener("dragleave", () => this.el.classList.remove("is-dropping"));
    this.el.addEventListener("drop", (event) => this.onDrop(event));
    ctx.on("deck", () => this.refresh());
    ctx.on("select", () => this.render());
    ctx.on("step", () => this.render());
    this.render();
  }

  private editing() {
    return this.host.contains(document.activeElement) && (document.activeElement as HTMLElement).dataset.field !== undefined;
  }

  private refresh() {
    if (this.editing()) {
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
      this.host.replaceChildren(h("p", { class: "canvas-empty" }, "No slides yet. Add one, or ask the agent to write the deck."));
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
    for (const field of slideEl.querySelectorAll<HTMLElement>("[data-field]")) {
      field.contentEditable = "plaintext-only";
      field.spellcheck = true;
    }
    this.slideEl = slideEl;
    this.host.replaceChildren(slideEl);
    fitToBox(this.host, slideEl);
    fitText(slideEl);
    for (const video of slideEl.querySelectorAll<HTMLVideoElement>("video[data-autoplay]")) video.play().catch(() => {});
  }

  private startEdit(el: HTMLElement) {
    const slide = this.ctx.current;
    if (!slide || el.dataset.field === undefined || el.dataset.editing) return;
    el.dataset.editing = "1";
    el.classList.remove("is-empty");
    if (el.dataset.field === "code") return;
    el.textContent = rawValue(slide, el);
    placeCaret(el, true);
  }

  private endEdit(event: FocusEvent) {
    const el = event.target as HTMLElement;
    if (el.dataset.field === undefined) return;
    this.saveField.flush();
    delete el.dataset.editing;
    const next = event.relatedTarget as HTMLElement | null;
    if (next && this.host.contains(next) && next.dataset.field !== undefined) {
      el.innerHTML = inlineHtml(textOf(el));
      return;
    }
    this.stale = true;
    requestAnimationFrame(() => this.render());
  }

  private onInput(el: HTMLElement) {
    if (el.dataset.field === undefined) return;
    this.saveField(el);
    if (this.slideEl) fitText(this.slideEl);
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

  private onKey(event: KeyboardEvent) {
    const el = event.target as HTMLElement;
    const field = el.dataset.field;
    if (field === undefined) return;
    if (event.key === "Escape") return el.blur();
    if (field === "bullets") return this.bulletKey(event, el);
    if (field === "code" && event.key === "Tab") {
      event.preventDefault();
      document.execCommand("insertText", false, "  ");
      return;
    }
    if (event.key === "Enter" && SINGLE_LINE.has(field)) {
      event.preventDefault();
      el.blur();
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
      placeCaret(previous, true);
    }
  }

  private insertBulletElement(after: HTMLElement, text: string) {
    const li = h("li", { "data-field": "bullets", "data-index": Number(after.dataset.index) + 1 });
    li.textContent = text;
    li.dataset.editing = "1";
    li.contentEditable = "plaintext-only";
    after.after(li);
    this.reindexBullets();
    return li;
  }

  private reindexBullets() {
    this.host.querySelectorAll<HTMLElement>(".pd-bullets li").forEach((li, i) => (li.dataset.index = String(i)));
  }

  private onPaste(event: ClipboardEvent) {
    const el = event.target as HTMLElement;
    if (el.dataset?.field === undefined) return;
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain") ?? "";
    document.execCommand("insertText", false, el.dataset.field === "code" ? text : text.replace(/\s*\n\s*/g, " "));
  }

  private onClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (target.closest(".pd-media-empty")) this.fileInput.click();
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
