import { mkdirSync, readFileSync, renameSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import path from "node:path";
import { newId, type Deck } from "../core/deck.ts";
import { applyOps, assignMissingIds, type Op } from "../core/ops.ts";
import { parseDeck, type DeckProblem } from "../core/parse.ts";
import { Comments, type CommentsEvent } from "./comments.ts";
import { History, type Actor, type RecordMeta } from "./history.ts";
import { BRAND, NAME } from "../brand.ts";

export const DECK_FILE = "deck.yaml";

function writeAtomically(file: string, text: string) {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  writeFileSync(temp, text);
  renameSync(temp, file);
}

export type DeckEvent =
  | { type: "deck"; rev: number; deck: Deck; warnings: DeckProblem[]; errors: DeckProblem[]; actor: Actor; label: string; canUndo: boolean; canRedo: boolean }
  | CommentsEvent
  | { type: "agent"; [key: string]: unknown }
  | { type: "share"; [key: string]: unknown };

type Listener = (event: DeckEvent) => void;

export type ExternalChange = { actor: Actor; label: string; key?: string };

const WATCH_MS = 250;

export class DeckStore {
  readonly id: string;
  readonly dir: string;
  readonly file: string;
  readonly dataDir: string;
  readonly history: History;
  readonly comments: Comments;
  text = "";
  deck: Deck = { title: "", theme: "paper", slides: [] };
  rev = 0;
  warnings: DeckProblem[] = [];
  errors: DeckProblem[] = [];
  private lastActor: Actor = "file";
  private lastLabel = "Opened";
  private readonly listeners = new Set<Listener>();
  externalChange: () => ExternalChange = () => ({ actor: "file", label: `Edited deck.yaml outside ${NAME}` });

  constructor(id: string, dir: string) {
    this.id = id;
    this.dir = dir;
    this.file = path.join(dir, DECK_FILE);
    this.dataDir = path.join(dir, BRAND.dataDir);
    mkdirSync(this.dataDir, { recursive: true });
    this.history = new History(this.dataDir);
    this.comments = new Comments(this.dataDir, (event) => this.emit(event));
    this.load(readFileSync(this.file, "utf8"), { actor: "file", label: "Opened" });
    watchFile(this.file, { interval: WATCH_MS }, () => this.reload());
  }

  close() {
    unwatchFile(this.file);
    this.listeners.clear();
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: DeckEvent) {
    for (const listener of this.listeners) listener(event);
  }

  snapshot(): Extract<DeckEvent, { type: "deck" }> {
    return {
      type: "deck",
      rev: this.rev,
      deck: this.deck,
      warnings: this.warnings,
      errors: this.errors,
      actor: this.lastActor,
      label: this.lastLabel,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
    };
  }

  private load(text: string, meta: RecordMeta): boolean {
    const result = parseDeck(text);
    this.text = text;
    if (!result.ok) {
      this.errors = result.errors;
      this.emit(this.snapshot());
      return false;
    }
    this.errors = [];
    this.deck = result.deck;
    this.warnings = result.warnings;
    this.rev += 1;
    this.lastActor = meta.actor;
    this.lastLabel = meta.label;
    if (this.history.currentText() !== text) this.history.record(text, meta);
    this.emit(this.snapshot());
    return true;
  }

  reload() {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch {
      return;
    }
    if (text === this.text) return;
    this.load(text, this.externalChange());
  }

  private write(text: string, meta: RecordMeta) {
    writeAtomically(this.file, text);
    this.load(text, meta);
  }

  apply(ops: ReadonlyArray<Op>, meta: RecordMeta) {
    const result = parseDeck(this.text);
    if (!result.ok) throw new Error(`deck.yaml has an error, fix it first: ${result.errors[0].message}`);
    applyOps(result.doc, ops);
    this.write(String(result.doc), meta);
  }

  fixMissingIds(meta: RecordMeta) {
    const result = parseDeck(this.text);
    if (!result.ok || !result.missingIds.length) return;
    const taken = new Set(result.deck.slides.map((slide) => slide.id));
    const ids = new Map(result.missingIds.map((index) => [index, newId(taken)]));
    assignMissingIds(result.doc, ids);
    this.write(String(result.doc), meta);
  }

  undo() {
    const step = this.history.undo();
    if (step) this.restoreText(step.text, { actor: "you", label: `Undid: ${step.undone.label}` });
  }

  redo() {
    const step = this.history.redo();
    if (step) this.restoreText(step.text, { actor: "you", label: `Redid: ${step.redone.label}` });
  }

  restoreVersion(n: number) {
    this.write(this.history.textOf(n), { actor: "you", label: "Restored an earlier version" });
  }

  private restoreText(text: string, meta: RecordMeta) {
    writeAtomically(this.file, text);
    const result = parseDeck(text);
    this.text = text;
    if (result.ok) {
      this.deck = result.deck;
      this.warnings = result.warnings;
      this.errors = [];
    }
    this.rev += 1;
    this.lastActor = meta.actor;
    this.lastLabel = meta.label;
    this.emit(this.snapshot());
  }
}
