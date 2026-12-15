import type { Browser } from "playwright";
import { exportPdfs } from "./export.ts";
import { BASE, DECK, MOD, check, chips, newPage, openEditor, shot, slideOf, until } from "./harness.ts";

const DIR = "smoke";

export async function smokeFlows(browser: Browser, home: string) {
  const page = await newPage(browser, "smoke");
  await openEditor(page, "what");
  await shot(page, DIR, "editor");
  await page.locator(".canvas-stage .pd-heading").click();
  check((await chips(page))[0]?.startsWith("Slide 2 title") ?? false, "smoke: clicking the title selects it and puts it on the prompt");
  await page.locator(".canvas-stage .pd-heading").dblclick();
  await page.keyboard.press(`${MOD}+A`);
  await page.keyboard.type("Edited by the smoke run");
  await page.keyboard.press("Escape");
  check(await until("smoke title", () => slideOf(home, "what")?.title === "Edited by the smoke run"), "smoke: editing the title on the slide saves deck.yaml");

  await page.goto(`${BASE}/present/${DECK}#/2`);
  await page.waitForSelector(".present-stage .pd-slide");
  await page.keyboard.press("ArrowRight");
  check(await until("smoke build", () => page.url().endsWith("#/2/1")), "smoke: present mode opens and Right reveals the next build");
  await shot(page, DIR, "present");
  await page.context().close();

  await exportPdfs(10, DECK, "smoke/export");
}
