import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { NAME, REPO, VERSION } from "../../src/brand.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const app = path.join(root, "dist", "app");
const bundleDir = path.join(app, "src", "desktop");

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { name: string; description: string; license: string };

const REQUIRE_SHIM = 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);';

function appPackage() {
  return {
    name: pkg.name,
    productName: NAME,
    version: VERSION,
    description: pkg.description,
    license: pkg.license,
    author: { name: "Blazej Kustra" },
    homepage: REPO,
    type: "module",
    main: "src/desktop/main.mjs",
  };
}

const skipSourceMaps = (file: string) => !file.endsWith(".map");

rmSync(app, { recursive: true, force: true });
mkdirSync(bundleDir, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(root, "src", "desktop", "main.ts")],
  outfile: path.join(bundleDir, "main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["electron", "playwright-core"],
  banner: { js: REQUIRE_SHIM },
  logLevel: "warning",
});
cpSync(path.join(root, "src", "server", "share-worker.js"), path.join(bundleDir, "share-worker.js"));
cpSync(path.join(root, "dist", "web"), path.join(app, "dist", "web"), { recursive: true, filter: skipSourceMaps });
cpSync(path.join(root, "samples", "demo"), path.join(app, "samples", "demo"), { recursive: true });
writeFileSync(path.join(app, "package.json"), `${JSON.stringify(appPackage(), null, 2)}\n`);
process.stdout.write(`Built ${path.relative(root, app)}\n`);
