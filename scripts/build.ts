import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { NAME } from "../src/brand.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist", "web");
const web = path.join(root, "src", "web");
const watch = process.argv.includes("--watch");

const FONTS = [
  ["@fontsource-variable/inter/files", "inter-latin-wght-normal.woff2"],
  ["@fontsource-variable/inter/files", "inter-latin-ext-wght-normal.woff2"],
  ["@fontsource/jetbrains-mono/files", "jetbrains-mono-latin-400-normal.woff2"],
  ["@fontsource/jetbrains-mono/files", "jetbrains-mono-latin-700-normal.woff2"],
];

const PAGES = [
  { file: "home.html", title: NAME, name: "home", body: "" },
  { file: "editor.html", title: NAME, name: "editor", body: "" },
  { file: "present.html", title: "Presenting", name: "present", body: "present" },
  { file: "presenter.html", title: "Presenter", name: "presenter", body: "presenter" },
  { file: "print.html", title: "Print", name: "print", body: "print" },
];

function page({ title, name, body }: (typeof PAGES)[number]) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/static/${name}.css">
</head>
<body class="${body}">
  <div id="app"></div>
  <script type="module" src="/static/${name}.js"></script>
</body>
</html>
`;
}

function copyStatic() {
  mkdirSync(path.join(out, "fonts"), { recursive: true });
  for (const [dir, name] of FONTS) cpSync(path.join(root, "node_modules", dir, name), path.join(out, "fonts", name));
  for (const entry of PAGES) writeFileSync(path.join(out, entry.file), page(entry));
}

const options: esbuild.BuildOptions = {
  entryPoints: {
    home: path.join(web, "home.ts"),
    editor: path.join(web, "editor", "main.ts"),
    present: path.join(web, "present.ts"),
    presenter: path.join(web, "presenter.ts"),
    print: path.join(web, "print.ts"),
    viewer: path.join(web, "viewer.ts"),
  },
  outdir: out,
  bundle: true,
  format: "esm",
  target: ["es2022", "safari16"],
  sourcemap: "linked",
  minify: !watch,
  external: ["*.woff2"],
  logLevel: "warning",
  entryNames: "[name]",
};

rmSync(out, { recursive: true, force: true });
copyStatic();
if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
  process.stdout.write("Watching src/web for changes\n");
} else {
  await esbuild.build(options);
  process.stdout.write(`Built ${path.relative(root, out)}\n`);
}
