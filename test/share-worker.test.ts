import assert from "node:assert/strict";
import { test } from "node:test";

type Worker = { fetch: (request: Request, env: { ASSETS: { fetch: (request: Request) => Promise<Response> } }) => Promise<Response> };

const workerUrl = new URL("../src/server/share-worker.js", import.meta.url).href;
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

function chunked(data: Uint8Array, size: number) {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= data.length) return controller.close();
      controller.enqueue(data.slice(at, at + size));
      at += size;
    },
  });
}

const assets = {
  async fetch(request: Request) {
    assert.equal(request.headers.get("Range"), null, "the worker asks the assets binding for the whole file");
    if (!request.url.endsWith("/assets/flow.mp4")) return new Response("missing", { status: 404 });
    return new Response(chunked(bytes, 64), { headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) } });
  },
};

async function get(range?: string) {
  const worker = (await import(workerUrl)).default as Worker;
  const headers = range ? { Range: range } : undefined;
  return worker.fetch(new Request("https://x.example.com/assets/flow.mp4", { headers }), { ASSETS: assets });
}

test("the share worker answers byte ranges with 206 and the right bytes", async () => {
  const probe = await get("bytes=0-1");
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get("Content-Range"), "bytes 0-1/1000");
  assert.deepEqual([...new Uint8Array(await probe.arrayBuffer())], [0, 1]);
  const middle = await get("bytes=100-299");
  assert.equal(middle.headers.get("Content-Length"), "200");
  assert.deepEqual(new Uint8Array(await middle.arrayBuffer()), bytes.slice(100, 300));
  const tail = await get("bytes=-10");
  assert.deepEqual(new Uint8Array(await tail.arrayBuffer()), bytes.slice(990));
  const open = await get("bytes=995-");
  assert.equal(open.headers.get("Content-Range"), "bytes 995-999/1000");
});

test("the share worker refuses ranges past the end and passes plain requests through", async () => {
  const past = await get("bytes=5000-");
  assert.equal(past.status, 416);
  assert.equal(past.headers.get("Content-Range"), "bytes */1000");
  const whole = await get();
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("Accept-Ranges"), "bytes");
  assert.equal(whole.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.equal((await whole.arrayBuffer()).byteLength, 1000);
});
