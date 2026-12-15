const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]);

const safeUrl = (url: string) => (/^(https?:|mailto:|#|\/|\.\/|[\w-]+\/)/i.test(url) ? url : "#");

export function inlineHtml(text: string): string {
  const codes: string[] = [];
  const withoutCode = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\uE000${codes.length - 1}\uE000`;
  });
  return escapeHtml(withoutCode)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/==([^=]+)==/g, "<mark>$1</mark>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, url: string) => `<a href="${safeUrl(url)}" target="_blank" rel="noopener">${label}</a>`)
    .replace(/\uE000(\d+)\uE000/g, (_match, index: string) => codes[Number(index)]);
}

function notesInline(text: string): string {
  return inlineHtml(text).replace(/\[([^\]]+)\](?!\()/g, (_match, inner: string) =>
    /^click\b/i.test(inner) ? `<span class="cue">${inner}</span>` : `<span class="dir">[${inner}]</span>`,
  );
}

type Block = { kind: "list" | "para"; lines: string[] };

function blocksOf(notes: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of notes.split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const last = blocks[blocks.length - 1];
    if (!line.trim()) {
      blocks.push({ kind: "para", lines: [] });
    } else if (bullet) {
      if (last?.kind === "list") last.lines.push(bullet[1]);
      else blocks.push({ kind: "list", lines: [bullet[1]] });
    } else if (last?.kind === "para") {
      last.lines.push(line.trim());
    } else {
      blocks.push({ kind: "para", lines: [line.trim()] });
    }
  }
  return blocks.filter((block) => block.lines.length);
}

export function notesHtml(notes: string): string {
  return blocksOf(notes)
    .map((block) =>
      block.kind === "list"
        ? `<ul>${block.lines.map((line) => `<li>${notesInline(line)}</li>`).join("")}</ul>`
        : `<p>${block.lines.map(notesInline).join("<br>")}</p>`,
    )
    .join("");
}
