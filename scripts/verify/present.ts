import type { Browser, Page } from "playwright";
import { BASE, DECK, check, newPage, settle, shot, until } from "./harness.ts";

const playing = (page: Page) => page.evaluate(() => [...document.querySelectorAll("video")].some((video) => !video.paused && video.currentTime > 0));
const hashOf = (page: Page) => page.url().split("#")[1] ?? "";

export async function presentFlows(browser: Browser, engine: string) {
  const dir = `${engine}/present`;
  const page = await newPage(browser, engine, { width: 1280, height: 720, video: `${engine}/present/video` });
  await page.goto(`${BASE}/present/${DECK}#/2`);
  await page.waitForSelector(".present-stage .pd-slide");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  check(await until("build 2", () => hashOf(page) === "/2/2"), `${engine}: Right reveals builds one at a time (${hashOf(page)})`);
  await shot(page, dir, "build");
  await page.keyboard.press("?");
  check(await page.locator(".present-help").isVisible(), `${engine}: ? shows the keys`);
  await shot(page, dir, "help");
  await page.keyboard.press("?");

  const [presenter] = await Promise.all([page.waitForEvent("popup"), page.keyboard.press("s")]);
  await presenter.setViewportSize({ width: 1280, height: 800 });
  await presenter.waitForSelector(".p-current .pd-slide");
  await settle(500);
  await presenter.keyboard.press("ArrowRight");
  check(
    await until("presenter drives audience", () => hashOf(page) === "/2/3"),
    `${engine}: Right in the presenter window moves the audience window (${hashOf(page)})`,
  );
  await page.keyboard.press("ArrowLeft");
  const back = await until("audience drives presenter", async () => (await presenter.locator(".p-build").textContent())?.includes("2") ?? false);
  check(back, `${engine}: Left in the audience window moves the presenter window too`);
  const label = await presenter.locator(".p-position").textContent();
  check(label === "Slide 2 of 10", `${engine}: presenter shows the slide count (${label})`);
  await shot(presenter, dir, "presenter");

  await page.keyboard.press("7");
  await page.keyboard.press("Enter");
  check(await until("video plays", () => playing(page)), `${engine}: the video plays on slide 7`);
  await presenter.bringToFront();
  await settle(1500);
  check(await playing(page), `${engine}: the video keeps playing while the presenter window has focus`);
  await shot(presenter, dir, "presenter-video");
  await page.bringToFront();
  await page.keyboard.press("f");
  const full = await until("fullscreen", () => page.evaluate(() => Boolean(document.fullscreenElement)), 3000);
  if (full) {
    check(true, `${engine}: F enters fullscreen`);
    await settle(800);
    check(await playing(page), `${engine}: the video keeps playing in fullscreen`);
    await page.keyboard.press("f");
    check(await until("left fullscreen", () => page.evaluate(() => !document.fullscreenElement), 3000), `${engine}: F again leaves fullscreen`);
  } else {
    check(false, `${engine}: F enters fullscreen`);
  }
  await shot(page, dir, "video");
  await page.keyboard.press("b");
  check(await page.locator(".blackout").isVisible(), `${engine}: B blacks out the screen`);
  await page.keyboard.press("b");
  await page.context().close();
}

export async function viewerFlows(browser: Browser, engine: string, base: string, label: string) {
  for (const dark of [false, true]) {
    for (const width of [1440, 390]) {
      const page = await newPage(browser, engine, { width, height: width > 600 ? 900 : 844, dark });
      await page.goto(`${base}#/7`);
      await page.waitForSelector(".viewer-slide .pd-slide");
      await settle(900);
      const name = `${width}-${dark ? "dark" : "light"}`;
      await shot(page, `${engine}/${label}`, name);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      check(!overflow, `${engine}: ${label} page has no sideways scroll at ${width}px ${dark ? "dark" : "light"}`);
      check(await until("shared video", () => playing(page)), `${engine}: ${label} video on slide 7 plays at ${width}px ${dark ? "dark" : "light"}`);
      await page.context().close();
    }
  }
}

export async function appearance(browser: Browser, engine: string) {
  const dir = `${engine}/appearance`;
  const page = await newPage(browser, engine, { dark: true });
  await page.goto(`${BASE}/edit/${DECK}#slide=format`);
  await page.waitForSelector(".canvas-stage .pd-slide");
  await page.locator(".canvas-stage .pd-heading").click();
  await settle(500);
  await shot(page, dir, "editor-dark");
  await page.goto(`${BASE}/`);
  await page.waitForSelector(".home-deck");
  await settle(500);
  await shot(page, dir, "home-dark");
  await page.context().close();
  const light = await newPage(browser, engine, { firstRun: true });
  await light.goto(`${BASE}/`);
  await light.waitForSelector(".dialog");
  await shot(light, dir, "welcome");
  await light.context().close();
}
