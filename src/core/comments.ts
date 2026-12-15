import { mentionLabel, readMentions, selectionLines, type Mention } from "./selection.ts";
import type { Deck } from "./deck.ts";

export type Comment = {
  id: string;
  at: number;
  text: string;
  targets: Mention[];
  resolved?: { at: number; by: "you" | "agent"; reply?: string };
};

export const MAX_COMMENT_CHARS = 2000;

export const openComments = (comments: ReadonlyArray<Comment>) => comments.filter((comment) => !comment.resolved);

export function commentLabel(deck: Deck, comment: Comment): string {
  const first = comment.targets[0];
  if (!first) return "The deck";
  const more = comment.targets.length > 1 ? ` and ${comment.targets.length - 1} more` : "";
  return `${mentionLabel(deck, first)}${more}`;
}

export function readComment(value: unknown): { text: string; targets: Mention[] } | undefined {
  const raw = value as { text?: unknown; targets?: unknown } | null;
  const text = String(raw?.text ?? "")
    .trim()
    .slice(0, MAX_COMMENT_CHARS);
  const targets = readMentions(raw?.targets);
  return text && targets.length ? { text, targets } : undefined;
}

export function commentLines(deck: Deck, comments: ReadonlyArray<Comment>): string[] {
  return openComments(comments).flatMap((comment) => [
    `- comment ${comment.id}: ${JSON.stringify(comment.text)}, left on:`,
    ...selectionLines(deck, comment.targets).map((line) => `  ${line}`),
  ]);
}
