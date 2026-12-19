import os from "node:os";
import path from "node:path";
import { NAME, envName } from "../../src/brand.ts";

export const SIGNED_OUTPUT = "dist/desktop-signed";
export const ENTITLEMENTS = "desktop/entitlements.plist";
export const BUILT_DMG = "installer.dmg";

export type Identity = { hash: string; name: string };
export type NotaryKey = { keyId: string; issuer: string; keyFile: string };
export type NotaryProfile = { profile: string; keychain?: string };
export type NotaryAuth = NotaryKey | NotaryProfile;

export function parseIdentities(output: string): Identity[] {
  const found: Identity[] = [];
  for (const line of output.split("\n")) {
    const match = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(.+)"\s*$/.exec(line);
    if (match) found.push({ hash: match[1]!, name: match[2]! });
  }
  return found;
}

const isDeveloperId = (identity: Identity) => identity.name.startsWith("Developer ID Application:");

export function pickIdentity(identities: Identity[], wanted?: string): Identity | { problem: string } {
  const named = wanted?.trim();
  const hit = named ? identities.find((identity) => identity.hash === named.toUpperCase() || identity.name.includes(named)) : identities.find(isDeveloperId);
  if (hit && isDeveloperId(hit)) return hit;
  const found = identities.map((identity) => `"${identity.name}"`).join(", ") || "none";
  return {
    problem: [
      `No "Developer ID Application" signing identity${named ? ` matching "${named}"` : ""} in the keychain (found: ${found}).`,
      "Create one at developer.apple.com > Certificates > Developer ID Application, install it with its private key, then run this again.",
    ].join("\n"),
  };
}

export function notaryAuth(env: NodeJS.ProcessEnv): NotaryAuth | { problem: string } {
  const profile = env[envName("NOTARY_PROFILE")]?.trim();
  if (profile) return { profile, keychain: env[envName("NOTARY_KEYCHAIN")]?.trim() || undefined };
  const keyId = env[envName("NOTARY_KEY_ID")]?.trim();
  const issuer = env[envName("NOTARY_ISSUER")]?.trim();
  if (!keyId || !issuer) {
    return {
      problem: `Set ${envName("NOTARY_PROFILE")} (a notarytool keychain profile) or ${envName("NOTARY_KEY_ID")} and ${envName("NOTARY_ISSUER")} (an App Store Connect API key) to notarize.`,
    };
  }
  const keyFile = env[envName("NOTARY_KEY_FILE")]?.trim() || path.join(os.homedir(), ".appstoreconnect", "private_keys", `AuthKey_${keyId}.p8`);
  return { keyId, issuer, keyFile };
}

function authArgs(auth: NotaryAuth) {
  if ("profile" in auth) return ["--keychain-profile", auth.profile, ...(auth.keychain ? ["--keychain", auth.keychain] : [])];
  return ["--key", auth.keyFile, "--key-id", auth.keyId, "--issuer", auth.issuer];
}

export const notaryCheckArgs = (auth: NotaryAuth) => ["notarytool", "history", ...authArgs(auth), "--output-format", "json"];
export const notarySubmitArgs = (file: string, auth: NotaryAuth) => ["notarytool", "submit", file, ...authArgs(auth), "--wait", "--output-format", "json"];
export const notaryLogArgs = (id: string, auth: NotaryAuth) => ["notarytool", "log", id, ...authArgs(auth)];

export function parseNotarySubmit(output: string): { id: string; status: string } | undefined {
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end < start) return undefined;
  try {
    const json = JSON.parse(output.slice(start, end + 1)) as { id?: unknown; status?: unknown };
    if (typeof json.id !== "string") return undefined;
    return { id: json.id, status: typeof json.status === "string" ? json.status : "Unknown" };
  } catch {
    return undefined;
  }
}

export function signedBuilderArgs(identityHash: string) {
  return [
    "--config",
    "electron-builder.yml",
    "--mac",
    "dir",
    "--arm64",
    "--publish",
    "never",
    `-c.mac.identity=${identityHash}`,
    "-c.mac.hardenedRuntime=true",
    `-c.mac.entitlements=${ENTITLEMENTS}`,
    `-c.mac.entitlementsInherit=${ENTITLEMENTS}`,
    "-c.mac.notarize=false",
    `-c.directories.output=${SIGNED_OUTPUT}`,
  ];
}

export function dmgBuilderArgs(app: string, outDir: string) {
  return [
    "--config",
    "electron-builder.yml",
    "--mac",
    "dmg",
    "--arm64",
    "--prepackaged",
    app,
    "--publish",
    "never",
    "-c.dmg.sign=false",
    "-c.dmg.writeUpdateInfo=false",
    "-c.dmg.format=UDZO",
    "-c.dmg.filesystem=HFS+",
    `-c.dmg.artifactName=${BUILT_DMG}`,
    `-c.directories.output=${outDir}`,
  ];
}

export type Signature = { signed: boolean; adHoc: boolean; runtime: boolean; timestamp: boolean; teamId?: string };

export function parseCodesignDetails(output: string): Signature {
  const flags = (/^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/m.exec(output)?.[1] ?? "").split(",");
  const team = /^TeamIdentifier=(.+)$/m.exec(output)?.[1]?.trim();
  return {
    signed: /^CodeDirectory /m.test(output),
    adHoc: /^Signature=adhoc$/m.test(output) || flags.includes("adhoc"),
    runtime: flags.includes("runtime"),
    timestamp: /^Timestamp=/m.test(output),
    teamId: team && team !== "not set" ? team : undefined,
  };
}

export function signatureProblems(signature: Signature, teamId: string | undefined): string[] {
  if (!signature.signed) return ["not signed"];
  const problems: string[] = [];
  if (signature.adHoc) problems.push("ad-hoc signature");
  if (!signature.runtime) problems.push("no hardened runtime");
  if (!signature.timestamp) problems.push("no secure timestamp");
  if (teamId && signature.teamId !== teamId) problems.push(`team ${signature.teamId ?? "none"}, expected ${teamId}`);
  return problems;
}

export function parseSpctl(output: string): { accepted: boolean; source?: string } {
  return { accepted: /: accepted$/m.test(output) && !/: rejected/m.test(output), source: /^source=(.+)$/m.exec(output)?.[1]?.trim() };
}

export function isMachO(head: Uint8Array) {
  if (head.length < 4) return false;
  const magic = ((head[0]! << 24) | (head[1]! << 16) | (head[2]! << 8) | head[3]!) >>> 0;
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(magic);
}

export const releaseDmgName = (version: string) => `${NAME.replace(/\s+/g, "-")}-${version}-arm64.dmg`;
