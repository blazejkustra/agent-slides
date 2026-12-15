import "../styles/app.css";
import { NAME, SLUG, settingKey } from "../../brand.ts";
import { THEMES } from "../../core/deck.ts";
import { api, deckIdFromPath, subscribe, type DeckInfo, type ServerEvent } from "../api.ts";
import { applyAppearance, h, isTyping, readSetting, writeSetting } from "../dom.ts";
import { icon, menuButton, openDialog, toast, welcomeDialog } from "../ui.ts";
import { AgentPanel } from "./agentPanel.ts";
import { Canvas } from "./canvas.ts";
import { EditorContext } from "./context.ts";
import { appendShareLog, exportPdf, showHistory, showShare } from "./dialogs.ts";
import { NotesPane } from "./notes.ts";
import { SlideList } from "./slideList.ts";

const THEME_NAMES: Record<string, string> = { paper: "Paper", night: "Night", signal: "Signal" };
const APPEARANCES = ["system", "light", "dark"] as const;

function presentUrl(ctx: EditorContext, fromHere: boolean) {
  const visible = ctx.deck.slides.filter((slide) => !slide.hidden);
  const position = Math.max(
    0,
    visible.findIndex((slide) => slide.id === ctx.currentId),
  );
  return `/present/${encodeURIComponent(ctx.id)}#/${fromHere ? position + 1 : 1}`;
}

function cycleAppearance(button: HTMLButtonElement) {
  const current = readSetting(settingKey("appearance")) ?? "system";
  const next = APPEARANCES[(APPEARANCES.indexOf(current as (typeof APPEARANCES)[number]) + 1) % APPEARANCES.length];
  writeSetting(settingKey("appearance"), next);
  applyAppearance();
  button.title = `Appearance: ${next}`;
  toast(`Appearance: ${next}`, "info", 1500);
}

class TopBar {
  readonly el: HTMLElement;
  private readonly ctx: EditorContext;
  private readonly title: HTMLInputElement;
  private readonly status: HTMLElement;
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;
  private readonly theme: HTMLSelectElement;

  constructor(ctx: EditorContext) {
    this.ctx = ctx;
    this.title = h("input", { class: "deck-title", "aria-label": "Deck title" });
    this.title.addEventListener("change", () => ctx.send([{ op: "set", path: ["title"], value: this.title.value.trim() || "Untitled deck" }]));
    this.title.addEventListener("keydown", (event) => event.key === "Enter" && this.title.blur());
    this.status = h("span", { class: "save-status", role: "status" });
    this.undo = h("button", { class: "btn quiet icon", title: "Undo (Cmd+Z)", onclick: () => ctx.api.undo() }, icon("undo"));
    this.redo = h("button", { class: "btn quiet icon", title: "Redo (Shift+Cmd+Z)", onclick: () => ctx.api.redo() }, icon("redo"));
    this.theme = h("select", { class: "field", "aria-label": "Theme", onchange: () => ctx.send([{ op: "set", path: ["theme"], value: this.theme.value }]) });
    for (const theme of THEMES) this.theme.append(h("option", { value: theme }, THEME_NAMES[theme]));
    const exportMenu = menuButton(h("button", { class: "btn" }, icon("download"), "Export"), () => [
      { label: "Slides (PDF)", hint: "One slide per page, every build shown", action: () => exportPdf(ctx, "slides") },
      { label: "Slides with notes (PDF)", hint: "A handout: each slide with its speaker notes", action: () => exportPdf(ctx, "handout") },
    ]);
    const presentMenu = menuButton(h("button", { class: "btn primary" }, icon("play"), "Present"), () => [
      { label: "From the start", hint: "Then press F for fullscreen, S for notes", action: () => window.open(presentUrl(ctx, false), `${SLUG}-present`) },
      { label: "From this slide", action: () => window.open(presentUrl(ctx, true), `${SLUG}-present`) },
    ]);
    const appearance = h("button", { class: "btn quiet icon", title: "Appearance", onclick: () => cycleAppearance(appearance) }, icon("sun"));
    this.el = h(
      "header",
      { class: "topbar" },
      h("a", { class: "brand", href: "/", title: "All decks" }, NAME),
      this.title,
      this.status,
      h("span", { class: "spacer" }),
      this.undo,
      this.redo,
      h("button", { class: "btn quiet icon", title: "History", onclick: () => showHistory(ctx) }, icon("history")),
      this.theme,
      exportMenu,
      h("button", { class: "btn", onclick: () => showShare(ctx) }, icon("share"), "Share"),
      presentMenu,
      h("button", { class: "btn quiet icon", title: `How ${NAME} works`, onclick: () => openDialog(welcomeDialog) }, icon("help")),
      appearance,
    );
    ctx.on("deck", () => this.render());
    ctx.on("agent", () => this.render());
    this.render();
  }

  render() {
    const { snapshot, agent } = this.ctx;
    if (document.activeElement !== this.title) this.title.value = snapshot.deck.title;
    this.theme.value = snapshot.deck.theme;
    this.undo.disabled = !snapshot.canUndo;
    this.redo.disabled = !snapshot.canRedo;
    this.status.textContent = agent.running ? "Agent is editing" : snapshot.label;
    this.status.classList.toggle("is-agent", agent.running);
    document.title = `${snapshot.deck.title} - ${NAME}`;
  }
}

function errorBanner(ctx: EditorContext) {
  const banner = h("div", { class: "error-banner", role: "alert", hidden: true });
  const render = () => {
    const problem = ctx.snapshot.errors[0];
    banner.hidden = !problem;
    if (problem)
      banner.textContent = `deck.yaml has an error${problem.line ? ` on line ${problem.line}` : ""}: ${problem.message}. Showing the last version that worked; fix the file or press Undo.`;
  };
  ctx.on("deck", render);
  render();
  return banner;
}

function shortcuts(ctx: EditorContext) {
  document.addEventListener("keydown", (event) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "z" && !isTyping(event.target)) {
      event.preventDefault();
      if (event.shiftKey) ctx.api.redo();
      else ctx.api.undo();
      return;
    }
    if (isTyping(event.target) || mod || event.altKey) return;
    if (event.key === "/") {
      event.preventDefault();
      ctx.compose();
      return;
    }
    const index = ctx.currentIndex;
    const slides = ctx.deck.slides;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") ctx.select(slides[Math.min(index + 1, slides.length - 1)]?.id ?? ctx.currentId);
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") ctx.select(slides[Math.max(index - 1, 0)]?.id ?? ctx.currentId);
  });
  window.addEventListener("hashchange", () => {
    const id = ctx.slideInHash();
    if (id) ctx.select(id);
  });
}

function handleEvent(ctx: EditorContext, event: ServerEvent) {
  if (event.type === "deck") ctx.setSnapshot(event);
  if (event.type === "agent") ctx.setAgent(event);
  if (event.type === "comments") ctx.setComments(event.comments);
  if (event.type === "share") appendShareLog(event.line);
}

async function start() {
  applyAppearance();
  const id = deckIdFromPath();
  const ctx = new EditorContext(await api<DeckInfo>(`/api/decks/${encodeURIComponent(id)}`));
  const canvas = new Canvas(ctx);
  const notes = new NotesPane(ctx);
  const agent = new AgentPanel(ctx);
  const app = document.getElementById("app") as HTMLElement;
  app.replaceChildren(
    h(
      "div",
      { class: "editor" },
      new TopBar(ctx).el,
      errorBanner(ctx),
      h("div", { class: "workspace" }, new SlideList(ctx).el, h("main", { class: "center" }, canvas.el, notes.el), agent.el),
    ),
  );
  canvas.render();
  shortcuts(ctx);
  subscribe(id, (event) => handleEvent(ctx, event));
  if (!readSetting(settingKey("welcomed"))) openDialog(welcomeDialog, () => writeSetting(settingKey("welcomed"), "1"));
}

start().catch((error: unknown) => toast((error as Error).message, "error", 10_000));
