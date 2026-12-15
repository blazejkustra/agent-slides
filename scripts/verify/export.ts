import { execFileSync } from "node:child_process";
import { cpSync } from "node:fs";
import path from "node:path";
import { DECK, check, folder, pdfPages, postJson, skip } from "./harness.ts";

function hasTool(name: string) {
  try {
    execFileSync("which", [name], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function bottomRowDark(file: string) {
  const pgm = execFileSync("pdftoppm", ["-q", "-gray", "-r", "10", "-f", "3", "-l", "3", "-singlefile", file]);
  const [, width] = /^P5\s+(\d+)\s+(\d+)\s+\d+\s/.exec(pgm.subarray(0, 40).toString("latin1"))?.map(Number) ?? [];
  return [...pgm.subarray(pgm.length - width, pgm.length)].some((value) => value < 250);
}

export async function exportPdfs(expectedPages: number, id = DECK, label = "export"): Promise<Record<string, string>> {
  const dir = folder(label);
  const files: Record<string, string> = {};
  for (const kind of ["slides", "handout"] as const) {
    const { file } = await postJson<{ file: string }>(`/api/decks/${id}/export`, { kind });
    const target = path.join(dir, `${kind}.pdf`);
    cpSync(file, target);
    files[kind] = target;
    const pages = pdfPages(target);
    check(pages === expectedPages, `${label}: ${kind} PDF has one page per visible slide (${pages} of ${expectedPages})`);
  }
  if (!hasTool("pdftoppm") || !hasTool("pdftotext")) {
    skip(`${label}: poppler is not installed, so the PDFs were not rendered to PNG or read back`);
    return files;
  }
  for (const [kind, file] of Object.entries(files)) execFileSync("pdftoppm", ["-q", "-png", "-r", "40", file, path.join(dir, `${kind}-page`)]);
  check(bottomRowDark(files.slides), `${label}: slides PDF fills the page down to the bottom edge`);
  const slidesText = execFileSync("pdftotext", ["-layout", files.slides, "-"], { encoding: "utf8" });
  const handoutText = execFileSync("pdftotext", ["-layout", files.handout, "-"], { encoding: "utf8" });
  check(/Talks you build/.test(slidesText) || id !== DECK, `${label}: slides PDF has real text (it reads back with pdftotext)`);
  check(/Slide 1 of/.test(handoutText), `${label}: handout PDF numbers the slides and carries the notes`);
  return files;
}
