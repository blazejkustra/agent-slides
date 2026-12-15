import "./styles/present.css";
import { SLUG } from "../brand.ts";
import { stepCount, visibleSlides, type Deck, type Slide } from "../core/deck.ts";
import { api, assetBase, deckIdFromPath, subscribe, type DeckSnapshot } from "./api.ts";
import { h } from "./dom.ts";
import { applyStep, fitText, fitToBox, playVideos, renderSlide, watchFit } from "./render.ts";
import { mediaSnapshot, presentChannel, type PresentMessage } from "./sync.ts";
import { keysTable, PRESENT_KEYS } from "./ui.ts";

const SWIPE_MIN_PX = 50;
const TAP_MAX_PX = 10;
const BACK_ZONE = 1 / 3;
const CURSOR_IDLE_MS = 2000;
const FADE_MS = 280;

class Presentation {
  private readonly id = deckIdFromPath();
  private readonly channel = presentChannel(this.id);
  private readonly host = h("div", { class: "slide-host present-stage" });
  private readonly help = h("div", { class: "present-help", hidden: true }, h("h2", {}, "Keys"), keysTable(PRESENT_KEYS));
  private readonly blackout = h("div", { class: "blackout", hidden: true });
  private deck: Deck = { title: "", theme: "paper", slides: [] };
  private slides: Slide[] = [];
  private index = 0;
  private step = 0;
  private renderedKey = "";
  private jumpBuffer = "";
  private touchStart: { x: number; y: number } | null = null;
  private presenter: Window | null = null;
  private readonly pausedWhileHidden = new Set<HTMLVideoElement>();

  async start() {
    const info = await api<DeckSnapshot>(`/api/decks/${encodeURIComponent(this.id)}`);
    document.body.append(this.host, this.blackout, this.help, this.hint());
    watchFit(this.host);
    const [number, step] = this.readHash();
    this.deck = info.deck;
    this.slides = visibleSlides(info.deck);
    this.go(number - 1, step, false);
    this.listen();
    subscribe(this.id, (event) => {
      if (event.type === "deck" && !event.errors.length) this.setDeck(event.deck);
    });
  }

  private hint() {
    const el = h(
      "div",
      { class: "present-hint" },
      "Press ",
      h("kbd", {}, "F"),
      " for fullscreen, ",
      h("kbd", {}, "S"),
      " for speaker notes, ",
      h("kbd", {}, "?"),
      " for all keys",
    );
    setTimeout(() => el.classList.add("is-gone"), 5000);
    return el;
  }

  private readHash(): [number, number] {
    const match = /^#\/(\d+)(?:\/(\d+))?/.exec(location.hash);
    return match ? [Number(match[1]), Number(match[2] ?? 0)] : [1, 0];
  }

  private setDeck(deck: Deck) {
    const currentId = this.slides[this.index]?.id;
    this.deck = deck;
    this.slides = visibleSlides(deck);
    const kept = this.slides.findIndex((slide) => slide.id === currentId);
    if (kept >= 0) this.index = kept;
    this.go(this.index, this.step, false);
  }

  private go(index: number, step: number, animate: boolean) {
    if (!this.slides.length) return;
    const nextIndex = Math.max(0, Math.min(index, this.slides.length - 1));
    const slide = this.slides[nextIndex];
    const steps = stepCount(slide);
    const nextStep = Math.max(0, Math.min(step, steps));
    const key = JSON.stringify([slide, this.deck.theme]);
    const changedSlide = key !== this.renderedKey || nextIndex !== this.index;
    this.index = nextIndex;
    this.step = nextStep;
    if (changedSlide) this.mount(slide, animate);
    else this.host.querySelector<HTMLElement>(".pd-slide:last-child")?.classList.toggle("no-motion", !animate);
    const current = this.host.querySelector<HTMLElement>(".pd-slide:last-child");
    if (current) applyStep(current, nextStep);
    this.renderedKey = key;
    history.replaceState(null, "", `#/${nextIndex + 1}${nextStep ? `/${nextStep}` : ""}`);
    this.broadcast();
  }

  private mount(slide: Slide, animate: boolean) {
    const el = renderSlide(slide, this.deck, { assetBase: assetBase(this.id), playVideo: true });
    if (!animate) el.classList.add("no-motion");
    const old = [...this.host.querySelectorAll<HTMLElement>(".pd-slide")];
    this.host.append(el);
    fitToBox(this.host, el);
    fitText(el);
    applyStep(el, 0);
    void el.offsetHeight;
    for (const previous of old) playVideos(previous, false);
    if (animate) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" }).finished.then(() => old.forEach((o) => o.remove()));
    } else {
      old.forEach((o) => o.remove());
    }
    playVideos(el, true);
  }

  private next() {
    const steps = stepCount(this.slides[this.index]);
    if (this.step < steps) this.go(this.index, this.step + 1, true);
    else if (this.index < this.slides.length - 1) this.go(this.index + 1, 0, true);
  }

  private prev() {
    if (this.step > 0) this.go(this.index, this.step - 1, true);
    else if (this.index > 0) this.go(this.index - 1, stepCount(this.slides[this.index - 1]), false);
  }

  private broadcast() {
    const slide = this.slides[this.index];
    if (!slide) return;
    this.channel.post({ type: "state", index: this.index, step: this.step, steps: stepCount(slide), total: this.slides.length, slideId: slide.id });
  }

  private broadcastMedia = () => this.channel.post({ type: "media", media: mediaSnapshot(this.currentEl() ?? document) });

  private currentEl() {
    return this.host.querySelector<HTMLElement>(".pd-slide:last-child");
  }

  private onMessage(message: PresentMessage) {
    if (message.type === "hello") {
      this.broadcast();
      this.broadcastMedia();
    }
    if (message.type !== "cmd") return;
    if (message.cmd === "next") this.next();
    if (message.cmd === "prev") this.prev();
    if (message.cmd === "first") this.go(0, 0, false);
    if (message.cmd === "last") this.go(this.slides.length - 1, 0, false);
    if (message.cmd === "goto" && message.number) this.go(message.number - 1, 0, false);
  }

  private toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }

  private openPresenter() {
    if (this.presenter && !this.presenter.closed) {
      this.presenter.focus();
      return;
    }
    this.presenter = window.open(`/presenter/${encodeURIComponent(this.id)}`, `${SLUG}-presenter-${this.id}`, "width=1280,height=800");
  }

  private onKey(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    if (/^[0-9]$/.test(key)) {
      this.jumpBuffer += key;
      return;
    }
    if (key === "Enter" && this.jumpBuffer) {
      this.go(Number(this.jumpBuffer) - 1, 0, false);
      this.jumpBuffer = "";
      return;
    }
    this.jumpBuffer = "";
    const actions: Record<string, () => void> = {
      ArrowRight: () => this.next(),
      ArrowDown: () => this.next(),
      PageDown: () => this.next(),
      " ": () => this.next(),
      Enter: () => this.next(),
      ArrowLeft: () => this.prev(),
      ArrowUp: () => this.prev(),
      PageUp: () => this.prev(),
      Backspace: () => this.prev(),
      Home: () => this.go(0, 0, false),
      End: () => this.go(this.slides.length - 1, 0, false),
      f: () => this.toggleFullscreen(),
      s: () => this.openPresenter(),
      b: () => (this.blackout.hidden = !this.blackout.hidden),
      "?": () => (this.help.hidden = !this.help.hidden),
      Escape: () => (this.help.hidden = true),
    };
    const action = actions[key.length === 1 ? key.toLowerCase() : key] ?? actions[key];
    if (!action) return;
    event.preventDefault();
    action();
  }

  private onClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (target.closest("a, button, .present-help")) return;
    if (event.clientX < innerWidth * 0.12 && this.index + this.step > 0) this.prev();
    else this.next();
  }

  private onTouchEnd(event: TouchEvent) {
    const start = this.touchStart;
    this.touchStart = null;
    if (!start || event.touches.length) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    event.preventDefault();
    if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? this.next() : this.prev();
    if (Math.hypot(dx, dy) > TAP_MAX_PX) return;
    if (touch.clientX < innerWidth * BACK_ZONE) this.prev();
    else this.next();
  }

  private hideIdleCursor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    addEventListener("mousemove", () => {
      document.body.classList.remove("hide-cursor");
      clearTimeout(timer);
      timer = setTimeout(() => document.body.classList.add("hide-cursor"), CURSOR_IDLE_MS);
    });
  }

  private resumePausedWhileHidden = () => {
    if (document.hidden) return;
    for (const video of this.pausedWhileHidden) {
      this.pausedWhileHidden.delete(video);
      if (video.paused && video.isConnected) video.play().catch(() => {});
    }
  };

  private keepVideosPlaying() {
    this.host.addEventListener("pause", (event) => document.hidden && this.pausedWhileHidden.add(event.target as HTMLVideoElement), true);
    document.addEventListener("visibilitychange", this.resumePausedWhileHidden);
    addEventListener("focus", this.resumePausedWhileHidden);
    setInterval(this.resumePausedWhileHidden, 1000);
  }

  private listen() {
    this.channel.listen((message) => this.onMessage(message));
    addEventListener("keydown", (event) => this.onKey(event));
    this.host.addEventListener("click", (event) => this.onClick(event));
    addEventListener(
      "touchstart",
      (event) => {
        const touch = event.touches[0];
        this.touchStart = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
      },
      { passive: true },
    );
    addEventListener("touchend", (event) => this.onTouchEnd(event), { passive: false });
    addEventListener("hashchange", () => {
      const [number, step] = this.readHash();
      if (number - 1 !== this.index || step !== this.step) this.go(number - 1, step, false);
    });
    for (const type of ["play", "pause", "seeked"]) this.host.addEventListener(type, this.broadcastMedia, true);
    setInterval(this.broadcastMedia, 1000);
    this.keepVideosPlaying();
    this.hideIdleCursor();
  }
}

new Presentation().start().catch((error: unknown) => {
  document.body.textContent = (error as Error).message;
});
