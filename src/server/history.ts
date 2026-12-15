import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export type Actor = "you" | "agent" | "file";

export type HistoryEntry = { n: number; at: number; actor: Actor; label: string; key?: string };

type Index = { next: number; cursor: number; entries: HistoryEntry[] };

export type RecordMeta = { actor: Actor; label: string; key?: string };

const MAX_ENTRIES = 300;
const COALESCE_MS = 4000;

export class History {
  private readonly dir: string;
  private index: Index;

  constructor(podiumDir: string) {
    this.dir = path.join(podiumDir, "history");
    mkdirSync(this.dir, { recursive: true });
    this.index = this.readIndex();
  }

  private readIndex(): Index {
    try {
      const index = JSON.parse(readFileSync(path.join(this.dir, "index.json"), "utf8")) as Index;
      if (Array.isArray(index.entries) && index.entries.every((entry) => existsSync(this.file(entry.n)))) return index;
    } catch {}
    return { next: 1, cursor: -1, entries: [] };
  }

  private file(n: number) {
    return path.join(this.dir, `${n}.yaml`);
  }

  private save() {
    writeFileSync(path.join(this.dir, "index.json"), JSON.stringify(this.index, null, 1));
  }

  private dropAfterCursor() {
    for (const entry of this.index.entries.splice(this.index.cursor + 1)) rmSync(this.file(entry.n), { force: true });
  }

  private trim() {
    while (this.index.entries.length > MAX_ENTRIES) {
      const [oldest] = this.index.entries.splice(0, 1);
      rmSync(this.file(oldest.n), { force: true });
      this.index.cursor -= 1;
    }
  }

  private coalesces(meta: RecordMeta): HistoryEntry | undefined {
    const last = this.index.entries[this.index.cursor];
    if (!last || !meta.key || last.key !== meta.key || this.index.cursor !== this.index.entries.length - 1) return undefined;
    if (meta.key.startsWith("turn:") || Date.now() - last.at < COALESCE_MS) return last;
    return undefined;
  }

  record(text: string, meta: RecordMeta): HistoryEntry {
    this.dropAfterCursor();
    const merged = this.coalesces(meta);
    if (merged) {
      merged.at = Date.now();
      writeFileSync(this.file(merged.n), text);
      this.save();
      return merged;
    }
    const entry: HistoryEntry = { n: this.index.next, at: Date.now(), ...meta };
    this.index.next += 1;
    writeFileSync(this.file(entry.n), text);
    this.index.entries.push(entry);
    this.index.cursor = this.index.entries.length - 1;
    this.trim();
    this.save();
    return entry;
  }

  current(): HistoryEntry | undefined {
    return this.index.entries[this.index.cursor];
  }

  textOf(n: number): string {
    return readFileSync(this.file(n), "utf8");
  }

  currentText(): string | undefined {
    const entry = this.current();
    return entry ? this.textOf(entry.n) : undefined;
  }

  get canUndo() {
    return this.index.cursor > 0;
  }

  get canRedo() {
    return this.index.cursor < this.index.entries.length - 1;
  }

  undo(): { text: string; undone: HistoryEntry } | undefined {
    if (!this.canUndo) return undefined;
    const undone = this.index.entries[this.index.cursor];
    this.index.cursor -= 1;
    this.save();
    return { text: this.textOf(this.index.entries[this.index.cursor].n), undone };
  }

  redo(): { text: string; redone: HistoryEntry } | undefined {
    if (!this.canRedo) return undefined;
    this.index.cursor += 1;
    this.save();
    const redone = this.index.entries[this.index.cursor];
    return { text: this.textOf(redone.n), redone };
  }

  list() {
    return { cursor: this.index.cursor, entries: this.index.entries };
  }
}
