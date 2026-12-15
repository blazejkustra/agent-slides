const RANGE = /^bytes=(\d*)-(\d*)$/;

function shareHeaders(source) {
  const headers = new Headers(source);
  headers.set("Accept-Ranges", "bytes");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return headers;
}

function parseRange(header, size) {
  const match = RANGE.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return undefined;
  if (!match[1]) {
    const length = Math.min(Number(match[2]), size);
    return { start: size - length, end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return { start, end };
}

function sliceStream(body, start, end) {
  let offset = 0;
  const slicer = new TransformStream({
    transform(chunk, controller) {
      const from = Math.max(start - offset, 0);
      const to = Math.min(end + 1 - offset, chunk.byteLength);
      offset += chunk.byteLength;
      if (to > from) controller.enqueue(chunk.subarray(from, to));
      if (offset > end) controller.terminate();
    },
  });
  return body.pipeThrough(slicer);
}

function withLength(stream, length) {
  const Fixed = globalThis.FixedLengthStream;
  if (typeof Fixed !== "function") return stream;
  const fixed = new Fixed(length);
  stream.pipeTo(fixed.writable).catch(() => {});
  return fixed.readable;
}

function withRanges(response) {
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: shareHeaders(response.headers) });
}

async function sizedBody(response) {
  const length = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(length) && length > 0) return { body: response.body, size: length };
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { body: new Blob([bytes]).stream(), size: bytes.byteLength };
}

async function rangeResponse(request, env) {
  const headers = new Headers(request.headers);
  headers.delete("Range");
  const full = await env.ASSETS.fetch(new Request(request.url, { method: "GET", headers }));
  if (full.status !== 200 || !full.body) return full;
  const { body, size } = await sizedBody(full);
  const range = parseRange(request.headers.get("Range"), size);
  if (!range) return withRanges(new Response(body, full));
  if (range.start >= size || range.start > range.end) {
    const refused = shareHeaders();
    refused.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers: refused });
  }
  const out = shareHeaders(full.headers);
  out.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  const length = range.end - range.start + 1;
  out.set("Content-Length", String(length));
  return new Response(withLength(sliceStream(body, range.start, range.end), length), { status: 206, headers: out });
}

export default {
  async fetch(request, env) {
    if (request.method === "GET" && request.headers.has("Range")) return rangeResponse(request, env);
    return withRanges(await env.ASSETS.fetch(request));
  },
};
