import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAME } from "../../src/brand.ts";

export const DMG_WINDOW = { width: 660, height: 420 };
export const DMG_ICONS = { app: { x: 180, y: 190 }, applications: { x: 480, y: 190 } };

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const out = path.join(root, "desktop");
const FONT = path.join(root, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2");

function arrowPath() {
  const { app, applications } = DMG_ICONS;
  const start = { x: app.x + 90, y: app.y - 4 };
  const end = { x: applications.x - 90, y: app.y - 4 };
  const control = { x: end.x - 40, y: end.y - 22 };
  const tangent = Math.atan2(end.y - control.y, end.x - control.x);
  const barb = (spread: number) => ({ x: end.x - 11 * Math.cos(tangent + spread), y: end.y - 11 * Math.sin(tangent + spread) });
  const [left, right] = [barb(0.55), barb(-0.55)];
  const f = (n: number) => n.toFixed(1);
  return [
    `M${start.x} ${start.y} C${start.x + 40} ${start.y - 22} ${control.x} ${control.y} ${end.x} ${end.y}`,
    `M${f(left.x)} ${f(left.y)} L${end.x} ${end.y} L${f(right.x)} ${f(right.y)}`,
  ].join(" ");
}

function backgroundSvg(font: string) {
  const { width, height } = DMG_WINDOW;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <style>
      @font-face { font-family: "Inter"; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
      text { font-family: "Inter"; }
    </style>
  </defs>
  <rect width="${width}" height="${height}" fill="#f4f4f2"/>
  <text x="${width / 2}" y="78" text-anchor="middle" font-size="21" font-weight="650" letter-spacing="-0.3" fill="#1b1c20">Drag ${NAME} into Applications</text>
  <path d="${arrowPath()}" fill="none" stroke="#2f55e0" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${width / 2}" y="330" text-anchor="middle" font-size="12.5" fill="#5b5d66">Then open it from your Applications folder.</text>
</svg>`;
}

const work = mkdtempSync(path.join(tmpdir(), "dmg-background-"));
try {
  const svg = path.join(work, "background.svg");
  writeFileSync(svg, backgroundSvg(readFileSync(FONT).toString("base64")));
  const { width, height } = DMG_WINDOW;
  for (const scale of [1, 2]) {
    const file = path.join(out, scale === 2 ? "background@2x.png" : "background.png");
    const args = [`--force-device-scale-factor=${scale}`, path.join(here, "render-svg.mjs"), svg, String(scale), file, String(width), String(height)];
    execFileSync(path.join(root, "node_modules", ".bin", "electron"), args, { stdio: "inherit" });
    const png = readFileSync(file);
    const size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
    if (size !== `${width * scale}x${height * scale}`) throw new Error(`${file} is ${size}, expected ${width * scale}x${height * scale}`);
    process.stdout.write(`Wrote ${file} (${size})\n`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
