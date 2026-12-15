import { spokenSeconds, spokenWords } from "../../core/deck.ts";
import { debounce, formatClock, h } from "../dom.ts";
import type { EditorContext } from "./context.ts";

const SAVE_MS = 450;

export class NotesPane {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly textarea: HTMLTextAreaElement;
  private readonly stats: HTMLElement;
  private readonly planned: HTMLInputElement;
  private slideId = "";
  private readonly save = debounce(SAVE_MS, (slideId: string, notes: string) =>
    this.ctx.send([{ op: "set", slide: slideId, path: ["notes"], value: notes }], `${slideId}:notes`),
  );

  constructor(ctx: EditorContext) {
    this.ctx = ctx;
    this.textarea = h("textarea", {
      class: "notes-text",
      "aria-label": "Speaker notes",
      placeholder: "What you'll say on this slide. Start lines with - for bullets, write [click] where a build happens and [brackets] for stage directions.",
      spellcheck: "true",
    });
    this.stats = h("span", { class: "notes-stats" });
    this.planned = h("input", { class: "field planned", type: "number", min: "0", step: "5", "aria-label": "Planned seconds", placeholder: "-" });
    this.el = h(
      "section",
      { class: "notes-pane" },
      h(
        "header",
        {},
        h("h2", {}, "Speaker notes"),
        this.stats,
        h("span", { class: "spacer" }),
        h("label", { class: "planned-label" }, "Planned", this.planned, "s"),
      ),
      this.textarea,
    );
    this.textarea.addEventListener("input", () => {
      this.save(this.slideId, this.textarea.value);
      this.updateStats();
    });
    this.textarea.addEventListener("blur", () => this.save.flush());
    this.planned.addEventListener("change", () => {
      const seconds = Number(this.planned.value);
      this.ctx.send([{ op: "set", slide: this.slideId, path: ["time"], value: this.planned.value && seconds >= 0 ? seconds : null }]);
    });
    ctx.on("select", () => this.load(true));
    ctx.on("deck", () => this.load(false));
    this.load(true);
  }

  private load(switched: boolean) {
    const slide = this.ctx.current;
    if (switched) this.save.flush();
    this.slideId = slide?.id ?? "";
    const notes = slide?.notes ?? "";
    const typing = document.activeElement === this.textarea;
    if ((switched || !typing) && this.textarea.value !== notes) this.textarea.value = notes;
    this.textarea.disabled = !slide;
    if (document.activeElement !== this.planned) this.planned.value = slide?.time !== undefined ? String(slide.time) : "";
    this.updateStats();
  }

  private updateStats() {
    const words = spokenWords(this.textarea.value);
    this.stats.textContent = words ? `${words} words, about ${formatClock(spokenSeconds(this.textarea.value))} spoken` : "";
  }

  focus() {
    this.textarea.focus();
  }
}
