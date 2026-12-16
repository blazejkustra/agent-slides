import { readFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { BRAND } from "../../src/brand.ts";
import type { Comment } from "../../src/core/comments.ts";
import { BASE, DECK, check, chips, deckFile, newPage, openEditor, postJson, settle, shot, slideOf, until } from "./harness.ts";

const DIR = "agent";
const TURN_MS = 300_000;

async function runTurn(page: Page, prompt: string, name: string) {
  const turns = await page.locator(".turn").count();
  await page.locator(".agent-input").fill(prompt);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".turn-foot.working", { timeout: 30_000 });
  await settle(4000);
  await shot(page, DIR, `${name}-working`);
  await page.waitForFunction((count) => document.querySelectorAll(".turn:not(.status-running)").length > count, turns, { timeout: TURN_MS });
  await settle(1200);
  await shot(page, DIR, `${name}-after`);
  const turn = page.locator(".turn").last();
  const errors = await turn.locator(".agent-step.has-error small, .turn-error").allTextContents();
  check(
    !errors.some((error) => /only change files/i.test(error)),
    `agent ${name}: no "can only change files" error (${errors.join(" | ") || "no tool errors"})`,
  );
  check(!(await turn.evaluate((el) => el.classList.contains("status-error"))), `agent ${name}: the turn finished without an error`);
  return turn;
}

async function shorterQuote(page: Page, home: string) {
  await openEditor(page, "quote");
  await page.locator(".canvas-stage .pd-quote").click();
  const picked = await chips(page);
  check(picked[0]?.startsWith("Slide 3 text") ?? false, `agent shorter: the quote is selected and shown as a chip (${picked.join(" | ")})`);
  const before = slideOf(home, "quote")?.text ?? "";
  const turn = await runTurn(page, "Make this shorter. Keep the word story.", "shorter");
  check(
    (await turn.locator(".turn-chips .context-chip").allTextContents()).some((chip) => chip.startsWith("Slide 3 text")),
    "agent shorter: the turn shows what was selected",
  );
  const after = slideOf(home, "quote")?.text ?? "";
  check(
    after !== before && after.length < before.length && /story/i.test(after),
    `agent shorter: only the selected text got shorter ("${before}" to "${after}")`,
  );
  check(slideOf(home, "what")?.title === "What Agent Slides does", "agent shorter: other slides were left alone");
  const undo = turn.getByRole("button", { name: "Undo these changes" });
  if (!(await undo.count())) return check(false, "agent shorter: the turn offers Undo these changes");
  await undo.click();
  check(await until("undo turn", () => slideOf(home, "quote")?.text === before), "agent shorter: Undo these changes restores the quote");
  await shot(page, DIR, "shorter-undone");
}

async function moveToNotes(page: Page, home: string) {
  await openEditor(page, "what");
  const bullets = slideOf(home, "what")?.bullets ?? [];
  await page.locator(".canvas-stage .pd-bullets li").nth(3).click();
  await runTurn(page, "Move this to the notes.", "move-to-notes");
  const slide = slideOf(home, "what");
  check(slide?.bullets?.length === bullets.length - 1 && !slide.bullets.includes(bullets[3]), "agent move-to-notes: the selected bullet left the slide");
  check(/PDF/i.test(slide?.notes ?? ""), "agent move-to-notes: its point is now in the notes");
}

async function handleComment(page: Page, home: string) {
  await openEditor(page, "onefile");
  await page.locator(".canvas-stage .pd-number").click();
  await page.keyboard.press("c");
  await page.keyboard.type("Write the number as a word: One file");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".comment-row");
  await shot(page, DIR, "comment-before");
  const turns = await page.locator(".turn").count();
  await page.getByRole("button", { name: "Ask the agent to handle them" }).click();
  await page.waitForFunction((count) => document.querySelectorAll(".turn:not(.status-running)").length > count, turns, { timeout: TURN_MS });
  await settle(1500);
  await shot(page, DIR, "comment-after");
  check(/one file/i.test(slideOf(home, "onefile")?.number ?? ""), `agent comment: the commented number was changed (${slideOf(home, "onefile")?.number})`);
  const saved = JSON.parse(readFileSync(path.join(home, DECK, BRAND.dataDir, "comments.json"), "utf8")) as { comments: Comment[] };
  const resolved = saved.comments.find((comment) => comment.text.startsWith("Write the number"))?.resolved;
  check(resolved?.by === "agent", `agent comment: the agent resolved the comment (${resolved?.reply ?? "not resolved"})`);
  check((await page.locator(".comment-row").count()) === 0, "agent comment: the comment list is empty afterwards");
}

async function clearComments() {
  const info = (await (await fetch(`${BASE}/api/decks/${DECK}`)).json()) as { comments?: Comment[] };
  for (const comment of info.comments ?? []) await postJson(`/api/decks/${DECK}/comments/${comment.id}/delete`, {});
}

export async function agentFlows(browser: Browser, home: string) {
  await clearComments();
  const page = await newPage(browser, "agent", { video: `${DIR}/video` });
  await openEditor(page, "quote");
  await shot(page, DIR, "before");
  const before = deckFile(home);
  await shorterQuote(page, home);
  await moveToNotes(page, home);
  await handleComment(page, home);
  check(deckFile(home) !== before, "agent: the deck changed on disk during the agent runs");
  await page.context().close();
}
