import type { Comment } from "../../core/comments.ts";
import { LAYOUT_FIELDS, type Deck, type Slide } from "../../core/deck.ts";
import type { Op } from "../../core/ops.ts";
import { elementText, sameRef, type Box, type ElementRef, type Mention } from "../../core/selection.ts";
import { assetBase, deckApi, type AgentState, type DeckInfo, type DeckSnapshot, type Settings, type ShareState } from "../api.ts";
import { toast } from "../ui.ts";

type Listener = () => void;
type Topic = "deck" | "select" | "agent" | "step" | "selection" | "comments" | "compose";

export type NotesRange = { start: number; end: number; text: string };
export type Selection = { elements: ElementRef[]; area?: { box: Box; elements: ElementRef[] }; notes?: NotesRange };

const EMPTY: Selection = { elements: [] };

export class EditorContext {
  readonly id: string;
  readonly api: ReturnType<typeof deckApi>;
  readonly assetBase: string;
  readonly dir: string;
  snapshot: DeckSnapshot;
  agent: AgentState;
  share: ShareState;
  settings: Settings;
  comments: Comment[];
  currentId: string;
  step: number | null = null;
  selection: Selection = EMPTY;
  private readonly listeners = new Map<Topic, Set<Listener>>();

  constructor(info: DeckInfo) {
    this.id = info.id;
    this.api = deckApi(info.id);
    this.assetBase = assetBase(info.id);
    this.dir = info.dir;
    this.snapshot = info;
    this.agent = info.agent;
    this.share = info.share;
    this.settings = info.settings;
    this.comments = info.comments ?? [];
    this.currentId = this.slideInHash() ?? info.deck.slides[0]?.id ?? "";
  }

  slideInHash() {
    const id = new URLSearchParams(location.hash.slice(1)).get("slide");
    return this.deck.slides.find((slide) => slide.id === id)?.id;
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

  on(topic: Topic, listener: Listener) {
    if (!this.listeners.has(topic)) this.listeners.set(topic, new Set());
    this.listeners.get(topic)?.add(listener);
  }

  emit(topic: Topic) {
    for (const listener of this.listeners.get(topic) ?? []) listener();
  }

  setSnapshot(snapshot: DeckSnapshot) {
    const previousIndex = this.currentIndex;
    this.snapshot = snapshot;
    if (!this.current) {
      const slides = snapshot.deck.slides;
      this.currentId = slides[Math.min(Math.max(previousIndex, 0), slides.length - 1)]?.id ?? "";
      this.step = null;
      this.selection = EMPTY;
      this.emit("select");
    }
    this.emit("deck");
    this.pruneSelection();
  }

  setAgent(agent: AgentState) {
    this.agent = agent;
    this.emit("agent");
  }

  setComments(comments: Comment[]) {
    this.comments = comments;
    this.emit("comments");
  }

  select(id: string) {
    if (id === this.currentId) return;
    this.currentId = id;
    this.step = null;
    this.selection = EMPTY;
    history.replaceState(null, "", `#slide=${encodeURIComponent(id)}`);
    this.emit("select");
    this.emit("selection");
  }

  setStep(step: number | null) {
    this.step = step;
    this.emit("step");
  }

  setSelection(next: Partial<Selection>) {
    this.selection = { ...this.selection, ...next };
    this.emit("selection");
  }

  selectElements(elements: ElementRef[]) {
    this.setSelection({ elements, area: undefined });
  }

  toggleElement(ref: ElementRef) {
    const has = this.isSelected(ref);
    this.selectElements(has ? this.selection.elements.filter((candidate) => !sameRef(candidate, ref)) : [...this.selection.elements, ref]);
  }

  clearSlideSelection() {
    if (!this.selection.elements.length && !this.selection.area) return;
    this.setSelection({ elements: [], area: undefined });
  }

  isSelected(ref: ElementRef) {
    return this.selection.elements.some((candidate) => sameRef(candidate, ref));
  }

  private pruneSelection() {
    const slide = this.current;
    const valid = (ref: ElementRef) =>
      ref.slide === slide?.id &&
      LAYOUT_FIELDS[slide.layout].includes(ref.field) &&
      (ref.field !== "bullets" || (ref.index ?? 0) < Math.max(1, slide.bullets?.length ?? 0));
    const elements = this.selection.elements.filter(valid);
    if (elements.length !== this.selection.elements.length) this.setSelection({ elements });
  }

  mentions(): Mention[] {
    const slide = this.current;
    if (!slide) return [];
    const { elements, area, notes } = this.selection;
    const mentions: Mention[] = elements.map((ref) => ({ kind: "element", ...ref, text: elementText(slide, ref) ?? "" }));
    if (area) mentions.push({ kind: "area", slide: slide.id, box: area.box, elements: area.elements });
    if (notes) mentions.push({ kind: "notes", slide: slide.id, ...notes });
    return mentions;
  }

  dropMention(index: number) {
    const { elements, area } = this.selection;
    if (index < elements.length) return this.selectElements(elements.filter((_, i) => i !== index));
    if (area && index === elements.length) return this.setSelection({ area: undefined });
    this.setSelection({ notes: undefined });
  }

  compose() {
    this.emit("compose");
  }

  async send(ops: Op[], key?: string) {
    try {
      await this.api.ops(ops, key);
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }
}
