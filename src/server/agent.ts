import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSdkMcpServer, query, tool, type CanUseTool, type HookCallback, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { parseDeck } from "../core/parse.ts";
import { commentLines } from "../core/comments.ts";
import { changedSlideCount, revertOps } from "../core/revert.ts";
import { mentionLabel, selectionLines, type Mention } from "../core/selection.ts";
import { AGENT_SYSTEM, turnPrompt } from "./agentPrompt.ts";
import { slidePictures } from "./export.ts";
import type { DeckStore } from "./store.ts";
import { BRAND, NAME, envName } from "../brand.ts";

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
  model?: string;
};

type Saved = { sessionId?: string; turns: Turn[]; lastHistoryN?: number };

export const AGENT_MODELS = [
  { id: "", name: "Default" },
  { id: "claude-opus-5-5", name: "Opus 5.5" },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5" },
];

const SECRET_PATH =
  /(^|\/)(\.ssh|\.aws|\.gnupg|\.config\/gh|\.kube|\.docker|\.netrc|\.npmrc|\.git-credentials|\.claude\.json|Keychains)(\/|$)|(^|\/)\.env(\.|$)/;
const READ_TOOLS = new Set(["Read", "Glob", "Grep"]);
const WRITE_TOOLS = new Set(["Edit", "Write"]);
const ownTool = (name: string) => `mcp__${BRAND.mcpServer}__${name}`;
const FREE_TOOLS = new Set(["WebSearch", "WebFetch", "TodoWrite", ownTool("look_at_slides"), ownTool("check_deck"), ownTool("resolve_comment")]);
const ERROR_CHARS = 400;

export function findClaude(): string | undefined {
  if (process.env[envName("CLAUDE")]) return process.env[envName("CLAUDE")];
  try {
    return execFileSync("which", ["claude"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function userAuthEnv(): Record<string, string> {
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude");
  try {
    const settings = JSON.parse(readFileSync(path.join(configDir, "settings.json"), "utf8")) as { env?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(settings.env ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

export function agentEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...userAuthEnv(), ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: `${BRAND.slug}/${BRAND.version}` };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

const expandHome = (file: string) => (file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file);

function toolPath(input: Record<string, unknown>): string {
  return expandHome(String(input.file_path ?? input.path ?? input.pattern ?? ""));
}

function realPath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realPath(parent), path.basename(file));
  }
}

export function permissionFor(dir: string, toolName: string, input: Record<string, unknown>): { allow: true } | { allow: false; message: string } {
  if (FREE_TOOLS.has(toolName)) return { allow: true };
  const deckDir = realPath(dir);
  const target = realPath(path.resolve(dir, toolPath(input)));
  if (READ_TOOLS.has(toolName)) {
    return SECRET_PATH.test(target) ? { allow: false, message: `${NAME} keeps private files (keys, tokens, .env) away from the agent.` } : { allow: true };
  }
  if (WRITE_TOOLS.has(toolName)) {
    const inside = target === deckDir || target.startsWith(deckDir + path.sep);
    const ownFiles = target.includes(`${path.sep}${BRAND.dataDir}${path.sep}`);
    if (inside && !ownFiles) return { allow: true };
    return { allow: false, message: "The agent can only change files inside this deck's folder (deck.yaml and assets/)." };
  }
  return { allow: false, message: `${NAME} gives the agent Read, Edit and Write for deck.yaml and the assets folder; ${toolName} is off.` };
}

function relative(deckDir: string, file: string) {
  const rel = path.relative(realPath(deckDir), realPath(path.resolve(deckDir, file)));
  return rel.startsWith("..") ? file.replace(os.homedir(), "~") : rel;
}

export function toolLabel(deckDir: string, name: string, input: Record<string, unknown>): string {
  const file = () => relative(deckDir, toolPath(input));
  if (name === "Read") return `Read ${file()}`;
  if (name === "Edit") return `Edited ${file()}`;
  if (name === "Write") return `Wrote ${file()}`;
  if (name === "Glob" || name === "Grep") return "Searched the files";
  if (name === "WebSearch") return `Searched the web for "${String(input.query ?? "")}"`;
  if (name === "WebFetch")
    return `Read ${
      String(input.url ?? "")
        .replace(/^https?:\/\/(www\.)?/, "")
        .split("?")[0]
    }`;
  if (name === "TodoWrite") return "Updated its plan";
  if (name === ownTool("look_at_slides")) return `Looked at slide ${(input.slides as number[] | undefined)?.join(", ") ?? ""}`;
  if (name === ownTool("check_deck")) return "Checked the deck";
  if (name === ownTool("resolve_comment")) return `Resolved a comment: ${String(input.reply ?? "")}`;
  return name;
}

function toolResultError(content: unknown): string {
  const text = Array.isArray(content)
    ? content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text) : "")).join(" ")
    : String(content ?? "");
  return text
    .replace(/<\/?tool_use_error>/g, "")
    .trim()
    .slice(0, ERROR_CHARS);
}

export class DeckAgent {
  private readonly store: DeckStore;
  private readonly baseUrl: () => string;
  private readonly file: string;
  private saved: Saved;
  private running?: { turn: Turn; abort: AbortController; streamed: Set<string>; liveText?: { kind: "text"; text: string } };

  constructor(store: DeckStore, baseUrl: () => string) {
    this.store = store;
    this.baseUrl = baseUrl;
    this.file = path.join(store.dataDir, "agent.json");
    this.saved = this.read();
    for (const turn of this.saved.turns) if (turn.status === "running") turn.status = "stopped";
    store.externalChange = () =>
      this.running
        ? { actor: "agent", label: `Agent: ${this.running.turn.prompt.slice(0, 80)}`, key: `turn:${this.running.turn.id}` }
        : { actor: "file", label: `Edited deck.yaml outside ${NAME}` };
  }

  private read(): Saved {
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Saved;
    } catch {
      return { turns: [] };
    }
  }

  private save() {
    writeFileSync(this.file, JSON.stringify(this.saved, null, 1));
  }

  state() {
    return { type: "agent" as const, running: Boolean(this.running), turns: this.saved.turns, available: Boolean(findClaude()), models: AGENT_MODELS };
  }

  private publish() {
    this.store.emit(this.state());
  }

  newChat() {
    if (this.running) throw new Error("Stop the agent before starting a new chat");
    this.saved = { turns: [], lastHistoryN: this.store.history.current()?.n };
    this.save();
    this.publish();
  }

  stop() {
    this.running?.abort.abort();
  }

  private manualEditsSinceLastTurn(): string[] {
    const since = this.saved.lastHistoryN ?? Infinity;
    const { entries, cursor } = this.store.history.list();
    return entries
      .slice(0, cursor + 1)
      .filter((entry) => entry.n > since && entry.actor !== "agent")
      .map((entry) => entry.label)
      .slice(-20);
  }

  private turnsDir() {
    const dir = path.join(this.store.dataDir, "turns");
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  send(prompt: string, options: { slideId?: string; model?: string; mentions?: Mention[] }) {
    if (this.running) throw new Error("The agent is still working on your last message");
    if (this.store.errors.length) throw new Error(`deck.yaml has an error the agent can't see past yet: ${this.store.errors[0].message}`);
    const deck = this.store.deck;
    const mentions = options.mentions ?? [];
    const turn: Turn = {
      id: randomUUID().slice(0, 8),
      prompt,
      at: Date.now(),
      status: "running",
      items: [],
      model: options.model || undefined,
      ...(mentions.length ? { mentions: mentions.map((mention) => mentionLabel(deck, mention)) } : {}),
    };
    writeFileSync(path.join(this.turnsDir(), `${turn.id}-before.yaml`), this.store.text);
    const slides = this.store.deck.slides;
    const index = slides.findIndex((slide) => slide.id === options.slideId);
    const text = turnPrompt(prompt, {
      slideNumber: index >= 0 ? index + 1 : undefined,
      slideId: options.slideId,
      slideCount: slides.length,
      manualEdits: this.manualEditsSinceLastTurn(),
      selection: selectionLines(deck, mentions),
      comments: commentLines(deck, this.store.comments.all()),
    });
    this.saved.lastHistoryN = this.store.history.current()?.n;
    this.saved.turns.push(turn);
    this.running = { turn, abort: new AbortController(), streamed: new Set() };
    this.save();
    this.publish();
    this.run(text, options.model).catch(() => {});
  }

  private canUseTool: CanUseTool = async (toolName, input) => {
    const decision = permissionFor(this.store.dir, toolName, input);
    return decision.allow ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: decision.message };
  };

  private checkAfterEdit: HookCallback = async () => {
    this.store.reload();
    if (!this.store.errors.length) return {};
    const problem = this.store.errors[0];
    return {
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: `deck.yaml no longer parses${problem.line ? ` (line ${problem.line})` : ""}: ${problem.message}. Fix it now; the user still sees the last good version.`,
      },
    };
  };

  private tools() {
    const store = this.store;
    const baseUrl = this.baseUrl;
    return createSdkMcpServer({
      name: BRAND.mcpServer,
      version: BRAND.version,
      tools: [
        tool(
          "look_at_slides",
          "Render slides as images, exactly as the audience will see them (all builds shown). Slide numbers start at 1.",
          { slides: z.array(z.number().int().min(1)).min(1).max(6) },
          async ({ slides }) => {
            store.reload();
            const valid = slides.filter((n) => n <= store.deck.slides.length);
            if (!valid.length) return { content: [{ type: "text", text: `The deck has ${store.deck.slides.length} slides.` }], isError: true };
            const pictures = await slidePictures(baseUrl(), store, valid);
            return { content: pictures.map((png) => ({ type: "image" as const, data: png.toString("base64"), mimeType: "image/png" })) };
          },
        ),
        tool(
          "resolve_comment",
          "Mark one of the user's comments as dealt with, with a one line reply saying what you did.",
          { id: z.string(), reply: z.string().min(1).max(300) },
          async ({ id, reply }) => {
            try {
              store.comments.resolve(id, "agent", reply);
              return { content: [{ type: "text", text: `Comment ${id} is resolved.` }] };
            } catch (error) {
              return { content: [{ type: "text", text: (error as Error).message }], isError: true };
            }
          },
        ),
        tool("check_deck", "Check that deck.yaml parses and list any problems.", {}, async () => {
          const result = parseDeck(readFileSync(store.file, "utf8"));
          if (!result.ok) return { content: [{ type: "text", text: result.errors.map((e) => `line ${e.line ?? "?"}: ${e.message}`).join("\n") }] };
          const warnings = result.warnings.map((w) => w.message).join("\n");
          return { content: [{ type: "text", text: `deck.yaml is valid: ${result.deck.slides.length} slides.${warnings ? `\nWarnings:\n${warnings}` : ""}` }] };
        }),
      ],
    });
  }

  private async run(text: string, model?: string) {
    const running = this.running;
    if (!running) return;
    try {
      const messages = query({
        prompt: text,
        options: {
          cwd: this.store.dir,
          resume: this.saved.sessionId,
          model: model || undefined,
          pathToClaudeCodeExecutable: findClaude(),
          env: agentEnv(),
          settingSources: [],
          systemPrompt: { type: "preset", preset: "claude_code", append: AGENT_SYSTEM },
          tools: ["Read", "Edit", "Write", "Glob", "Grep", "WebSearch", "WebFetch", "TodoWrite"],
          permissionMode: "default",
          canUseTool: this.canUseTool,
          includePartialMessages: true,
          mcpServers: { [BRAND.mcpServer]: this.tools() },
          hooks: { PostToolUse: [{ matcher: "Edit|Write", hooks: [this.checkAfterEdit] }] },
          abortController: running.abort,
        },
      });
      for await (const message of messages) this.handle(message);
      if (running.turn.status === "running") running.turn.status = "done";
    } catch (error) {
      const stopped = running.abort.signal.aborted;
      running.turn.status = stopped ? "stopped" : "error";
      if (!stopped) running.turn.error = error instanceof Error ? error.message : String(error);
    }
    this.finish(running.turn);
  }

  private finish(turn: Turn) {
    this.store.reload();
    this.store.fixMissingIds({ actor: "agent", label: `Agent: ${turn.prompt.slice(0, 80)}`, key: `turn:${turn.id}` });
    writeFileSync(path.join(this.turnsDir(), `${turn.id}-after.yaml`), this.store.text);
    const before = parseDeck(readFileSync(path.join(this.turnsDir(), `${turn.id}-before.yaml`), "utf8"));
    if (before.ok) turn.changed = changedSlideCount(before.deck, this.store.deck);
    this.running = undefined;
    this.save();
    this.publish();
  }

  private handle(message: SDKMessage) {
    const running = this.running;
    if (!running) return;
    const { turn } = running;
    if (message.type === "system" && message.subtype === "init") {
      this.saved.sessionId = message.session_id;
      return;
    }
    if ("parent_tool_use_id" in message && message.parent_tool_use_id) return;
    if (message.type === "stream_event") return this.handleStream(message.event);
    if (message.type === "assistant") {
      if (message.error) turn.error = `Claude Code reported: ${message.error.replace(/_/g, " ")}`;
      for (const block of message.message.content) {
        if (block.type === "tool_use")
          turn.items.push({ kind: "tool", id: block.id, label: toolLabel(this.store.dir, block.name, block.input as Record<string, unknown>) });
        if (block.type === "text" && !running.streamed.has(message.message.id)) turn.items.push({ kind: "text", text: block.text });
      }
      running.liveText = undefined;
      this.publish();
      return;
    }
    if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== "tool_result" || !block.is_error) continue;
        const item = turn.items.find((candidate) => candidate.kind === "tool" && candidate.id === block.tool_use_id);
        if (item?.kind === "tool") item.error = toolResultError(block.content);
      }
      this.publish();
      return;
    }
    if (message.type === "result") {
      turn.cost = message.total_cost_usd;
      if (message.subtype !== "success") {
        turn.status = "error";
        turn.error = message.errors?.join("; ") || "The agent stopped with an error";
      } else if (message.is_error) {
        turn.status = "error";
        turn.error = turn.error ?? message.result;
      }
    }
  }

  private streamMessageId = "";

  private handleStream(event: Extract<SDKMessage, { type: "stream_event" }>["event"]) {
    const running = this.running;
    if (!running) return;
    if (event.type === "message_start") this.streamMessageId = event.message.id;
    if (event.type === "content_block_start" && event.content_block.type === "text") {
      running.streamed.add(this.streamMessageId);
      running.liveText = { kind: "text", text: "" };
      running.turn.items.push(running.liveText);
    }
    if (event.type === "content_block_delta" && event.delta.type === "text_delta" && running.liveText) {
      running.liveText.text += event.delta.text;
      this.publish();
    }
  }

  revert(turnId: string) {
    if (this.running) throw new Error("Wait for the agent to finish first");
    const turn = this.saved.turns.find((candidate) => candidate.id === turnId);
    if (!turn) throw new Error("That turn is gone");
    const before = parseDeck(readFileSync(path.join(this.turnsDir(), `${turn.id}-before.yaml`), "utf8"));
    const after = parseDeck(readFileSync(path.join(this.turnsDir(), `${turn.id}-after.yaml`), "utf8"));
    if (!before.ok || !after.ok) throw new Error("This turn's snapshots can't be read");
    const ops = revertOps(before.deck, after.deck, this.store.deck);
    if (ops.length) this.store.apply(ops, { actor: "you", label: `Undid agent turn: ${turn.prompt.slice(0, 60)}` });
    turn.reverted = true;
    this.save();
    this.publish();
  }
}
