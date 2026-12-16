import { realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { nodeFs } from "@kumu/core/fs-node";
import type { Args } from "./args.ts";
import { out } from "./runtime.ts";
import { need } from "./commands.ts";

export function relativePageFile(deckFile: string) {
  // native は symlink/.. を OS と同じ順で解く。
  const dir = realpathSync.native(dirname(resolve(deckFile)));
  return (name: string) => relative(dir, realpathSync.native(name));
}

async function pageRows(file: string) {
  const fs = nodeFs();
  const path = resolve(file);
  const { readHtml } = await import("@kumu/slides-html/source");
  const source = relativePageFile(file)(path);
  return readHtml(path, fs).pages.map(({ title }, i) => ({
    page: i + 1, type: "page", file: source, title, kicker: null, num: null, lead: null, takeaway: null,
  }));
}

export async function listPages(a: Args) {
  need(a, 2);
  const rows = await pageRows(a.pos[1]!);
  if (!a.bools.has("--brief")) return out(rows);
  const width = `p${rows.length}`.length;
  return out(rows.map((p) => [`p${p.page}`.padEnd(width), p.type, p.file, p.kicker ?? "", p.title ?? ""]
    .join("  ").replace(/\s*[\n\v]\s*/g, " ")).join("\n")); // 1 ページを 1 行に保つ
}
