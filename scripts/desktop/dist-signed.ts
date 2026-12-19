import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAME, VERSION, envName } from "../../src/brand.ts";
import {
  BUILT_DMG,
  SIGNED_OUTPUT,
  dmgBuilderArgs,
  isMachO,
  notaryCheckArgs,
  notaryAuth,
  notaryLogArgs,
  notarySubmitArgs,
  parseCodesignDetails,
  parseIdentities,
  parseNotarySubmit,
  parseSpctl,
  pickIdentity,
  releaseDmgName,
  signatureProblems,
  signedBuilderArgs,
  type Identity,
  type NotaryAuth,
} from "./signing.ts";

const USAGE = `Usage: pnpm dist:signed [--sign-only]

Builds ${NAME} ${VERSION}, signs it with your Developer ID Application identity (hardened runtime,
secure timestamp), notarizes and staples the app and its DMG, checks both with Gatekeeper and copies
the DMG to release/${releaseDmgName(VERSION)}.

Notarizes with a notarytool keychain profile when ${envName("NOTARY_PROFILE")} is set, else with an
App Store Connect API key.

Environment:
  ${envName("NOTARY_PROFILE")}   notarytool keychain profile (xcrun notarytool store-credentials)
  ${envName("NOTARY_KEYCHAIN")}  the keychain holding that profile (default: the login keychain)
  ${envName("NOTARY_KEY_ID")}    App Store Connect API key id
  ${envName("NOTARY_ISSUER")}    its issuer id
  ${envName("NOTARY_KEY_FILE")}  the .p8 file (default ~/.appstoreconnect/private_keys/AuthKey_<key id>.p8)
  ${envName("SIGN_IDENTITY")}    pick a signing identity by name or SHA-1 (default: the first Developer ID Application)

--sign-only signs and checks the app and DMG without sending anything to Apple.`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const builder = path.join(root, "node_modules", ".bin", "electron-builder");
const signedDir = path.join(root, SIGNED_OUTPUT);
const appPath = path.join(signedDir, "mac-arm64", `${NAME}.app`);
const STAPLE_TRIES = 4;
const STAPLE_WAIT_MS = 15_000;

function fail(message: string): never {
  process.stderr.write(`\nFAILED: ${message}\n`);
  process.exit(1);
}

const step = (message: string) => process.stdout.write(`\n> ${message}\n`);

function capture(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: result.status ?? 1, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function run(command: string, args: string[], what: string) {
  const result = spawnSync(command, args, { stdio: "inherit", cwd: root });
  if (result.status !== 0) fail(`${what} (${command} exited with ${result.status ?? result.signal})`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function machOFiles(dir: string): string[] {
  const head = Buffer.alloc(4);
  const readHead = (file: string) => {
    const fd = openSync(file, "r");
    try {
      readSync(fd, head, 0, 4, 0);
    } finally {
      closeSync(fd);
    }
    return head;
  };
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => statSync(file).size >= 4 && isMachO(readHead(file)));
}

function verifyApp(identity: Identity, teamId: string | undefined) {
  step("Checking every binary's signature");
  const binaries = machOFiles(appPath);
  const bad = binaries.flatMap((file) => {
    const problems = signatureProblems(parseCodesignDetails(capture("codesign", ["-dvvv", file]).out), teamId);
    return problems.length ? [`${path.relative(appPath, file)}: ${problems.join(", ")}`] : [];
  });
  if (bad.length) fail(`binaries that would not pass notarization:\n  ${bad.join("\n  ")}`);
  process.stdout.write(`${binaries.length} binaries signed by ${teamId ?? identity.name} with the hardened runtime and a secure timestamp.\n`);
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], "codesign --verify");
}

function makeDmg(identity: Identity, dmg: string) {
  step("Making the DMG");
  const out = mkdtempSync(path.join(tmpdir(), "dmg-"));
  try {
    run(builder, dmgBuilderArgs(appPath, out), "electron-builder (dmg)");
    rmSync(dmg, { force: true });
    copyFileSync(path.join(out, BUILT_DMG), dmg);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  run("codesign", ["--force", "--sign", identity.hash, "--timestamp", dmg], "signing the DMG");
  run("codesign", ["--verify", "--strict", "--verbose=2", dmg], "codesign --verify (DMG)");
}

async function notarize(file: string, notary: NotaryAuth) {
  step(`Notarizing ${path.basename(file)} (usually a few minutes)`);
  const submitted = capture("xcrun", notarySubmitArgs(file, notary));
  const result = parseNotarySubmit(submitted.out);
  if (submitted.code === 0 && result?.status === "Accepted") {
    process.stdout.write(`Accepted (${result.id}).\n`);
    return;
  }
  process.stderr.write(`${submitted.out.trim()}\n`);
  if (result) process.stderr.write(`\nNotary log:\n${capture("xcrun", notaryLogArgs(result.id, notary)).out.trim()}\n`);
  fail(`notarization of ${path.basename(file)} ${result ? `ended ${result.status}` : "failed"}`);
}

async function staple(file: string) {
  step(`Stapling ${path.basename(file)}`);
  for (let attempt = 1; attempt <= STAPLE_TRIES; attempt++) {
    if (capture("xcrun", ["stapler", "staple", file]).code === 0) break;
    if (attempt === STAPLE_TRIES) fail(`xcrun stapler staple ${path.basename(file)} kept failing`);
    process.stdout.write(`Apple has no ticket to staple yet, retrying in ${STAPLE_WAIT_MS / 1000} s\n`);
    await sleep(STAPLE_WAIT_MS);
  }
  run("xcrun", ["stapler", "validate", file], "xcrun stapler validate");
}

function assertGatekeeper(args: string[], what: string) {
  const output = capture("spctl", args).out;
  process.stdout.write(`${output.trim()}\n`);
  const verdict = parseSpctl(output);
  if (!verdict.accepted || verdict.source !== "Notarized Developer ID") fail(`Gatekeeper does not accept ${what} (${verdict.source ?? "no source"})`);
}

function checkAppInsideDmg(dmg: string) {
  step("Checking the app inside the DMG");
  const mount = mkdtempSync(path.join(tmpdir(), "dmg-mount-"));
  run("hdiutil", ["attach", dmg, "-nobrowse", "-readonly", "-mountpoint", mount, "-quiet"], "hdiutil attach");
  try {
    const app = path.join(mount, `${NAME}.app`);
    run("xcrun", ["stapler", "validate", app], "stapler validate (app in the DMG)");
    run("codesign", ["--verify", "--deep", "--strict", app], "codesign --verify (app in the DMG)");
  } finally {
    capture("hdiutil", ["detach", mount, "-quiet"]);
    rmSync(mount, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.some((arg) => arg !== "--sign-only")) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(args.includes("--help") ? 0 : 1);
  }
  const signOnly = args.includes("--sign-only");

  const picked = pickIdentity(
    parseIdentities(execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" })),
    process.env[envName("SIGN_IDENTITY")],
  );
  if ("problem" in picked) fail(picked.problem);
  const identity = picked;
  const teamId = /\(([A-Z0-9]{10})\)$/.exec(identity.name)?.[1];
  process.stdout.write(`${NAME} ${VERSION}: signing with ${identity.name}${signOnly ? ", not notarized" : ", notarized"}.\n`);

  const notary = signOnly ? undefined : notaryAuth(process.env);
  if (notary && "problem" in notary) fail(notary.problem);
  if (notary) {
    if ("keyFile" in notary && !existsSync(notary.keyFile)) fail(`No API key file at ${notary.keyFile}`);
    step("Checking the notary credentials");
    const check = capture("xcrun", notaryCheckArgs(notary));
    const credentials = "profile" in notary ? `the keychain profile ${notary.profile}` : "the API key";
    if (check.code !== 0) fail(`notarytool could not use ${credentials}:\n${check.out.trim()}`);
  }

  step("Building");
  run("pnpm", ["run", "desktop:build"], "pnpm desktop:build");
  step("Building the signed app");
  rmSync(signedDir, { recursive: true, force: true });
  run(builder, signedBuilderArgs(identity.hash), "electron-builder");
  verifyApp(identity, teamId);

  const dmg = path.join(signedDir, releaseDmgName(VERSION));
  if (!notary) {
    makeDmg(identity, dmg);
    process.stdout.write(`\nSigned, not notarized (other Macs will warn): ${dmg}\n`);
    return;
  }

  const work = mkdtempSync(path.join(tmpdir(), "notarize-"));
  try {
    const zip = path.join(work, `${NAME}.zip`);
    run("ditto", ["-c", "-k", "--keepParent", appPath, zip], "ditto");
    await notarize(zip, notary);
    await staple(appPath);
    assertGatekeeper(["-a", "-t", "exec", "-vv", appPath], "the app");
    makeDmg(identity, dmg);
    await notarize(dmg, notary);
    await staple(dmg);
    assertGatekeeper(["-a", "-t", "open", "--context", "context:primary-signature", "-vv", dmg], "the DMG");
    checkAppInsideDmg(dmg);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  const release = path.join(root, "release", releaseDmgName(VERSION));
  mkdirSync(path.dirname(release), { recursive: true });
  copyFileSync(dmg, release);
  const sha = capture("shasum", ["-a", "256", release]).out.split(/\s/)[0];
  process.stdout.write(`\nSigned, notarized and stapled:\n  ${release}\n  sha256 ${sha}\n`);
}

await main();
