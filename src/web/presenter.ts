import "./styles/present.css";
import { SLUG, settingKey } from "../brand.ts";
import { visibleSlides, type Deck, type Slide } from "../core/deck.ts";
import { notesHtml } from "../core/markdown.ts";
import { api, assetBase, deckIdFromPath, subscribe, type DeckSnapshot } from "./api.ts";
import { applyAppearance, formatClock, h, readSetting, writeSetting } from "./dom.ts";
import { applyStep, fitText, fitToBox, renderSlide, watchFit } from "./render.ts";
import { followMedia, presentChannel, type PresentMessage } from "./sync.ts";
import { icon, keysTable } from "./ui.ts";

type State = Extract<PresentMessage, { type: "state" }>;

const NOTES_FONT = { key: settingKey("notesFont"), min: 14, max: 40, step: 2, initial: 22 };
const WAIT_FOR_AUDIENCE_MS = 1200;
const DRIFT_SLACK_S = 15;

const PRESENTER_KEYS: [string, string][] = [
  ["Right, Space", "Next build or slide"],
  ["Left", "Back"],
  ["Number, then Enter", "Jump to that slide"],
  ["T", "Start or pause the timer"],
  ["[ and ]", "Smaller or larger notes"],
  ["?", "Show or hide these keys"],
];

class Presenter {
  private readonly id = deckIdFromPath();
  private readonly channel = presentChannel(this.id);
  private deck: Deck = { title: "", theme: "paper", slides: [] };
  private slides: Slide[] = [];
  private state: State | null = null;
  private timer = { running: false, startedAt: 0, elapsed: 0 };
  private notesFont = Number(readSetting(NOTES_FONT.key)) || NOTES_FONT.initial;
  private jumpBuffer = "";
  private readonly current = h("div", { class: "slide-host p-current" });
  private readonly next = h("div", { class: "slide-host p-next" });
  private readonly nextLabel = h("span", { class: "p-label" });
  private readonly notes = h("div", { class: "p-notes-text" });
  private readonly elapsed = h("span", { class: "p-big" }, "0:00");
  private readonly clock = h("span", { class: "p-big" });
  private readonly position = h("span", { class: "p-position" });
  private readonly build = h("span", { class: "p-build" });
  private readonly drift = h("span", { class: "p-drift" });
  private readonly toggle = h("button", { class: "btn", onclick: () => this.toggleTimer() }, "Start");
  private readonly waiting = h("div", { class: "p-waiting", hidden: true });
  private readonly help = h("div", { class: "present-help", hidden: true }, h("h2", {}, "Keys"), keysTable(PRESENTER_KEYS));

  async start() {
    applyAppearance();
    const info = await api<DeckSnapshot>(`/api/decks/${encodeURIComponent(this.id)}`);
    this.setDeck(info.deck);
    this.layout();
    this.setNotesFont(this.notesFont);
    this.channel.listen((message) => this.onMessage(message));
    this.channel.post({ type: "hello" });
    setTimeout(() => this.checkAudience(), WAIT_FOR_AUDIENCE_MS);
    subscribe(this.id, (event) => {
      if (event.type === "deck" && !event.errors.length) {
        this.setDeck(event.deck);
        if (this.state) this.render(this.state);
      }
    });
    addEventListener("keydown", (event) => this.onKey(event));
    setInterval(() => this.tick(), 500);
    this.tick();
  }

  private layout() {
    document.title = `Presenter: ${this.deck.title}`;
    watchFit(this.current);
    watchFit(this.next);
    document.body.className = "presenter";
    document.body.append(
      h(
        "div",
        { class: "p-grid" },
        h("section", { class: "p-main" }, this.current),
        h(
          "section",
          { class: "p-side" },
          h("div", { class: "p-next-wrap" }, this.nextLabel, this.next),
          h("div", { class: "p-times" }, h("div", {}, this.elapsed, h("small", {}, "elapsed")), h("div", {}, this.clock, h("small", {}, "clock"))),
          this.drift,
          h(
            "div",
            { class: "p-controls" },
            this.toggle,
            h("button", { class: "btn", onclick: () => this.resetTimer() }, "Reset"),
            h("button", { class: "btn", onclick: () => this.send("prev") }, icon("left"), "Back"),
            h("button", { class: "btn primary", onclick: () => this.send("next") }, "Next", icon("right")),
          ),
          h("div", { class: "p-meta" }, this.position, this.build),
        ),
        h(
          "section",
          { class: "p-notes" },
          h(
            "div",
            { class: "p-notes-bar" },
            h("span", {}, "Notes"),
            h("button", { class: "btn quiet small", title: "Smaller notes ([)", onclick: () => this.setNotesFont(this.notesFont - NOTES_FONT.step) }, "A-"),
            h("button", { class: "btn quiet small", title: "Larger notes (])", onclick: () => this.setNotesFont(this.notesFont + NOTES_FONT.step) }, "A+"),
          ),
          this.notes,
        ),
      ),
      this.waiting,
      this.help,
    );
  }

  private setDeck(deck: Deck) {
    this.deck = deck;
    this.slides = visibleSlides(deck);
  }

  private checkAudience() {
    if (this.state) return;
    this.waiting.hidden = false;
    this.waiting.replaceChildren(
      h("p", {}, "The audience window is closed."),
      h("button", { class: "btn primary", onclick: () => this.openAudience() }, "Open the audience window"),
    );
  }

  private openAudience() {
    window.open(`/present/${encodeURIComponent(this.id)}#/1`, `${SLUG}-present`);
    this.waiting.hidden = true;
  }

  private send(cmd: "next" | "prev" | "goto", number?: number) {
    this.channel.post({ type: "cmd", cmd, number });
  }

  private onMessage(message: PresentMessage) {
    if (message.type === "state") {
      this.waiting.hidden = true;
      const leavingFirst = this.state?.index === 0 && message.index === 1;
      if (leavingFirst && !this.timer.running && !this.timer.elapsed) this.startTimer();
      this.state = message;
      this.render(message);
    }
    if (message.type === "media") followMedia(this.current, message.media);
  }

  private show(host: HTMLElement, slide: Slide | undefined, step: number) {
    if (!slide) {
      host.replaceChildren(h("div", { class: "p-end" }, "End of the talk"));
      return;
    }
    const el = renderSlide(slide, this.deck, { assetBase: assetBase(this.id), playVideo: host === this.current });
    el.classList.add("no-motion");
    for (const video of el.querySelectorAll("video")) video.muted = true;
    host.replaceChildren(el);
    fitToBox(host, el);
    fitText(el);
    applyStep(el, step);
  }

  private render(state: State) {
    const slide = this.slides[state.index];
    this.show(this.current, slide, state.step);
    const nextIsBuild = state.step < state.steps;
    const nextSlide = nextIsBuild ? slide : this.slides[state.index + 1];
    this.show(this.next, nextSlide, nextIsBuild ? state.step + 1 : 0);
    this.nextLabel.textContent = nextIsBuild ? "Next build" : nextSlide ? "Next slide" : "Last slide";
    this.position.textContent = `Slide ${state.index + 1} of ${state.total}`;
    this.build.textContent = state.steps ? `build ${state.step} of ${state.steps}` : "";
    this.notes.innerHTML = slide?.notes ? notesHtml(slide.notes) : '<p class="p-no-notes">No notes for this slide.</p>';
    this.tick();
  }

  private plannedStart(index: number) {
    return this.slides.slice(0, index).reduce((sum, slide) => sum + (slide.time ?? 0), 0);
  }

  private elapsedSeconds() {
    return (this.timer.elapsed + (this.timer.running ? Date.now() - this.timer.startedAt : 0)) / 1000;
  }

  private tick() {
    this.clock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const elapsed = this.elapsedSeconds();
    this.elapsed.textContent = formatClock(elapsed);
    const planned = this.slides.some((slide) => slide.time);
    if (!planned || !this.state || (!this.timer.running && !this.timer.elapsed)) {
      this.drift.textContent = planned ? "Planned times are set: the timer shows if you're ahead or behind" : "";
      return;
    }
    const drift = elapsed - this.plannedStart(this.state.index);
    this.drift.textContent =
      drift > DRIFT_SLACK_S ? `${formatClock(drift)} behind plan` : drift < -DRIFT_SLACK_S ? `${formatClock(-drift)} ahead of plan` : "On time";
    this.drift.dataset.tone = drift > DRIFT_SLACK_S ? "behind" : "fine";
  }

  private startTimer() {
    this.timer.startedAt = Date.now();
    this.timer.running = true;
    this.toggle.textContent = "Pause";
  }

  private pauseTimer() {
    this.timer.elapsed += Date.now() - this.timer.startedAt;
    this.timer.running = false;
    this.toggle.textContent = "Start";
  }

  private toggleTimer() {
    if (this.timer.running) this.pauseTimer();
    else this.startTimer();
    this.tick();
  }

  private resetTimer() {
    this.timer = { running: false, startedAt: 0, elapsed: 0 };
    this.toggle.textContent = "Start";
    this.tick();
  }

  private setNotesFont(size: number) {
    this.notesFont = Math.min(NOTES_FONT.max, Math.max(NOTES_FONT.min, size));
    this.notes.style.fontSize = `${this.notesFont}px`;
    writeSetting(NOTES_FONT.key, String(this.notesFont));
  }

  private onKey(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    if (/^[0-9]$/.test(key)) {
      this.jumpBuffer += key;
      return;
    }
    if (key === "Enter" && this.jumpBuffer) {
      this.send("goto", Number(this.jumpBuffer));
      this.jumpBuffer = "";
      return;
    }
    this.jumpBuffer = "";
    const actions: Record<string, () => void> = {
      ArrowRight: () => this.send("next"),
      ArrowDown: () => this.send("next"),
      PageDown: () => this.send("next"),
      " ": () => this.send("next"),
      ArrowLeft: () => this.send("prev"),
      ArrowUp: () => this.send("prev"),
      PageUp: () => this.send("prev"),
      t: () => this.toggleTimer(),
      "[": () => this.setNotesFont(this.notesFont - NOTES_FONT.step),
      "]": () => this.setNotesFont(this.notesFont + NOTES_FONT.step),
      "?": () => (this.help.hidden = !this.help.hidden),
      Escape: () => (this.help.hidden = true),
    };
    const action = actions[key.length === 1 ? key.toLowerCase() : key] ?? actions[key];
    if (!action) return;
    event.preventDefault();
    action();
  }
}

new Presenter().start().catch((error: unknown) => {
  document.body.textContent = (error as Error).message;
});
