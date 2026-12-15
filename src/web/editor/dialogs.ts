import { NAME } from "../../brand.ts";
import { api, type Settings } from "../api.ts";
import { h } from "../dom.ts";
import { openDialog, toast } from "../ui.ts";
import type { EditorContext } from "./context.ts";

const ACTOR_NAMES: Record<string, string> = { you: "You", agent: "Agent", file: "File" };

const ago = (ms: number) => {
  const seconds = Math.round((Date.now() - ms) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  return new Date(ms).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
};

export async function showHistory(ctx: EditorContext) {
  const { entries, cursor } = await ctx.api.history();
  openDialog((close) => {
    const rows = entries
      .map((entry, index) => ({ entry, index }))
      .reverse()
      .map(({ entry, index }) =>
        h(
          "li",
          { class: `history-row${index === cursor ? " is-current" : ""}${index > cursor ? " is-undone" : ""}` },
          h("span", { class: `actor actor-${entry.actor}` }, ACTOR_NAMES[entry.actor] ?? entry.actor),
          h("span", { class: "history-label" }, entry.label),
          h("span", { class: "history-time" }, ago(entry.at)),
          index === cursor
            ? h("span", { class: "history-now" }, "Current")
            : h("button", { class: "btn quiet small", onclick: async () => (await ctx.api.restore(entry.n), close()) }, "Restore"),
        ),
      );
    return h(
      "div",
      { class: "history-dialog" },
      h("h2", {}, "History"),
      h("p", {}, "Every change, yours and the agent's. Restoring makes a new version, so nothing here is lost."),
      h("ol", { class: "history-list" }, ...rows),
      h("div", { class: "actions" }, h("button", { class: "btn", onclick: close }, "Close")),
    );
  });
}

function settingsFields(settings: Settings) {
  const domain = h("input", { class: "field", value: settings.shareDomain ?? "", placeholder: "example.com" });
  const account = h("input", { class: "field", value: settings.cloudflareAccountId ?? "", placeholder: "Only needed if your login has several accounts" });
  const block = h(
    "details",
    { class: "share-settings", open: !settings.shareDomain },
    h("summary", {}, settings.shareDomain ? `Publishing to *.${settings.shareDomain}` : "Set up publishing"),
    h(
      "p",
      {},
      `${NAME} publishes a static copy of the deck to Cloudflare Workers on your own account, at a random subdomain of a domain you have there. Sign in once with `,
      h("code", {}, "npx wrangler login"),
      ".",
    ),
    h("label", { class: "row" }, "Domain on your Cloudflare account", domain),
    h("label", { class: "row" }, "Cloudflare account id", account),
  );
  const save = () => api<Settings>("/api/settings", { shareDomain: domain.value, cloudflareAccountId: account.value });
  return { block, save };
}

export function showShare(ctx: EditorContext) {
  openDialog(
    (close) => {
      const notes = h("input", { type: "checkbox", id: "share-notes", checked: ctx.share.includeNotes });
      const status = h("div", { class: "share-status" });
      const log = h("pre", { class: "share-log", hidden: true });
      const fields = settingsFields(ctx.settings);
      const publishButton = h("button", { class: "btn primary" }, ctx.share.url ? "Publish again" : "Publish");
      const showUrl = (url: string, when?: number) =>
        status.replaceChildren(
          h("a", { href: url, target: "_blank", rel: "noopener" }, url),
          h("button", { class: "btn quiet small", onclick: () => navigator.clipboard.writeText(url).then(() => toast("Link copied")) }, "Copy link"),
          when ? h("small", {}, `Last published ${new Date(when).toLocaleString()}`) : "",
        );
      if (ctx.share.url) showUrl(ctx.share.url, ctx.share.publishedAt);
      const preview = async () => {
        try {
          const { url } = await ctx.api.buildShare(notes.checked);
          window.open(url, "_blank");
        } catch (error) {
          toast((error as Error).message, "error");
        }
      };
      const run = async () => {
        publishButton.disabled = true;
        log.hidden = false;
        log.textContent = "";
        try {
          ctx.settings = await fields.save();
          const state = await ctx.api.publish(notes.checked);
          ctx.share = state;
          if (state.url) showUrl(state.url, state.publishedAt);
          publishButton.textContent = "Publish again";
          toast("Published. The link shows the deck as it is now.");
        } catch (error) {
          toast((error as Error).message, "error", 8000);
        } finally {
          publishButton.disabled = false;
        }
      };
      publishButton.addEventListener("click", run);
      shareLog = log;
      return h(
        "div",
        { class: "share-dialog" },
        h("h2", {}, "Share a read-only link"),
        h(
          "p",
          {},
          "Anyone with the link sees the slides as they are when you publish. Search engines are asked not to index it. Publish again to update the same link.",
        ),
        h("label", { class: "check", for: "share-notes" }, notes, "Include speaker notes"),
        fields.block,
        status,
        log,
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn quiet", onclick: preview }, "Preview locally"),
          h("button", { class: "btn", onclick: close }, "Close"),
          publishButton,
        ),
      );
    },
    () => (shareLog = undefined),
  );
}

let shareLog: HTMLElement | undefined;

export function appendShareLog(line: string) {
  if (!shareLog) return;
  shareLog.textContent += `${line}\n`;
  shareLog.scrollTop = shareLog.scrollHeight;
}

export async function exportPdf(ctx: EditorContext, kind: "slides" | "handout") {
  toast(kind === "slides" ? "Exporting slides to PDF" : "Exporting slides with notes to PDF", "info", 20_000);
  try {
    const { url, file } = await ctx.api.exportPdf(kind);
    window.open(url, "_blank");
    toast(`Saved ${file}`, "info", 6000);
  } catch (error) {
    toast((error as Error).message, "error", 8000);
  }
}
