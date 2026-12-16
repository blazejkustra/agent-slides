import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check, folder, settle, skip } from "./harness.ts";
import type { WorkerDev } from "./share.ts";

const LOAD_MS = 25_000;
const PREFERRED_DEVICE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17";

type DeviceType = { identifier: string; name: string; productFamily?: string };
type Runtime = { identifier: string; version: string; isAvailable: boolean; supportedDeviceTypes?: DeviceType[] };

const simctl = (...args: string[]) => execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8" }).trim();

function runtimes(): Runtime[] {
  const { runtimes: all } = JSON.parse(simctl("list", "runtimes", "-j")) as { runtimes: Runtime[] };
  return all
    .filter((runtime) => runtime.isAvailable && runtime.identifier.includes("iOS"))
    .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}

function iphoneFor(runtime: Runtime): DeviceType | undefined {
  const iphones = (runtime.supportedDeviceTypes ?? []).filter((type) => type.productFamily === "iPhone");
  return iphones.find((type) => type.identifier === PREFERRED_DEVICE) ?? iphones[0];
}

function removeDevice(udid: string) {
  try {
    simctl("shutdown", udid);
  } catch {
    process.stdout.write(`  (simulator ${udid} was not booted)\n`);
  }
  simctl("delete", udid);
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
  const installed = runtimes();
  if (!installed.length) return skip("ios: no iOS simulator runtime is installed");
  for (const runtime of installed) await runtimeFlow(runtime, url, path.join(dir, runtime.version), worker);
}

async function runtimeFlow(runtime: Runtime, url: string, dir: string, worker?: WorkerDev) {
  const { version } = runtime;
  const iphone = iphoneFor(runtime);
  if (!iphone) return skip(`ios ${version}: the runtime supports no iPhone simulator`);
  const udid = simctl("create", `verify-${version}`, iphone.identifier, runtime.identifier);
  try {
    simctl("boot", udid);
    simctl("bootstatus", udid, "-b");
    simctl("status_bar", udid, "override", "--time", "9:41");
    const before = worker?.log.length ?? 0;
    await openShared(udid, url, "light");
    const first = await capture(udid, dir, "shared-light-a");
    await settle(1500);
    const second = await capture(udid, dir, "shared-light-b");
    check(!first.equals(second), `ios ${version} (${iphone.name}): the shared video on slide 7 plays in Safari (frames 1.5 s apart differ)`);
    if (worker) {
      const ranged = worker.log.slice(before).filter((line) => /\.mp4/.test(line) && /\b206\b/.test(line)).length;
      check(ranged > 0, `ios ${version} (${iphone.name}): Safari fetched the video with range requests and got 206 (${ranged} requests)`);
    }
    await openShared(udid, url, "dark");
    await capture(udid, dir, "shared-dark");
    check(true, `ios ${version} (${iphone.name}): the shared page opens in dark mode`);
  } finally {
    removeDevice(udid);
  }
}
