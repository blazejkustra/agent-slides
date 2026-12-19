import path from "node:path";
import { fileURLToPath } from "node:url";
import { clamp, encodePng, rasterize, roundRect, writeIcns, type Rgb } from "./png.ts";

const SIZE = 1024;
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "desktop");

const TILE_TOP: Rgb = [62, 100, 242];
const TILE_BOTTOM: Rgb = [33, 64, 196];
const CARD: Rgb = [251, 251, 249];
const INK: Rgb = [27, 28, 32];
const LINE: Rgb = [200, 204, 214];
const SELECTION: Rgb = [47, 85, 224];
const HANDLE: Rgb = [255, 255, 255];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const onTile = (x: number, y: number) => roundRect(x, y, 512, 512, 412, 412, 185) <= 0;
const onCard = (x: number, y: number) => roundRect(x, y, 512, 520, 300, 172, 34) <= 0;

function onBar(x: number, y: number, left: number, right: number, cy: number, thickness: number) {
  const half = (right - left) / 2;
  return Math.hypot(Math.max(Math.abs(x - (left + half)) - half, 0), y - cy) <= thickness / 2;
}

const TITLE = { left: 272, right: 612, y: 436, thickness: 48 };
const BOX = { left: 244, right: 640, top: 392, bottom: 480 };
const BOX_STROKE = 9;
const HANDLE_HALF = 15;

const onTitle = (x: number, y: number) =>
  roundRect(x, y, (TITLE.left + TITLE.right) / 2, TITLE.y, (TITLE.right - TITLE.left) / 2, TITLE.thickness / 2, 12) <= 0;
const onBullets = (x: number, y: number) => onBar(x, y, 285, 740, 548, 26) || onBar(x, y, 285, 660, 610, 26);

function onBox(x: number, y: number) {
  const cx = (BOX.left + BOX.right) / 2;
  const cy = (BOX.top + BOX.bottom) / 2;
  const edge = roundRect(x, y, cx, cy, (BOX.right - BOX.left) / 2, (BOX.bottom - BOX.top) / 2, 0);
  return Math.abs(edge) <= BOX_STROKE / 2;
}

const CORNERS = [
  [BOX.left, BOX.top],
  [BOX.right, BOX.top],
  [BOX.left, BOX.bottom],
  [BOX.right, BOX.bottom],
];

function handleAt(x: number, y: number): Rgb | undefined {
  for (const [cx, cy] of CORNERS) {
    const distance = roundRect(x, y, cx!, cy!, HANDLE_HALF, HANDLE_HALF, 4);
    if (distance <= -6) return HANDLE;
    if (distance <= 0) return SELECTION;
  }
  return undefined;
}

function colour(x: number, y: number): Rgb | undefined {
  if (!onTile(x, y)) return undefined;
  const handle = handleAt(x, y);
  if (handle) return handle;
  if (onBox(x, y)) return SELECTION;
  if (onCard(x, y)) {
    if (onTitle(x, y)) return INK;
    if (onBullets(x, y)) return LINE;
    return CARD;
  }
  return mix(TILE_TOP, TILE_BOTTOM, clamp((y - 100) / 824, 0, 1));
}

writeIcns(out, "icon", encodePng(rasterize(colour, SIZE, SIZE), SIZE, SIZE));
process.stdout.write(`Wrote ${path.join(out, "icon.png")} and icon.icns\n`);
