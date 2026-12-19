import { readFileSync, writeFileSync } from "node:fs";
import { app, BrowserWindow } from "electron";

const [svgFile, scale, outFile, width, height] = process.argv.slice(-5);

app.commandLine.appendSwitch("force-device-scale-factor", scale);
app.dock?.hide();

const page = (svg) => `<!doctype html><style>html, body { margin: 0; overflow: hidden; }</style>${svg}`;

async function render() {
  const win = new BrowserWindow({ width: Number(width), height: Number(height), show: false, frame: false, useContentSize: true });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(readFileSync(svgFile, "utf8")))}`);
  await win.webContents.executeJavaScript("document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))");
  const image = await win.webContents.capturePage();
  writeFileSync(outFile, image.toPNG());
  app.quit();
}

app.whenReady().then(render);
