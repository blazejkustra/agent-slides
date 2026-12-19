import { execFileSync } from "node:child_process";
import path from "node:path";
import type { AfterPackContext } from "electron-builder";

export default async function afterSign(context: AfterPackContext) {
  if (context.electronPlatformName !== "darwin") return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const identity = (context.packager.config.mac as { identity?: unknown } | null | undefined)?.identity;
  const adHoc = identity === undefined || identity === null || identity === "-";
  // An ad-hoc signature is identified by its cdhash, which changes every build; pin it to the bundle id instead.
  if (adHoc)
    execFileSync("codesign", ["--force", "--sign", "-", "--requirements", `=designated => identifier "${context.packager.appInfo.id}"`, app], {
      stdio: "inherit",
    });
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
}
