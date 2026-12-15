import { NAME } from "../brand.ts";
import type { Comment } from "../core/comments.ts";
import type { Deck } from "../core/deck.ts";
import type { Op } from "../core/ops.ts";
import type { DeckProblem } from "../core/parse.ts";
import type { Mention } from "../core/selection.ts";

export type DeckSnapshot = {
  type: "deck";
  rev: number;
  deck: Deck;
  warnings: DeckProblem[];
  errors: DeckProblem[];
  actor: "you" | "agent" | "file";
  label: string;
  canUndo: boolean;
  canRedo: boolean;
};

export type AgentItem = { kind: "text"; text: string } | { kind: "tool"; id: string; label: string; error?: string };
export type Turn = {
  id: string;
  prompt: string;
  mentions?: string[];
  at: number;
  status: "running" | "done" | "error" | "stopped";
  items: AgentItem[];
  error?: string;
  changed?: number;
  reverted?: boolean;
  cost?: number;
};
export type AgentState = { type: "agent"; running: boolean; turns: Turn[]; available: boolean; models: { id: string; name: string }[] };
export type ShareState = { hash: string; url?: string; publishedAt?: number; includeNotes: boolean };
export type Settings = { shareDomain?: string; cloudflareAccountId?: string };
export type CommentsState = { type: "comments"; comments: Comment[] };
export type DeckInfo = DeckSnapshot & { id: string; dir: string; agent: AgentState; share: ShareState; settings: Settings; comments: Comment[] };

export type ServerEvent = DeckSnapshot | AgentState | CommentsState | { type: "share"; line: string };

export async function api<T = unknown>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(
    url,
    body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  const reply = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(reply.error ?? `${NAME} answered ${res.status}`);
  return reply;
}

export const deckApi = (id: string) => {
  const base = `/api/decks/${encodeURIComponent(id)}`;
  return {
    info: () => api<DeckInfo>(base),
    ops: (ops: Op[], key?: string) => api(`${base}/ops`, { ops, key }),
    undo: () => api(`${base}/undo`, {}),
    redo: () => api(`${base}/redo`, {}),
    history: () => api<{ cursor: number; entries: { n: number; at: number; actor: string; label: string }[] }>(`${base}/history`),
    restore: (n: number) => api(`${base}/history/${n}/restore`, {}),
    ask: (prompt: string, slideId: string | undefined, model: string, mentions: Mention[]) => api(`${base}/agent`, { prompt, slideId, model, mentions }),
    comment: (text: string, targets: Mention[]) => api<Comment>(`${base}/comments`, { text, targets }),
    commentAction: (id: string, action: "resolve" | "reopen" | "delete") => api(`${base}/comments/${encodeURIComponent(id)}/${action}`, {}),
    stop: () => api(`${base}/agent/stop`, {}),
    newChat: () => api(`${base}/agent/new`, {}),
    revertTurn: (turn: string) => api(`${base}/agent/turns/${turn}/revert`, {}),
    exportPdf: (kind: "slides" | "handout") => api<{ file: string; url: string }>(`${base}/export`, { kind }),
    buildShare: (includeNotes: boolean) => api<{ url: string }>(`${base}/share/build`, { includeNotes }),
    publish: (includeNotes: boolean) => api<ShareState>(`${base}/share`, { includeNotes }),
    async upload(file: File): Promise<string> {
      const res = await fetch(`${base}/assets?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
      const reply = (await res.json()) as { path?: string; error?: string };
      if (!res.ok || !reply.path) throw new Error(reply.error ?? "Upload failed");
      return reply.path;
    },
  };
};

export function subscribe(id: string, onEvent: (event: ServerEvent) => void, onStatus?: (connected: boolean) => void) {
  const source = new EventSource(`/api/decks/${encodeURIComponent(id)}/events`);
  source.onmessage = (message) => onEvent(JSON.parse(message.data) as ServerEvent);
  source.onopen = () => onStatus?.(true);
  source.onerror = () => onStatus?.(false);
  return () => source.close();
}

export const deckIdFromPath = () => decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] ?? "");
export const assetBase = (id: string) => `/decks/${encodeURIComponent(id)}/`;
