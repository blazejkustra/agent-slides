import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, shell, type BrowserWindowConstructorOptions, type WebContents } from "electron";
import { BRAND, NAME, envName } from "../brand.ts";
import { useRenderHost } from "../server/browser.ts";
import { AppServer } from "../server/http.ts";
import { Library } from "../server/library.ts";
import { installMenu } from "./menu.ts";
import { electronRenderHost } from "./render.ts";
import { applyLoginShellEnvironment } from "./shellEnv.ts";

const PREFERRED_PORT = 4321;

const WEB_PREFERENCES: BrowserWindowConstructorOptions["webPreferences"] = {
  sandbox: true,
  contextIsolation: true,
  backgroundThrottling: false,
  autoplayPolicy: "no-user-gesture-required",
  plugins: true,
};

let server: AppServer | undefined;
let baseUrl = "";
let editor: BrowserWindow | undefined;

const isOwnPage = (url: string) => Boolean(baseUrl) && (url === baseUrl || url.startsWith(`${baseUrl}/`));
const isPresentPage = (url: string) => isOwnPage(url) && new URL(url).pathname.startsWith("/present/");

function openOutside(url: string) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

function keepInsideApp(contents: WebContents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isOwnPage(url)) return { action: "allow", overrideBrowserWindowOptions: { webPreferences: WEB_PREFERENCES } };
    openOutside(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (win, { url }) => {
    if (isPresentPage(url)) win.setFullScreen(true);
  });
  contents.on("will-navigate", (event, url) => {
    if (isOwnPage(url)) return;
    event.preventDefault();
    openOutside(url);
  });
}

function openEditor() {
  if (editor) {
    editor.show();
    editor.focus();
    return;
  }
  editor = new BrowserWindow({ width: 1440, height: 900, minWidth: 960, minHeight: 600, title: NAME, show: false, webPreferences: WEB_PREFERENCES });
  editor.once("ready-to-show", () => editor?.show());
  editor.on("closed", () => (editor = undefined));
  void editor.loadURL(`${baseUrl}/`);
}

function reopenEditor() {
  if (baseUrl) openEditor();
}

function decksFolder() {
  return path.resolve(process.env[envName("HOME")] ?? path.join(os.homedir(), BRAND.homeFolder));
}

async function startServer(home: string) {
  const library = new Library(home);
  if (!library.list().length) library.createFromSample();
  const appServer = new AppServer(library);
  const port = await appServer.listen(PREFERRED_PORT).catch(() => appServer.listen(0));
  return { appServer, port };
}

async function launch() {
  await Promise.all([applyLoginShellEnvironment(), app.whenReady()]);
  useRenderHost(electronRenderHost);
  const home = decksFolder();
  const started = await startServer(home);
  server = started.appServer;
  baseUrl = `http://127.0.0.1:${started.port}`;
  installMenu(home);
  openEditor();
}

function failToStart(error: unknown) {
  dialog.showErrorBox(`${NAME} could not start`, error instanceof Error ? error.message : String(error));
  app.quit();
}

if (app.requestSingleInstanceLock()) {
  app.on("web-contents-created", (_event, contents) => keepInsideApp(contents));
  app.on("second-instance", reopenEditor);
  app.on("activate", reopenEditor);
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", () => server?.close());
  launch().catch(failToStart);
} else {
  app.quit();
}
