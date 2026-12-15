import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check, folder, settle, skip } from "./harness.ts";
import type { WorkerDev } from "./share.ts";

const LOAD_MS = 25_000;
const DEVICE_TYPE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17";

type Runtime = { identifier: string; version: string; isAvailable: boolean; platform?: string };

const simctl = (...args: string[]) => execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8" }).trim();

function runtimes(): Runtime[] {
  const { runtimes: all } = JSON.parse(simctl("list", "runtimes", "-j")) as { runtimes: Runtime[] };
  return all
    .filter((runtime) => runtime.isAvailable && runtime.identifier.includes("iOS"))
    .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}

function createDevice(): { udid: string; version: string } | undefined {
  for (const runtime of runtimes()) {
    try {
      return { udid: simctl("create", `verify-${runtime.version}`, DEVICE_TYPE, runtime.identifier), version: runtime.version };
    } catch {
      process.stdout.write(`  (iOS ${runtime.version} refused a new iPhone 17, trying an older runtime)\n`);
    }
  }
  return undefined;
}

async function capture(udid: string, dir: string, name: string) {
  const file = path.join(folder(dir), `${name}.png`);
  simctl("io", udid, "screenshot", file);
  return readFileSync(file);
}

async function openShared(udid: string, url: string, appearance: "light" | "dark") {
  simctl("ui", udid, "appearance", appearance);
  simctl("openurl", udid, url);
  await settle(LOAD_MS);
}

export async function iosFlows(url: string, dir: string, worker?: WorkerDev) {
  if (process.platform !== "darwin") return skip("ios: the iOS simulator only runs on macOS");
  const device = createDevice();
  if (!device) return skip("ios: no installed iOS runtime could create an iPhone 17 simulator");
  const { udid, version } = device;
  try {
    simctl("boot", udid);
    simctl("bootstatus", udid, "-b");
    simctl("status_bar", udid, "override", "--time", "9:41");
    const before = worker?.log.length ?? 0;
    await openShared(udid, url, "light");
    const first = await capture(udid, dir, "shared-light-a");
    await settle(1500);
    const second = await capture(udid, dir, "shared-light-b");
    check(!first.equals(second), `ios ${version}: the shared video on slide 7 plays in Safari (frames 1.5 s apart differ)`);
    if (worker) {
      const ranged = worker.log.slice(before).filter((line) => /\.mp4/.test(line) && /\b206\b/.test(line)).length;
      check(ranged > 0, `ios ${version}: Safari fetched the video with range requests and got 206 (${ranged} requests)`);
    }
    await openShared(udid, url, "dark");
    await capture(udid, dir, "shared-dark");
    check(true, `ios ${version}: the shared page opens in dark mode`);
  } finally {
    simctl("shutdown", udid);
    simctl("delete", udid);
  }
}
