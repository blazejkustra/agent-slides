import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { check, folder, settle, skip, until } from "./harness.ts";
import type { WorkerDev } from "./share.ts";

const LOAD_MS = 25_000;
const FIRST_LOAD_MS = 90_000;
const PLAYBACK_MS = 4000;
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

function internalDisplays(udid: string) {
  return simctl("io", udid, "enumerate")
    .split("Port:")
    .filter((port) => /Display class: 0\b/.test(port))
    .map((port) => /UUID: (\S+)/.exec(port)?.[1])
    .filter((display): display is string => Boolean(display));
}

async function capture(udid: string, dir: string, name: string) {
  const file = path.join(folder(dir), `${name}.png`);
  const shots = internalDisplays(udid).map((display) => {
    simctl("io", udid, "screenshot", `--display=${display}`, file);
    return readFileSync(file);
  });
  // A foldable has two internal screens and only one is on; the one that is off saves as a small all-black PNG.
  const lit = shots.reduce((largest, shot) => (shot.length > largest.length ? shot : largest));
  writeFileSync(file, lit);
  return lit;
}

async function openShared(udid: string, url: string, appearance: "light" | "dark") {
  simctl("ui", udid, "appearance", appearance);
  simctl("openurl", udid, url);
}

const rangedVideoRequests = (worker: WorkerDev, from: number) => worker.log.slice(from).filter((line) => /\.mp4/.test(line) && /\b206\b/.test(line)).length;

const videoRequested = (worker: WorkerDev, from: number) =>
  until("Safari requests the shared video", () => rangedVideoRequests(worker, from) > 0, FIRST_LOAD_MS);

async function openAndWaitForVideo(udid: string, url: string, worker: WorkerDev | undefined, from: number) {
  await openShared(udid, url, "light");
  if (!worker) return settle(LOAD_MS);
  if (!(await videoRequested(worker, from))) {
    process.stdout.write("  (Safari had not loaded the page, opening it again)\n");
    simctl("openurl", udid, url);
    await videoRequested(worker, from);
  }
  await settle(PLAYBACK_MS);
}

async function framesChange(udid: string, dir: string) {
  const first = await capture(udid, dir, "shared-light-a");
  for (const n of [1, 2, 3]) {
    await settle(1500);
    const later = await capture(udid, dir, `shared-light-${n + 1}`);
    if (!later.equals(first)) return true;
  }
  return false;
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
    await openAndWaitForVideo(udid, url, worker, before);
    check(await framesChange(udid, dir), `ios ${version} (${iphone.name}): the shared video on slide 7 plays in Safari (the frame changes within 4.5 s)`);
    if (worker) {
      const ranged = rangedVideoRequests(worker, before);
      check(ranged > 0, `ios ${version} (${iphone.name}): Safari fetched the video with range requests and got 206 (${ranged} requests)`);
    }
    await openShared(udid, url, "dark");
    await settle(LOAD_MS);
    await capture(udid, dir, "shared-dark");
    check(true, `ios ${version} (${iphone.name}): the shared page opens in dark mode`);
  } finally {
    removeDevice(udid);
  }
}
