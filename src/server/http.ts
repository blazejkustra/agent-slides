import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import type { Op } from "../core/ops.ts";
import { readComment } from "../core/comments.ts";
import { opLabel } from "../core/ops.ts";
import { readMentions } from "../core/selection.ts";
import { DeckAgent } from "./agent.ts";
import { exportPdf, type PdfKind } from "./export.ts";
import { importHtmlDeck } from "./import.ts";
import type { Library } from "./library.ts";
import { readSettings, writeSettings } from "./settings.ts";
import { buildShare, publish, shareState, WEB_DIST } from "./share.ts";
import type { DeckEvent, DeckStore } from "./store.ts";
import { BRAND, NAME } from "../brand.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".pdf": "application/pdf",
  ".yaml": "text/yaml; charset=utf-8",
};

const PAGES: Record<string, string> = { edit: "editor.html", present: "present.html", presenter: "presenter.html", print: "print.html" };
const MAX_JSON = 2 * 1024 * 1024;
const MAX_UPLOAD = 300 * 1024 * 1024;
const UPLOAD_NAME = /^[\w][\w .()-]*\.(png|jpe?g|gif|webp|avif|svg|mp4|m4v|mov|webm)$/i;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Request = http.IncomingMessage & { params: string[]; url: string };
type Handler = (req: Request, res: http.ServerResponse) => Promise<void> | void;
type Route = { method: string; pattern: RegExp; handler: Handler };

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string) {
  if (!existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, "Not found");
  const size = statSync(file).size;
  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" });
  createReadStream(file).pipe(res);
}

function within(root: string, rel: string): string {
  const file = path.resolve(root, decodeURIComponent(rel));
  if (file !== root && !file.startsWith(root + path.sep)) throw new HttpError(403, "Outside the folder");
  return file;
}

async function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, "Too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const body = await readBody(req, MAX_JSON);
  try {
    return (body.length ? JSON.parse(body.toString("utf8")) : {}) as T;
  } catch {
    throw new HttpError(400, "Expected JSON");
  }
}

function freeAssetName(dir: string, name: string) {
  const ext = path.extname(name);
  const stem = path.basename(name, ext).replace(/\s+/g, "-");
  let candidate = `${stem}${ext}`;
  for (let n = 2; existsSync(path.join(dir, candidate)); n += 1) candidate = `${stem}-${n}${ext}`;
  return candidate;
}

function labelFor(store: DeckStore, ops: Op[]): string {
  const first = ops[0];
  const slideId = first && "slide" in first ? first.slide : undefined;
  const number = slideId ? store.deck.slides.findIndex((slide) => slide.id === slideId) + 1 : 0;
  const base = first ? opLabel(first) : "Edited";
  return number > 0 && first.op !== "insertSlide" ? `${base} on slide ${number}` : base;
}

export class AppServer {
  private readonly library: Library;
  private readonly agents = new Map<string, DeckAgent>();
  private readonly routes: Route[] = [];
  readonly server: http.Server;
  port = 0;

  constructor(library: Library) {
    this.library = library;
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.defineRoutes();
  }

  get baseUrl() {
    return `http://127.0.0.1:${this.port}`;
  }

  listen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "127.0.0.1", () => {
        const address = this.server.address();
        this.port = typeof address === "object" && address ? address.port : port;
        resolve(this.port);
      });
    });
  }

  close() {
    for (const agent of this.agents.values()) agent.stop();
    this.library.closeAll();
    this.server.closeAllConnections();
    this.server.close();
  }

  private store(id: string) {
    try {
      return this.library.open(id);
    } catch (error) {
      throw new HttpError(404, (error as Error).message);
    }
  }

  agent(id: string): DeckAgent {
    const store = this.store(id);
    let agent = this.agents.get(id);
    if (!agent) {
      agent = new DeckAgent(store, () => this.baseUrl);
      this.agents.set(id, agent);
    }
    return agent;
  }

  private on(method: string, pattern: string, handler: Handler) {
    const source = pattern.replace(/:\w+/g, "([^/]+)").replace(/\*$/, "(.*)");
    this.routes.push({ method, pattern: new RegExp(`^${source}$`), handler });
  }

  private trusted(req: http.IncomingMessage) {
    const host = req.headers.host ?? "";
    const allowed = [`127.0.0.1:${this.port}`, `localhost:${this.port}`];
    if (!allowed.includes(host)) return false;
    const origin = req.headers.origin;
    return !origin || allowed.some((h) => origin === `http://${h}`);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      if (!this.trusted(req)) throw new HttpError(403, `${NAME} only answers on its own local address`);
      const url = new URL(req.url ?? "/", this.baseUrl);
      const route = this.routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
      if (!route) throw new HttpError(404, "Not found");
      const params = (route.pattern.exec(url.pathname) ?? []).slice(1).map(decodeURIComponent);
      await route.handler(Object.assign(req, { params, url: url.pathname + url.search }), res);
    } catch (error) {
      if (res.headersSent) return res.end();
      const status = error instanceof HttpError ? error.status : 500;
      sendJson(res, status, { error: (error as Error).message });
    }
  }

  private subscribe(req: Request, res: http.ServerResponse) {
    const store = this.store(req.params[0]);
    const agent = this.agent(req.params[0]);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    const send = (event: DeckEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    send(store.snapshot());
    send(agent.state());
    send(store.comments.event());
    const unsubscribe = store.subscribe(send);
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    req.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
  }

  private defineRoutes() {
    this.on("GET", "/", (req, res) => sendFile(req, res, path.join(WEB_DIST, "home.html")));
    this.on("GET", "/static/*", (req, res) => sendFile(req, res, within(WEB_DIST, req.params[0])));
    this.on("GET", "/decks/:id/*", (req, res) => {
      const store = this.store(req.params[0]);
      if (req.params[1].split("/")[0] === BRAND.dataDir) throw new HttpError(403, "Private");
      sendFile(req, res, within(store.dir, req.params[1]));
    });
    this.on("GET", "/shared/:id/*", (req, res) => {
      const store = this.store(req.params[0]);
      sendFile(req, res, within(path.join(store.dataDir, "share", "site"), req.params[1] || "index.html"));
    });

    this.on("GET", "/api/decks", (_req, res) => sendJson(res, 200, { home: this.library.home, decks: this.library.list() }));
    this.on("POST", "/api/decks", async (req, res) => {
      const body = await readJson<{ title?: string; from?: string }>(req);
      const title = (body.title ?? "").trim() || "Untitled talk";
      const id = body.from === "sample" ? this.library.createFromSample(title) : this.library.createBlank(title);
      sendJson(res, 200, { id });
    });
    this.on("POST", "/api/import", async (req, res) => {
      const body = await readJson<{ path?: string }>(req);
      const file = path.resolve(String(body.path ?? "").replace(/^~(?=\/)/, process.env.HOME ?? "~"));
      const html = existsSync(file) && statSync(file).isDirectory() ? path.join(file, "index.html") : file;
      if (!existsSync(html)) throw new HttpError(400, `No HTML deck at ${html}`);
      const id = this.library.freeId(path.basename(path.dirname(html)));
      importHtmlDeck(html, path.join(this.library.home, id));
      sendJson(res, 200, { id });
    });
    this.on("GET", "/api/decks/:id", (req, res) => {
      const store = this.store(req.params[0]);
      sendJson(res, 200, {
        id: store.id,
        dir: store.dir,
        ...store.snapshot(),
        agent: this.agent(store.id).state(),
        comments: store.comments.all(),
        share: shareState(store),
        settings: readSettings(),
      });
    });
    this.on("GET", "/api/decks/:id/events", (req, res) => this.subscribe(req, res));
    this.on("POST", "/api/decks/:id/ops", async (req, res) => {
      const store = this.store(req.params[0]);
      const body = await readJson<{ ops: Op[]; key?: string }>(req);
      if (!Array.isArray(body.ops) || !body.ops.length) throw new HttpError(400, "Expected ops");
      try {
        store.apply(body.ops, { actor: "you", label: labelFor(store, body.ops), key: body.key });
      } catch (error) {
        throw new HttpError(409, (error as Error).message);
      }
      sendJson(res, 200, { rev: store.rev });
    });
    this.on("POST", "/api/decks/:id/undo", (req, res) => {
      this.store(req.params[0]).undo();
      sendJson(res, 200, {});
    });
    this.on("POST", "/api/decks/:id/redo", (req, res) => {
      this.store(req.params[0]).redo();
      sendJson(res, 200, {});
    });
    this.on("GET", "/api/decks/:id/history", (req, res) => sendJson(res, 200, this.store(req.params[0]).history.list()));
    this.on("POST", "/api/decks/:id/history/:n/restore", (req, res) => {
      this.store(req.params[0]).restoreVersion(Number(req.params[1]));
      sendJson(res, 200, {});
    });
    this.on("POST", "/api/decks/:id/assets", async (req, res) => {
      const store = this.store(req.params[0]);
      const name = new URL(req.url, this.baseUrl).searchParams.get("name") ?? "";
      if (!UPLOAD_NAME.test(name)) throw new HttpError(400, "Images (png, jpg, gif, webp, svg) and videos (mp4, mov, webm) only");
      const body = await readBody(req, MAX_UPLOAD);
      const dir = path.join(store.dir, "assets");
      mkdirSync(dir, { recursive: true });
      const file = freeAssetName(dir, name);
      writeFileSync(path.join(dir, file), body);
      sendJson(res, 200, { path: `assets/${file}` });
    });

    this.on("POST", "/api/decks/:id/agent", async (req, res) => {
      const body = await readJson<{ prompt?: string; slideId?: string; model?: string; mentions?: unknown }>(req);
      const prompt = String(body.prompt ?? "").trim();
      if (!prompt) throw new HttpError(400, "Write a message first");
      try {
        this.agent(req.params[0]).send(prompt, { slideId: body.slideId, model: body.model, mentions: readMentions(body.mentions) });
      } catch (error) {
        throw new HttpError(409, (error as Error).message);
      }
      sendJson(res, 200, {});
    });
    this.on("POST", "/api/decks/:id/agent/stop", (req, res) => {
      this.agent(req.params[0]).stop();
      sendJson(res, 200, {});
    });
    this.on("POST", "/api/decks/:id/agent/new", (req, res) => {
      this.agent(req.params[0]).newChat();
      sendJson(res, 200, {});
    });
    this.on("POST", "/api/decks/:id/agent/turns/:turn/revert", (req, res) => {
      this.agent(req.params[0]).revert(req.params[1]);
      sendJson(res, 200, {});
    });

    this.on("POST", "/api/decks/:id/comments", async (req, res) => {
      const comment = readComment(await readJson(req));
      if (!comment) throw new HttpError(400, "A comment needs some text and something selected to put it on");
      sendJson(res, 200, this.store(req.params[0]).comments.add(comment.text, comment.targets));
    });
    this.on("POST", "/api/decks/:id/comments/:comment/:action", (req, res) => {
      const comments = this.store(req.params[0]).comments;
      const [, id, action] = req.params;
      try {
        if (action === "resolve") comments.resolve(id, "you");
        else if (action === "reopen") comments.reopen(id);
        else if (action === "delete") comments.remove(id);
        else throw new HttpError(404, "Not found");
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(404, (error as Error).message);
      }
      sendJson(res, 200, {});
    });

    this.on("POST", "/api/decks/:id/export", async (req, res) => {
      const store = this.store(req.params[0]);
      const body = await readJson<{ kind?: PdfKind }>(req);
      const kind: PdfKind = body.kind === "handout" ? "handout" : "slides";
      const file = await exportPdf(this.baseUrl, store, kind);
      sendJson(res, 200, { file, url: `/decks/${encodeURIComponent(store.id)}/exports/${encodeURIComponent(path.basename(file))}` });
    });

    this.on("GET", "/api/settings", (_req, res) => sendJson(res, 200, readSettings()));
    this.on("POST", "/api/settings", async (req, res) => {
      const body = await readJson<{ shareDomain?: string; cloudflareAccountId?: string }>(req);
      try {
        sendJson(
          res,
          200,
          writeSettings({ shareDomain: body.shareDomain?.trim() || undefined, cloudflareAccountId: body.cloudflareAccountId?.trim() || undefined }),
        );
      } catch (error) {
        throw new HttpError(400, (error as Error).message);
      }
    });
    this.on("POST", "/api/decks/:id/share/build", async (req, res) => {
      const store = this.store(req.params[0]);
      const body = await readJson<{ includeNotes?: boolean }>(req);
      await buildShare(this.baseUrl, store, Boolean(body.includeNotes));
      sendJson(res, 200, { url: `/shared/${encodeURIComponent(store.id)}/` });
    });
    this.on("POST", "/api/decks/:id/share", async (req, res) => {
      const store = this.store(req.params[0]);
      const body = await readJson<{ includeNotes?: boolean }>(req);
      const log = (line: string) => store.emit({ type: "share", line });
      try {
        sendJson(res, 200, await publish(this.baseUrl, store, Boolean(body.includeNotes), log));
      } catch (error) {
        throw new HttpError(400, (error as Error).message);
      }
    });
    this.on("GET", "/:page/:id", (req, res) => {
      const page = PAGES[req.params[0]];
      if (!page) throw new HttpError(404, "Not found");
      this.store(req.params[1]);
      sendFile(req, res, path.join(WEB_DIST, page));
    });
  }
}
