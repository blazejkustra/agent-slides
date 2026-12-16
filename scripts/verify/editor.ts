import path from "node:path";
import type { Browser, Locator, Page } from "playwright";
import { SAMPLE, chips, check, newPage, openEditor, resetDeck, settle, shot, slideOf, step, until, endKey, MOD } from "./harness.ts";

const SELECT_ALL = `${MOD}+A`;
const stage = (page: Page, selector: string) => page.locator(`.canvas-stage ${selector}`);

async function replaceText(page: Page, target: Locator, text: string) {
  await target.dblclick();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type(text);
}

async function editField(page: Page, home: string, engine: string, slide: string, selector: string, field: string, text: string) {
  await openEditor(page, slide);
  await replaceText(page, stage(page, selector), text);
  await page.keyboard.press("Escape");
  const saved = await until(`${slide}.${field}`, () => slideOf(home, slide)?.[field as "title"] === text);
  check(saved, `${engine}: double-click edits the ${field} on slide "${slide}"`);
}

async function selectionBasics(page: Page, home: string, engine: string, dir: string) {
  await openEditor(page, "what");
  const title = stage(page, ".pd-heading");
  await title.click();
  check((await page.locator(".sel-box").count()) === 1, `${engine}: a click draws one selection outline`);
  check(
    (await chips(page)).some((chip) => chip.startsWith("Slide 2 title")),
    `${engine}: the selected title shows as a chip on the agent prompt`,
  );
  check((await page.locator(".sel-handle").count()) === 4, `${engine}: the selection has handles`);
  await shot(page, dir, "select-title");

  await page.keyboard.press("Enter");
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type("What it does");
  await settle(1500);
  const stillEditing = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.isContentEditable ?? false);
  check(stillEditing, `${engine}: typing on the slide keeps editing after the autosave`);
  await page.keyboard.press("Enter");
  check(await until("title saved", () => slideOf(home, "what")?.title === "What it does"), `${engine}: Enter starts editing the selection and saves it`);
  await settle(300);
  check(
    (await chips(page)).some((chip) => chip.startsWith("Slide 2 title")),
    `${engine}: the title stays selected after editing`,
  );
  await page.keyboard.press("Escape");
  check((await chips(page)).length === 0, `${engine}: Escape clears the selection`);

  const bullets = stage(page, ".pd-bullets li");
  await bullets.nth(1).click();
  await bullets.nth(3).click({ modifiers: ["Shift"] });
  const picked = await chips(page);
  check(
    picked.length === 2 && picked[0].startsWith("Slide 2 bullet 2") && picked[1].startsWith("Slide 2 bullet 4"),
    `${engine}: Shift-click selects two bullets (${picked.join(" | ")})`,
  );
  await shot(page, dir, "select-two-bullets");
  const before = slideOf(home, "what")?.bullets ?? [];
  await page.keyboard.press("Delete");
  const removed = await until("bullets deleted", () => slideOf(home, "what")?.bullets?.length === before.length - 2);
  check(removed, `${engine}: Delete removes both selected bullets`);
  await page.keyboard.press(`${MOD}+z`);
  const restored = await until("bullets back", () => JSON.stringify(slideOf(home, "what")?.bullets) === JSON.stringify(before));
  check(restored, `${engine}: one Undo brings both bullets back`);
}

async function bulletSplit(page: Page, home: string, engine: string) {
  await openEditor(page, "what");
  const original = slideOf(home, "what")?.bullets ?? [];
  const bullet = stage(page, ".pd-bullets li").nth(1);
  await bullet.dblclick();
  await page.keyboard.press(await endKey(page));
  await page.keyboard.press("Enter");
  await page.keyboard.type("A bullet added by hand");
  await page.keyboard.press("Escape");
  const expected = [...original.slice(0, 2), "A bullet added by hand", ...original.slice(2)];
  const split = await until("bullet added", () => JSON.stringify(slideOf(home, "what")?.bullets) === JSON.stringify(expected));
  check(split, `${engine}: Enter at the end of a bullet adds one new bullet`);
  await page.keyboard.press(`${MOD}+z`);
  const undone = await until("bullet undone", () => JSON.stringify(slideOf(home, "what")?.bullets) === JSON.stringify(original));
  check(undone, `${engine}: Undo removes the new bullet and its text in one step`);
}

async function everyElementType(page: Page, home: string, engine: string, dir: string) {
  await editField(page, home, engine, "open", ".pd-subtitle", "subtitle", "A tour in ten minutes");
  await editField(page, home, engine, "quote", ".pd-quote", "text", "Spend your time on the story");
  await editField(page, home, engine, "quote", ".pd-author", "author", "Someone wise");
  await editField(page, home, engine, "onefile", ".pd-number", "number", "2 files");
  await editField(page, home, engine, "onefile", ".pd-label", "label", "and one of them is assets");
  await editField(page, home, engine, "motion", ".pd-caption", "caption", "A caption typed by hand");

  await openEditor(page, "format");
  const code = stage(page, ".pd-code");
  await code.dblclick();
  await page.keyboard.press(`${MOD}+End`);
  await page.keyboard.press("End");
  await page.keyboard.type("\n# added line");
  await page.keyboard.press("Escape");
  check(await until("code saved", () => slideOf(home, "format")?.code?.includes("# added line") ?? false), `${engine}: the code block is edited in place`);
  await shot(page, dir, "edit-code");

  await openEditor(page, "motion");
  const media = stage(page, "[data-media]");
  await media.click();
  check(
    (await chips(page)).some((chip) => chip.startsWith("Slide 7 video")),
    `${engine}: clicking a video selects it`,
  );
  const handle = page.locator(".sel-handle.se.is-live");
  const box = await handle.boundingBox();
  const frame = await media.boundingBox();
  if (box && frame) {
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width * 0.8, frame.y + frame.height * 0.8, { steps: 6 });
    await page.mouse.up();
  }
  const resized = await until("media size", () => (slideOf(home, "motion")?.size ?? 100) < 100);
  check(resized, `${engine}: dragging a corner handle resizes the video (size ${slideOf(home, "motion")?.size})`);
  await shot(page, dir, "media-resized");
  await page.getByRole("button", { name: "Fit" }).click();
  const filled = await until("fit cover", async () => slideOf(home, "motion")?.fit === "cover" && (await stage(page, ".pd-media.fit-cover").count()) === 1);
  check(filled, `${engine}: the toolbar switches the video to fill its space`);
  const panFrom = await media.boundingBox();
  if (panFrom) {
    await page.mouse.move(panFrom.x + panFrom.width / 2, panFrom.y + panFrom.height / 2);
    await page.mouse.down();
    await page.mouse.move(panFrom.x + panFrom.width / 2 + 120, panFrom.y + panFrom.height / 2, { steps: 6 });
    await page.mouse.up();
  }
  check(
    await until("focus", () => Boolean(slideOf(home, "motion")?.focus)),
    `${engine}: dragging a filled video moves its crop (${slideOf(home, "motion")?.focus})`,
  );
  await page.getByRole("button", { name: "Reset" }).click();
  check(await until("reset", () => !slideOf(home, "motion")?.size && !slideOf(home, "motion")?.focus), `${engine}: Reset puts the video back to full size`);

  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Replace", exact: true }).click()]);
  await chooser.setFiles(path.join(SAMPLE, "assets", "flow.jpg"));
  check(
    await until("replaced", () => /^assets\/flow-\d+\.jpg$/.test(slideOf(home, "motion")?.media ?? "")),
    `${engine}: Replace swaps the video for an image (${slideOf(home, "motion")?.media})`,
  );
  await shot(page, dir, "media-replaced");
}

async function notesComments(page: Page) {
  const label = page.locator(".notes-comments");
  return (await label.isVisible()) ? Number.parseInt((await label.textContent()) ?? "0", 10) : 0;
}

async function notesAndSlideTogether(page: Page, home: string, engine: string, dir: string) {
  await openEditor(page, "what");
  await stage(page, ".pd-heading").dblclick();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type("Typed on the slide");
  const notes = page.locator(".notes-text");
  await notes.click();
  await notes.press(await endKey(page));
  await page.keyboard.type(" [typed in the notes]");
  await stage(page, ".pd-bullets li").first().dblclick();
  await page.keyboard.press(await endKey(page));
  await page.keyboard.type(" again");
  await page.keyboard.press("Escape");
  const both = await until("slide and notes", () => {
    const slide = slideOf(home, "what");
    return (
      slide?.title === "Typed on the slide" && (slide.notes?.includes("[typed in the notes]") ?? false) && (slide.bullets?.[0].endsWith(" again") ?? false)
    );
  });
  check(both, `${engine}: slide text and speaker notes edited back and forth both save`);

  const length = await notes.evaluate((el: HTMLTextAreaElement) => el.value.length);
  await notes.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(2, 22);
    el.dispatchEvent(new Event("select"));
  });
  await settle(200);
  check(
    (await chips(page)).some((chip) => chip.startsWith("Slide 2 notes")),
    `${engine}: a selected range of notes shows as a chip (notes are ${length} characters)`,
  );
  const before = await notesComments(page);
  await page.getByRole("button", { name: "Comment", exact: true }).first().click();
  await page.keyboard.type("Say this part slower");
  await page.keyboard.press("Enter");
  const counted = await until("notes comment", async () => (await notesComments(page)) === before + 1);
  check(counted, `${engine}: a comment on the notes is counted under the notes (${before} before, ${await notesComments(page)} after)`);
  await shot(page, dir, "notes-comment");
}

async function areaAndComments(page: Page, engine: string, dir: string) {
  await openEditor(page, "loop");
  const slide = (await stage(page, ".pd-slide").boundingBox())!;
  await page.mouse.move(slide.x + slide.width * 0.5, slide.y + slide.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(slide.x + slide.width * 0.97, slide.y + slide.height * 0.9, { steps: 8 });
  await page.mouse.up();
  const picked = await chips(page);
  check(picked.length === 1 && picked[0].startsWith("Slide 5, area"), `${engine}: dragging on the slide selects an area (${picked.join(" | ")})`);
  check((await page.locator(".sel-box.is-inside").count()) >= 1, `${engine}: elements inside the area are outlined`);
  await shot(page, dir, "area");
  const markers = page.locator(".sel-marker");
  const before = await markers.count();
  await page.keyboard.press("c");
  await page.keyboard.type("This picture needs a caption");
  await page.keyboard.press("Enter");
  check(
    await until("comment marker", async () => (await markers.count()) === before + 1),
    `${engine}: the comment shows as a numbered marker on the slide (${before} before, ${await markers.count()} after)`,
  );
  check((await page.locator(".comment-row").count()) >= 1, `${engine}: the comment is listed for the agent`);
  await shot(page, dir, "area-comment");
  await page.locator(".comment-row").first().getByRole("button", { name: "Mark as done" }).click();
  await settle(400);
}

async function keyboardOnly(page: Page, engine: string) {
  await openEditor(page, "quote");
  await page.locator(".notes-text").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  const picked = await chips(page);
  check(picked.length === 1 && /^Slide 3 (text|author)/.test(picked[0]), `${engine}: Tab moves the selection between slide elements (${picked.join(" | ")})`);
  await page.keyboard.press("Escape");
}

async function cursors(page: Page, engine: string) {
  await openEditor(page, "what");
  const cursorOf = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).cursor);
  await stage(page, ".pd-heading").click();
  const checks = [
    ["slide element", await cursorOf(stage(page, ".pd-heading"))],
    ["selection toolbar button", await cursorOf(page.locator(".sel-toolbar button").first())],
    ["chip remove button", await cursorOf(page.locator(".chip-remove").first())],
    ["slide in the list", await cursorOf(page.locator(".thumbs .thumb").first())],
  ];
  const wrong = checks.filter(([, cursor]) => cursor !== "pointer");
  check(
    !wrong.length,
    `${engine}: clickable things show a pointer cursor${wrong.length ? ` (${wrong.map(([name, cursor]) => `${name}: ${cursor}`).join(", ")})` : ""}`,
  );
  const disabled = await page
    .locator("button:disabled")
    .first()
    .evaluate((el) => getComputedStyle(el).cursor);
  check(disabled === "not-allowed", `${engine}: disabled buttons show not-allowed (${disabled})`);
}

export async function editorFlows(browser: Browser, engine: string, home: string) {
  const dir = `${engine}/editor`;
  const page = await newPage(browser, engine);
  const flow = async (name: string, run: () => Promise<unknown>) => {
    await resetDeck(home);
    await step(`${engine}: ${name}`, run);
  };
  await openEditor(page, "what");
  await shot(page, dir, "editor");
  await flow("selection", () => selectionBasics(page, home, engine, dir));
  await flow("bullet split", () => bulletSplit(page, home, engine));
  await flow("every element type", () => everyElementType(page, home, engine, dir));
  await flow("notes and slide together", () => notesAndSlideTogether(page, home, engine, dir));
  await flow("area and comments", () => areaAndComments(page, engine, dir));
  await flow("keyboard only", () => keyboardOnly(page, engine));
  await flow("cursors", () => cursors(page, engine));
  await flow("history", async () => {
    await page.locator('button[title="History"]').click();
    await page.waitForSelector(".history-list");
    await shot(page, dir, "history");
    await page.keyboard.press("Escape");
  });
  await page.context().close();
}
