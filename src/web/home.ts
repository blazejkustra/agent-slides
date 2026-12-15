import "./styles/app.css";
import { NAME, settingKey } from "../brand.ts";
import type { Deck } from "../core/deck.ts";
import { api, assetBase } from "./api.ts";
import { applyAppearance, h, readSetting, writeSetting } from "./dom.ts";
import { mountScaled, renderFinal } from "./render.ts";
import { icon, openDialog, toast, welcomeDialog } from "./ui.ts";

type Summary = { id: string; title: string; slides: number; modified: number; error?: string };

const when = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

async function thumbnail(id: string, host: HTMLElement) {
  try {
    const info = await api<{ deck: Deck }>(`/api/decks/${encodeURIComponent(id)}`);
    const first = info.deck.slides[0];
    if (first) mountScaled(host, renderFinal(first, info.deck, { assetBase: assetBase(id), thumbnail: true }));
  } catch {}
}

function deckRow(deck: Summary) {
  const thumb = h("div", { class: "slide-host home-thumb" });
  const row = h(
    "a",
    { class: "home-deck", href: `/edit/${encodeURIComponent(deck.id)}` },
    thumb,
    h(
      "div",
      { class: "home-deck-text" },
      h("b", {}, deck.title),
      h(
        "span",
        {},
        deck.error ? `deck.yaml has an error: ${deck.error}` : `${deck.slides} slide${deck.slides === 1 ? "" : "s"}, edited ${when(deck.modified)}`,
      ),
      h("code", {}, deck.id),
    ),
  );
  if (!deck.error) requestAnimationFrame(() => thumbnail(deck.id, thumb));
  return row;
}

function newDeckDialog(close: () => void) {
  const title = h("input", { class: "field", value: "", placeholder: "My talk", autofocus: true });
  const sample = h("input", { type: "checkbox", id: "from-sample" });
  const create = async () => {
    try {
      const { id } = await api<{ id: string }>("/api/decks", { title: title.value, from: sample.checked ? "sample" : "blank" });
      location.href = `/edit/${encodeURIComponent(id)}`;
    } catch (error) {
      toast((error as Error).message, "error");
    }
  };
  title.addEventListener("keydown", (event) => event.key === "Enter" && create());
  return h(
    "div",
    {},
    h("h2", {}, "New deck"),
    h("p", {}, "Give it a working title. You can ask the agent to write the first slides once it's open."),
    h("label", { class: "row" }, "Title", title),
    h("label", { class: "check", for: "from-sample" }, sample, `Start from a copy of the ${NAME} tour`),
    h(
      "div",
      { class: "actions" },
      h("button", { class: "btn", onclick: close }, "Cancel"),
      h("button", { class: "btn primary", onclick: create }, "Create deck"),
    ),
  );
}

function importDialog(close: () => void) {
  const file = h("input", { class: "field", placeholder: "~/talks/my-talk/index.html", autofocus: true });
  const run = async () => {
    try {
      const { id } = await api<{ id: string }>("/api/import", { path: file.value.trim() });
      location.href = `/edit/${encodeURIComponent(id)}`;
    } catch (error) {
      toast((error as Error).message, "error");
    }
  };
  file.addEventListener("keydown", (event) => event.key === "Enter" && run());
  return h(
    "div",
    {},
    h("h2", {}, "Import an HTML deck"),
    h(
      "p",
      {},
      `${NAME} reads each <section> as a slide: its heading, list items, first image or video, and the speaker notes in <aside class="notes">. Styling and custom animation stay behind; ask the agent to rebuild what you miss.`,
    ),
    h("label", { class: "row" }, "Path to the deck's HTML file or folder", file),
    h("div", { class: "actions" }, h("button", { class: "btn", onclick: close }, "Cancel"), h("button", { class: "btn primary", onclick: run }, "Import")),
  );
}

function showWelcome() {
  openDialog(welcomeDialog, () => writeSetting(settingKey("welcomed"), "1"));
}

async function start() {
  applyAppearance();
  const app = document.getElementById("app") as HTMLElement;
  const { home, decks } = await api<{ home: string; decks: Summary[] }>("/api/decks");
  app.replaceChildren(
    h(
      "div",
      { class: "home" },
      h(
        "header",
        { class: "home-head" },
        h("div", {}, h("h1", {}, NAME), h("p", {}, "Presentations you build by talking to an agent.")),
        h(
          "div",
          { class: "home-actions" },
          h("button", { class: "btn quiet", onclick: showWelcome }, icon("help"), "How it works"),
          h("button", { class: "btn", onclick: () => openDialog(importDialog) }, "Import HTML deck"),
          h("button", { class: "btn primary", onclick: () => openDialog(newDeckDialog) }, icon("plus"), "New deck"),
        ),
      ),
      h("section", { class: "home-list" }, ...decks.map(deckRow)),
      h("p", { class: "home-foot" }, "Decks live in ", h("code", {}, home), ". Each one is a folder you can open in any editor or keep in git."),
    ),
  );
  if (!readSetting(settingKey("welcomed"))) showWelcome();
}

start().catch((error: unknown) => toast((error as Error).message, "error", 10_000));
