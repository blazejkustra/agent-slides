import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAME, VERSION } from "../../src/brand.ts";
import { parseSpctl, releaseDmgName } from "./signing.ts";

const USAGE = `Usage: pnpm release [--prerelease]

Publishes release/${releaseDmgName(VERSION)} (made by pnpm dist:signed) as the GitHub Release v${VERSION}:
checks the DMG with Gatekeeper, tags main, pushes, and creates the release with the notes in
docs/releases/v${VERSION}.md.`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tag = `v${VERSION}`;
const dmg = path.join(root, "release", releaseDmgName(VERSION));
const notes = path.join(root, "docs", "releases", `${tag}.md`);
const ATTRIBUTION = /co-authored-by:\s*claude|claude-session|claude\.ai\/code|generated with claude/i;

function fail(message: string): never {
  process.stderr.write(`FAILED: ${message}\n`);
  process.exit(1);
}

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) fail(`${command} ${args.join(" ")} exited with ${result.status ?? result.signal}`);
}

function checkRepo() {
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") fail("release from main");
  if (git("status", "--porcelain")) fail("commit or stash your changes first");
  git("fetch", "origin", "main", "--tags");
  if (git("rev-list", "HEAD..origin/main")) fail("main is behind origin/main; pull first");
  if (git("tag", "--list", tag)) fail(`the tag ${tag} already exists`);
  if (ATTRIBUTION.test(git("log", "--format=%B", "origin/main..HEAD"))) fail("a commit to push carries assistant attribution; reword it first");
}

function checkDmg() {
  if (!existsSync(dmg)) fail(`no ${path.relative(root, dmg)}; run pnpm dist:signed first`);
  if (!existsSync(notes)) fail(`write the release notes in ${path.relative(root, notes)} first`);
  run("xcrun", ["stapler", "validate", dmg]);
  const spctl = spawnSync("spctl", ["-a", "-vvv", "-t", "install", dmg], { encoding: "utf8" });
  const output = `${spctl.stdout}${spctl.stderr}`;
  process.stdout.write(output);
  const verdict = parseSpctl(output);
  if (!verdict.accepted || verdict.source !== "Notarized Developer ID") fail(`Gatekeeper does not accept the DMG (${verdict.source ?? "no source"})`);
}

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--prerelease")) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(args.includes("--help") ? 0 : 1);
}

checkRepo();
checkDmg();
git("tag", "-a", tag, "-m", `${NAME} ${VERSION}`);
run("git", ["push", "origin", "main"]);
run("git", ["push", "origin", tag]);
run("gh", [
  "release",
  "create",
  tag,
  dmg,
  "--verify-tag",
  "--title",
  `${NAME} ${VERSION}`,
  "--notes-file",
  notes,
  ...(args.includes("--prerelease") ? ["--prerelease"] : []),
]);
