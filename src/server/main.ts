import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { closeBrowser } from "./browser.ts";
import { AppServer } from "./http.ts";
import { Library } from "./library.ts";
import { BRAND, NAME, envName } from "../brand.ts";

const HELP = `${NAME}: make presentations by talking to an agent.

Usage: pnpm start [-- options]

  --home <folder>   Where your decks live (default ~/${BRAND.homeFolder}, or ${envName("HOME")})
  --port <number>   Port for the local app (default 4321)
  --no-open         Don't open the browser
  --help            Show this help
`;

function openBrowser(url: string) {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(command, [url], { stdio: "ignore", detached: true }).unref();
}

async function main() {
  const { values } = parseArgs({
    options: {
      home: { type: "string" },
      port: { type: "string" },
      "no-open": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const home = path.resolve(values.home ?? process.env[envName("HOME")] ?? path.join(os.homedir(), BRAND.homeFolder));
  const library = new Library(home);
  if (!library.list().length) library.createFromSample();
  const server = new AppServer(library);
  const port = await server.listen(Number(values.port ?? process.env.PORT ?? 4321));
  const url = `http://127.0.0.1:${port}/`;
  process.stdout.write(`${NAME} is running at ${url}\nDecks folder: ${home}\nPress Ctrl+C to stop.\n`);
  if (!values["no-open"] && !process.env.CI) openBrowser(url);
  const shutdown = async () => {
    server.close();
    await closeBrowser();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
