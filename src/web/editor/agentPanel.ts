import { NAME, settingKey } from "../../brand.ts";
import { inlineHtml } from "../../core/markdown.ts";
import type { AgentItem, Turn } from "../api.ts";
import { h, readSetting, writeSetting } from "../dom.ts";
import { icon, toast } from "../ui.ts";
import type { EditorContext } from "./context.ts";

const SUGGESTIONS = [
  "Tighten this slide and move the details into the notes",
  "Write speaker notes for every slide that has none",
  "Add a slide after this one that sums up the main point",
];

function paragraphs(text: string) {
  return text
    .split(/\n{2,}/)
    .map((para) => `<p>${inlineHtml(para.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function itemView(item: AgentItem) {
  if (item.kind === "text") return item.text.trim() ? h("div", { class: "agent-text", html: paragraphs(item.text) }) : null;
  return h(
    "div",
    { class: `agent-step${item.error ? " has-error" : ""}` },
    h("span", { class: "dot" }),
    h("span", {}, item.label),
    item.error ? h("small", {}, item.error) : null,
  );
}

export class AgentPanel {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly log: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly sendButton: HTMLButtonElement;
  private readonly model: HTMLSelectElement;

  constructor(ctx: EditorContext) {
    this.ctx = ctx;
    this.log = h("div", { class: "agent-log", "aria-live": "polite" });
    this.input = h("textarea", {
      class: "agent-input",
      rows: "3",
      placeholder: "Ask for a change. Enter sends, Shift+Enter adds a line.",
      "aria-label": "Message the agent",
    });
    this.sendButton = h("button", { class: "btn primary", onclick: () => this.submit() });
    this.model = h("select", { class: "field model", "aria-label": "Model", onchange: () => writeSetting(settingKey("model"), this.model.value) });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        this.submit();
      }
    });
    this.el = h(
      "aside",
      { class: "agent-pane", "aria-label": "Agent" },
      h(
        "header",
        {},
        h("h2", {}, "Agent"),
        this.model,
        h("button", { class: "btn quiet", title: "Start a new conversation", onclick: () => this.newChat() }, "New chat"),
      ),
      this.log,
      h(
        "div",
        { class: "composer" },
        this.input,
        h("div", { class: "composer-row" }, h("span", { class: "composer-hint" }, "Runs your Claude Code with its own sign-in"), this.sendButton),
      ),
    );
    ctx.on("agent", () => this.render());
    this.render();
  }

  private renderModels() {
    if (this.model.options.length) return;
    const saved = readSetting(settingKey("model")) ?? "";
    for (const option of this.ctx.agent.models) this.model.append(h("option", { value: option.id, selected: option.id === saved }, option.name));
  }

  private emptyState() {
    if (!this.ctx.agent.available) {
      return h(
        "div",
        { class: "agent-empty" },
        h("b", {}, "Install Claude Code to use the agent"),
        h(
          "p",
          {},
          `${NAME}'s agent runs your own Claude Code. Install it with `,
          h("code", {}, "npm install -g @anthropic-ai/claude-code"),
          ", run ",
          h("code", {}, "claude"),
          ` once to sign in, then restart ${NAME}.`,
        ),
      );
    }
    return h(
      "div",
      { class: "agent-empty" },
      h("p", {}, "Tell the agent what to change. It edits this deck's slides and speaker notes, and you see each change as it lands."),
      h("div", { class: "suggestions" }, ...SUGGESTIONS.map((text) => h("button", { class: "chip", onclick: () => this.prefill(text) }, text))),
    );
  }

  private prefill(text: string) {
    this.input.value = text;
    this.input.focus();
  }

  private turnFooter(turn: Turn) {
    if (turn.status === "running") return h("div", { class: "turn-foot working" }, h("span", { class: "spinner" }), "Working");
    const parts: (HTMLElement | string)[] = [];
    if (turn.status === "stopped") parts.push(h("span", {}, "Stopped"));
    if (turn.changed) parts.push(h("span", {}, `Changed ${turn.changed} slide${turn.changed === 1 ? "" : "s"}`));
    if (turn.changed && !turn.reverted) parts.push(h("button", { class: "btn quiet small", onclick: () => this.revert(turn) }, "Undo these changes"));
    if (turn.reverted) parts.push(h("span", {}, "Undone"));
    return parts.length ? h("div", { class: "turn-foot" }, ...parts) : null;
  }

  private turnView(turn: Turn) {
    return h(
      "article",
      { class: `turn status-${turn.status}` },
      h("div", { class: "turn-prompt" }, turn.prompt),
      ...turn.items.map(itemView),
      turn.error ? h("div", { class: "turn-error" }, turn.error) : null,
      this.turnFooter(turn),
    );
  }

  render() {
    this.renderModels();
    const { turns, running, available } = this.ctx.agent;
    const nearBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 80;
    this.log.replaceChildren(...(turns.length ? turns.map((turn) => this.turnView(turn)) : [this.emptyState()]));
    if (nearBottom || running) this.log.scrollTop = this.log.scrollHeight;
    this.sendButton.replaceChildren(running ? icon("stop") : icon("send"), running ? "Stop" : "Send");
    this.sendButton.classList.toggle("primary", !running);
    this.sendButton.disabled = !available;
    this.input.disabled = !available;
  }

  private async submit() {
    if (this.ctx.agent.running) {
      await this.ctx.api.stop();
      return;
    }
    const prompt = this.input.value.trim();
    if (!prompt) return;
    try {
      await this.ctx.api.ask(prompt, this.ctx.currentId, this.model.value);
      this.input.value = "";
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  private async revert(turn: Turn) {
    try {
      await this.ctx.api.revertTurn(turn.id);
      toast("Undid the agent's changes from that turn. Edits made since then were kept.");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  private async newChat() {
    try {
      await this.ctx.api.newChat();
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  focus() {
    this.input.focus();
  }
}
