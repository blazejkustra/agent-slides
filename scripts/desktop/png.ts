import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

export type Rgb = readonly [number, number, number];

const SUPERSAMPLE = 3;

export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function roundRect(x: number, y: number, cx: number, cy: number, halfWidth: number, halfHeight: number, radius: number) {
  const qx = Math.abs(x - cx) - halfWidth + radius;
  const qy = Math.abs(y - cy) - halfHeight + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

export function rasterize(colour: (x: number, y: number) => Rgb | undefined, width: number, height: number): Buffer {
  const pixels = Buffer.alloc(width * height * 4);
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const c = colour(i + (sx + 0.5) / SUPERSAMPLE, j + (sy + 0.5) / SUPERSAMPLE);
          if (!c) continue;
          sum[0] += c[0];
          sum[1] += c[1];
          sum[2] += c[2];
          covered++;
        }
      }
      const offset = (j * width + i) * 4;
      if (!covered) continue;
      pixels[offset] = Math.round(sum[0] / covered);
      pixels[offset + 1] = Math.round(sum[1] / covered);
      pixels[offset + 2] = Math.round(sum[2] / covered);
      pixels[offset + 3] = Math.round((covered / samples) * 255);
    }
  }
  return pixels;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(buffer: Buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, sum]);
}

export function encodePng(pixels: Buffer, width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const row = width * 4;
  const raw = Buffer.alloc(height * (row + 1));
  for (let j = 0; j < height; j++) pixels.copy(raw, j * (row + 1) + 1, j * row, (j + 1) * row);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function writeIcns(dir: string, name: string, png: Buffer) {
  mkdirSync(dir, { recursive: true });
  const source = path.join(dir, `${name}.png`);
  writeFileSync(source, png);
  const iconset = path.join(dir, `${name}.iconset`);
  rmSync(iconset, { recursive: true, force: true });
  mkdirSync(iconset);
  const resize = (size: number, file: string) =>
    execFileSync("sips", ["-z", String(size), String(size), source, "--out", path.join(iconset, file)], { stdio: "ignore" });
  for (const size of [16, 32, 128, 256, 512]) {
    resize(size, `icon_${size}x${size}.png`);
    resize(size * 2, `icon_${size}x${size}@2x.png`);
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(dir, `${name}.icns`)]);
  rmSync(iconset, { recursive: true, force: true });
}
