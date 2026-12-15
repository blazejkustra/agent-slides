import { spokenSeconds, spokenWords } from "../../core/deck.ts";
import { openComments } from "../../core/comments.ts";
import { debounce, formatClock, h } from "../dom.ts";
import { icon, toast } from "../ui.ts";
import { commentForm } from "./commentForm.ts";
import type { EditorContext } from "./context.ts";

const SAVE_MS = 450;

export class NotesPane {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly textarea: HTMLTextAreaElement;
  private readonly stats: HTMLElement;
  private readonly planned: HTMLInputElement;
  private readonly commentButton: HTMLButtonElement;
  private readonly commentCount: HTMLElement;
  private readonly formSlot: HTMLElement;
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
    this.commentButton = h(
      "button",
      { class: "btn quiet small", hidden: true, title: "Comment on the selected notes for the agent", onclick: () => this.openComment() },
      icon("comment"),
      "Comment",
    );
    this.commentCount = h("span", { class: "notes-comments", hidden: true });
    this.formSlot = h("div", { class: "notes-comment-slot" });
    this.el = h(
      "section",
      { class: "notes-pane" },
      h(
        "header",
        {},
        h("h2", {}, "Speaker notes"),
        this.stats,
        this.commentCount,
        h("span", { class: "spacer" }),
        this.commentButton,
        h("label", { class: "planned-label" }, "Planned", this.planned, "s"),
      ),
      this.formSlot,
      this.textarea,
    );
    for (const type of ["select", "mouseup", "keyup"]) this.textarea.addEventListener(type, () => this.trackSelection());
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
    ctx.on("selection", () => this.renderSelection());
    ctx.on("comments", () => this.renderComments());
    ctx.on("deck", () => this.load(false));
    this.load(true);
    this.renderComments();
  }

  private trackSelection() {
    const { selectionStart: start, selectionEnd: end, value } = this.textarea;
    const current = this.ctx.selection.notes;
    if (start === end) {
      if (current) this.ctx.setSelection({ notes: undefined });
      return;
    }
    if (current?.start === start && current.end === end) return;
    this.ctx.setSelection({ notes: { start, end, text: value.slice(start, end) } });
  }

  private renderSelection() {
    this.commentButton.hidden = !this.ctx.selection.notes;
    if (!this.ctx.selection.notes) this.formSlot.replaceChildren();
  }

  private renderComments() {
    const count = openComments(this.ctx.comments).filter((comment) => comment.targets.some((t) => t.kind === "notes" && t.slide === this.slideId)).length;
    this.commentCount.hidden = !count;
    this.commentCount.textContent = `${count} comment${count === 1 ? "" : "s"} on these notes`;
  }

  private openComment() {
    const notes = this.ctx.selection.notes;
    if (!notes) return;
    const close = () => this.formSlot.replaceChildren();
    const submit = async (text: string) => {
      try {
        await this.ctx.api.comment(text, [{ kind: "notes", slide: this.slideId, ...notes }]);
        close();
        toast("Comment added. The agent sees it with your next message.");
      } catch (error) {
        toast((error as Error).message, "error");
      }
    };
    this.formSlot.replaceChildren(commentForm(submit, close));
    this.formSlot.querySelector("textarea")?.focus();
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
    this.renderComments();
  }

  private updateStats() {
    const words = spokenWords(this.textarea.value);
    this.stats.textContent = words ? `${words} words, about ${formatClock(spokenSeconds(this.textarea.value))} spoken` : "";
  }

  focus() {
    this.textarea.focus();
  }
}
