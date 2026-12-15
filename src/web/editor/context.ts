import type { Deck, Slide } from "../../core/deck.ts";
import type { Op } from "../../core/ops.ts";
import { assetBase, deckApi, type AgentState, type DeckInfo, type DeckSnapshot, type Settings, type ShareState } from "../api.ts";
import { toast } from "../ui.ts";

type Listener = () => void;

export class EditorContext {
  readonly id: string;
  readonly api: ReturnType<typeof deckApi>;
  readonly assetBase: string;
  readonly dir: string;
  snapshot: DeckSnapshot;
  agent: AgentState;
  share: ShareState;
  settings: Settings;
  currentId: string;
  step: number | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(info: DeckInfo) {
    this.id = info.id;
    this.api = deckApi(info.id);
    this.assetBase = assetBase(info.id);
    this.dir = info.dir;
    this.snapshot = info;
    this.agent = info.agent;
    this.share = info.share;
    this.settings = info.settings;
    const fromHash = new URLSearchParams(location.hash.slice(1)).get("slide");
    this.currentId = info.deck.slides.find((slide) => slide.id === fromHash)?.id ?? info.deck.slides[0]?.id ?? "";
  }

  get deck(): Deck {
    return this.snapshot.deck;
  }

  get current(): Slide | undefined {
    return this.deck.slides.find((slide) => slide.id === this.currentId);
  }

  get currentIndex() {
    return this.deck.slides.findIndex((slide) => slide.id === this.currentId);
  }

  on(topic: "deck" | "select" | "agent" | "step", listener: Listener) {
    if (!this.listeners.has(topic)) this.listeners.set(topic, new Set());
    this.listeners.get(topic)?.add(listener);
  }

  emit(topic: "deck" | "select" | "agent" | "step") {
    for (const listener of this.listeners.get(topic) ?? []) listener();
  }

  setSnapshot(snapshot: DeckSnapshot) {
    const previousIndex = this.currentIndex;
    this.snapshot = snapshot;
    if (!this.current) {
      const slides = snapshot.deck.slides;
      this.currentId = slides[Math.min(Math.max(previousIndex, 0), slides.length - 1)]?.id ?? "";
      this.step = null;
      this.emit("select");
    }
    this.emit("deck");
  }

  setAgent(agent: AgentState) {
    this.agent = agent;
    this.emit("agent");
  }

  select(id: string) {
    if (id === this.currentId) return;
    this.currentId = id;
    this.step = null;
    history.replaceState(null, "", `#slide=${encodeURIComponent(id)}`);
    this.emit("select");
  }

  setStep(step: number | null) {
    this.step = step;
    this.emit("step");
  }

  async send(ops: Op[], key?: string) {
    try {
      await this.api.ops(ops, key);
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }
}
