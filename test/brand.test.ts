import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NAME, SLUG } from "../src/brand.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const BINARY = /\.(png|jpe?g|gif|webp|mp4|pdf|woff2?)$/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : [full];
  });
}

test("the product name appears in src only through src/brand.ts", () => {
  const brand = path.join(root, "src", "brand.ts");
  const pattern = new RegExp(`${NAME}|${SLUG}`, "i");
  const offenders = sourceFiles(path.join(root, "src"))
    .filter((file) => file !== brand && pattern.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(root, file));
  assert.deepEqual(offenders, []);
});

test("scripts/rename.ts renames the product in a copy of the repo", () => {
  const copy = mkdtempSync(path.join(os.tmpdir(), "rename-test-"));
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  for (const file of tracked.filter((file) => !BINARY.test(file))) {
    mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
    cpSync(path.join(root, file), path.join(copy, file));
  }
  const git = (...args: string[]) => execFileSync("git", args, { cwd: copy, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  execFileSync(process.execPath, [path.join(copy, "scripts", "rename.ts"), "Slide Kit"], { cwd: copy, stdio: "ignore" });
  const brand = readFileSync(path.join(copy, "src", "brand.ts"), "utf8");
  assert.match(brand, /NAME = "Slide Kit"/);
  assert.match(brand, /SLUG = "slide-kit"/);
  assert.match(readFileSync(path.join(copy, "package.json"), "utf8"), /"name": "slide-kit"/);
  const leftovers = tracked
    .filter((file) => !BINARY.test(file) && file !== "pnpm-lock.yaml" && file !== "LICENSE")
    .filter((file) => new RegExp(`\\b(${NAME}|${SLUG})\\b`).test(readFileSync(path.join(copy, file), "utf8")));
  assert.deepEqual(leftovers, []);
});
