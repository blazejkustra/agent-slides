import { spawn, type ChildProcess } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { DeckStore } from "../../src/server/store.ts";
import { writeWorker } from "../../src/server/share.ts";
import { DECK, check, postJson } from "./harness.ts";

export const WORKER_PORT = 8788;
export const WORKER_BASE = `http://127.0.0.1:${WORKER_PORT}`;

export type WorkerDev = { child: ChildProcess; log: string[] };

function writeLocalWorker(home: string) {
  const store = new DeckStore(DECK, path.join(home, DECK));
  try {
    return writeWorker(store, "localpreview");
  } finally {
    store.close();
  }
}

export async function buildShare(home: string) {
  const built = await postJson<{ ok?: boolean; error?: string }>(`/api/decks/${DECK}/share/build`, { includeNotes: true });
  check(!built.error, `share copy builds${built.error ? ` (${built.error})` : ""}`);
  return writeLocalWorker(home);
}

export function startWorker(shareDir: string): Promise<WorkerDev> {
  const child = spawn("npx", ["--yes", "wrangler@4", "dev", "--ip", "127.0.0.1", "--port", String(WORKER_PORT)], {
    cwd: shareDir,
    env: { ...process.env, FORCE_COLOR: "0", WRANGLER_SEND_METRICS: "false" },
  });
  const log: string[] = [];
  return new Promise((resolve, reject) => {
    const read = (chunk: Buffer) => {
      log.push(...chunk.toString().split("\n").filter(Boolean));
      if (log.some((line) => line.includes("Ready on"))) resolve({ child, log });
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) => reject(new Error(`wrangler dev exited with ${code}:\n${log.join("\n")}`)));
  });
}

export function stopWorker(worker: WorkerDev) {
  worker.child.removeAllListeners("exit");
  worker.child.kill();
}

export async function rangeRequests(shareDir: string) {
  const video = readdirSync(path.join(shareDir, "site"), { recursive: true, encoding: "utf8" }).find((file) => file.endsWith(".mp4"));
  if (!video) return check(false, "share worker: the share copy carries the demo video");
  const url = `${WORKER_BASE}/${video.split(path.sep).join("/")}`;
  const full = await fetch(url);
  const size = Number(full.headers.get("content-length"));
  await full.arrayBuffer();
  check(
    full.status === 200 && full.headers.get("accept-ranges") === "bytes",
    `share worker: a plain request returns the whole video and says it accepts ranges (${full.status})`,
  );
  const first = await fetch(url, { headers: { Range: "bytes=0-1" } });
  const firstBody = await first.arrayBuffer();
  check(
    first.status === 206 && firstBody.byteLength === 2 && first.headers.get("content-range") === `bytes 0-1/${size}`,
    `share worker: bytes=0-1 returns 206 with two bytes, as iOS Safari asks (${first.status}, ${first.headers.get("content-range")})`,
  );
  const tail = await fetch(url, { headers: { Range: `bytes=${size - 100}-` } });
  check(tail.status === 206 && (await tail.arrayBuffer()).byteLength === 100, `share worker: an open range returns the end of the video (${tail.status})`);
  const outside = await fetch(url, { headers: { Range: `bytes=${size + 10}-` } });
  await outside.arrayBuffer();
  check(outside.status === 416, `share worker: a range past the end returns 416 (${outside.status})`);
}
