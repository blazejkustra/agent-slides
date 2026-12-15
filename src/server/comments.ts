import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Comment } from "../core/comments.ts";
import type { Mention } from "../core/selection.ts";

export type CommentsEvent = { type: "comments"; comments: Comment[] };

export class Comments {
  private readonly file: string;
  private readonly emit: (event: CommentsEvent) => void;
  private list: Comment[];

  constructor(dataDir: string, emit: (event: CommentsEvent) => void) {
    this.file = path.join(dataDir, "comments.json");
    this.emit = emit;
    this.list = this.read();
  }

  private read(): Comment[] {
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8")) as { comments?: Comment[] };
      return Array.isArray(saved.comments) ? saved.comments : [];
    } catch {
      return [];
    }
  }

  private changed() {
    writeFileSync(this.file, JSON.stringify({ comments: this.list }, null, 1));
    this.emit(this.event());
  }

  event(): CommentsEvent {
    return { type: "comments", comments: this.list };
  }

  all(): Comment[] {
    return this.list;
  }

  add(text: string, targets: Mention[]): Comment {
    const comment: Comment = { id: randomBytes(3).toString("hex"), at: Date.now(), text, targets };
    this.list.push(comment);
    this.changed();
    return comment;
  }

  private find(id: string): Comment {
    const comment = this.list.find((candidate) => candidate.id === id);
    if (!comment) throw new Error(`No comment ${id}`);
    return comment;
  }

  resolve(id: string, by: "you" | "agent", reply?: string): Comment {
    const comment = this.find(id);
    comment.resolved = { at: Date.now(), by, ...(reply ? { reply: reply.slice(0, 500) } : {}) };
    this.changed();
    return comment;
  }

  reopen(id: string) {
    delete this.find(id).resolved;
    this.changed();
  }

  remove(id: string) {
    this.find(id);
    this.list = this.list.filter((comment) => comment.id !== id);
    this.changed();
  }
}
