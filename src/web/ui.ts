import { NAME } from "../brand.ts";
import { h } from "./dom.ts";

const ICON_PATHS: Record<string, string> = {
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3",
  play: "M7 4v16l13-8z",
  share: "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13",
  download: "M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4M7 10l5 5 5-5M12 15V3",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01",
  plus: "M12 5v14M5 12h14",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  copy: "M8 8h12v12H8zM4 16V4h12",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff:
    "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  image: "M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
  send: "M5 12h14M13 6l6 6-6 6",
  stop: "M7 7h10v10H7z",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  left: "M15 18l-6-6 6-6",
  right: "M9 18l6-6-6-6",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  notes: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5",
  check: "M5 12l5 5L20 7",
  pencil: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
  comment: "M4 5h16v11H10l-5 4v-4H4z",
  close: "M6 6l12 12M18 6 6 18",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
};

export function icon(name: keyof typeof ICON_PATHS | string) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICON_PATHS[name] ?? "");
  svg.append(path);
  return svg;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string, kind: "info" | "error" = "info", ms = 4000) {
  document.querySelector(".toast")?.remove();
  clearTimeout(toastTimer);
  const el = h("div", { class: `toast ${kind === "error" ? "error" : ""}`, role: "status" }, message);
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), ms);
}

export function openDialog(build: (close: () => void) => HTMLElement, onClose?: () => void) {
  const backdrop = h("div", { class: "dialog-backdrop" });
  const close = () => {
    backdrop.remove();
    document.removeEventListener("keydown", onKey, true);
    onClose?.();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  };
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", onKey, true);
  const dialog = build(close);
  dialog.classList.add("dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);
  document.body.append(backdrop);
  dialog.querySelector<HTMLElement>("[autofocus], input, textarea, button.primary")?.focus();
  return close;
}

export type MenuItem = { label: string; hint?: string; action: () => void };

export function menuButton(button: HTMLButtonElement, items: () => MenuItem[]) {
  const list = h("div", { class: "menu-list", role: "menu", hidden: true });
  const wrap = h("div", { class: "menu" }, button, list);
  const hide = () => {
    list.hidden = true;
    document.removeEventListener("mousedown", outside, true);
  };
  const outside = (event: MouseEvent) => {
    if (!wrap.contains(event.target as Node)) hide();
  };
  button.setAttribute("aria-haspopup", "menu");
  button.addEventListener("click", () => {
    if (!list.hidden) return hide();
    list.replaceChildren(
      ...items().map((item) =>
        h("button", { role: "menuitem", onclick: () => (hide(), item.action()) }, item.label, item.hint ? h("small", {}, item.hint) : null),
      ),
    );
    list.hidden = false;
    document.addEventListener("mousedown", outside, true);
  });
  return wrap;
}

export const PRESENT_KEYS: [string, string][] = [
  ["Right, Space, click", "Next build or slide"],
  ["Left", "Back"],
  ["Home / End", "First / last slide"],
  ["Number, then Enter", "Jump to that slide"],
  ["F", "Fullscreen"],
  ["S", "Presenter window: notes, next slide, timer"],
  ["B", "Black screen"],
  ["?", "Show or hide these keys"],
  ["Esc", "Leave fullscreen"],
];

export function keysTable(rows: [string, string][]) {
  return h(
    "table",
    { class: "keys" },
    ...rows.map(([keys, what]) => h("tr", {}, h("td", {}, ...keys.split(", ").flatMap((key, i) => [i ? ", " : "", h("kbd", {}, key)])), h("td", {}, what))),
  );
}

const WELCOME_STEPS: [string, string][] = [
  ["Create a deck", "On the home page, start a blank deck or a copy of the tour. Each deck is a folder with a deck.yaml file."],
  [
    "Talk to the agent",
    'Use the panel on the right: "tighten slide 4", "move the numbers into the notes", "add a slide about pricing". Changes appear live, and every turn can be undone.',
  ],
  ["Edit by hand", "Click any text on the slide to edit it. Speaker notes sit right under the slide, so you can change both at once."],
  ["Present", "Press Present, then F for fullscreen and S for the presenter window with notes, next slide and timer. ? shows every key."],
  ["Export a PDF", "Export gives you the slides, or a handout with the notes under each slide."],
  ["Share", "Share publishes a read-only link, with or without your notes. Publish again to update the same link."],
];

export function welcomeDialog(close: () => void) {
  return h(
    "div",
    {},
    h("h2", {}, `Welcome to ${NAME}`),
    h("p", {}, `${NAME} makes slide decks you can steer by talking to an agent. Here is everything you need in a minute.`),
    h("ol", { class: "steps" }, ...WELCOME_STEPS.map(([title, text]) => h("li", {}, h("div", {}, h("b", {}, title), h("span", {}, text))))),
    h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: close }, "Start")),
  );
}
