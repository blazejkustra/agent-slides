import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BRAND, envName } from "../brand.ts";

export type Settings = { shareDomain?: string; cloudflareAccountId?: string };

const settingsFile = () => path.join(process.env[envName("CONFIG_DIR")] ?? path.join(os.homedir(), BRAND.configDir), "settings.json");

export function readSettings(): Settings {
  let stored: Settings = {};
  try {
    stored = JSON.parse(readFileSync(settingsFile(), "utf8")) as Settings;
  } catch {}
  return {
    shareDomain: process.env[envName("SHARE_DOMAIN")] || stored.shareDomain,
    cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID || stored.cloudflareAccountId,
  };
}

export const DOMAIN = /^(?=.{3,200}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
export const ACCOUNT_ID = /^[0-9a-f]{32}$/i;

export function writeSettings(update: Settings): Settings {
  if (update.shareDomain && !DOMAIN.test(update.shareDomain)) throw new Error("The share domain should look like example.com");
  if (update.cloudflareAccountId && !ACCOUNT_ID.test(update.cloudflareAccountId)) throw new Error("A Cloudflare account id is 32 letters and digits");
  let stored: Settings = {};
  try {
    stored = JSON.parse(readFileSync(settingsFile(), "utf8")) as Settings;
  } catch {}
  const next = { ...stored, ...update };
  mkdirSync(path.dirname(settingsFile()), { recursive: true });
  writeFileSync(settingsFile(), JSON.stringify(next, null, 2), { mode: 0o600 });
  return readSettings();
}
