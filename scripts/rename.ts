import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAME, SLUG } from "../src/brand.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = /(^|\/)(pnpm-lock\.yaml|LICENSE)$|\.(png|jpe?g|gif|webp|mp4|pdf|woff2?)$/i;

const usage = `Usage: node scripts/rename.ts "New Name"

Renames the product everywhere: the name in the UI, the package and CLI name,
the default decks folder (~/New Name), the per-deck data folder (.new-name),
environment variables (NEW_NAME_HOME), the Cloudflare Worker prefix and the docs.
`;

const slugOf = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");

const envOf = (slug: string) => slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((file) => file && !SKIP.test(file));
}

function replacer(name: string) {
  const slug = slugOf(name);
  const pairs: [RegExp, string][] = [
    [new RegExp(`\\b${NAME}\\b`, "g"), name],
    [new RegExp(`\\b${envOf(SLUG)}_`, "g"), `${envOf(slug)}_`],
    [new RegExp(`\\b${SLUG}\\b`, "g"), slug],
  ];
  return (text: string) => pairs.reduce((result, [pattern, value]) => result.replace(pattern, value), text);
}

function main() {
  const name = process.argv.slice(2).join(" ").trim();
  if (!name || name === "--help") {
    process.stdout.write(usage);
    process.exitCode = name ? 0 : 1;
    return;
  }
  if (!slugOf(name)) throw new Error(`"${name}" has no letters or digits to make a package name from`);
  const rename = replacer(name);
  const changed: string[] = [];
  for (const file of trackedFiles()) {
    const full = path.join(root, file);
    const before = readFileSync(full, "utf8");
    const after = rename(before);
    if (after === before) continue;
    writeFileSync(full, after);
    changed.push(file);
  }
  process.stdout.write(`Renamed ${NAME} to ${name} (package ${slugOf(name)}) in ${changed.length} files:\n${changed.map((f) => `  ${f}`).join("\n")}\n`);
  process.stdout.write("Run pnpm install, pnpm test and pnpm verify, then review the diff.\n");
}

main();
