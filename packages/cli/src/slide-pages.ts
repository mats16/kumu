import { realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { readJson } from "@kumu/core/fs";
import { isHtml, htmlManifest } from "@kumu/slides-google/prepare-deck";
import { nodeFs } from "@kumu/core/fs-node";
import { readPageSources } from "@kumu/slides-core/spec/read-pages";
import type { Dict } from "@kumu/elements/theme";
import type { Args } from "./args.ts";
import { out } from "./runtime.ts";
import { need } from "./commands.ts";

export function relativePageFile(deckFile: string) {
  // native は symlink/.. を OS と同じ順で解く。
  const dir = realpathSync.native(dirname(resolve(deckFile)));
  return (name: string) => relative(dir, realpathSync.native(name));
}

/** 書体・画像・composer を読まずに、ページのファイルを並べるだけ（lint の page と同じ順）。 */
export function readDeckPages(file: string) {
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  const { pages, referenceScopes } = readPageSources(resolve(file), nodeFs(), "skip");
  const relativeFile = relativePageFile(file);
  const rows = pages.map(({ page: p, spot, references, file: source }, i) => {
    const kObj = p.kicker && typeof p.kicker === "object" && !Array.isArray(p.kicker) ? p.kicker as Dict : null;
    const kicker = s(p.kicker) ?? s(kObj?.text) ?? s(kObj?.num);
    const kickerBrief = s(p.kicker) ?? ([s(kObj?.num), s(kObj?.text)].filter(Boolean).join(" ") || null);
    const baseFile = relativeFile(source!);
    return {
      baseFile,
      json: { page: i + 1, type: s(p.type) ?? "page", file: spot?.source.file ? relativeFile(spot.source.file) : baseFile, kicker, num: s(p.num), title: s(p.title), lead: s(p.lead),
        takeaway: s(p.takeaway) ?? s((p.takeaway as Dict | undefined)?.text) },
      kickerBrief,
      page: p as Dict,
      spot,
      references,
    };
  });
  return { rows, referenceScopes };
}

async function pageRows(file: string) {
  const fs = nodeFs();
  let path = resolve(file);
  if (!isHtml(file)) {
    try {
      return readDeckPages(file).rows;
    } catch (error) {
      // JSON の読み込みエラーは行番号や参照元を含むので元の診断を残す。
      let data;
      try { data = readJson(file, fs); } catch { throw error; }
      if (!htmlManifest(data)) throw error;
      path = resolve(dirname(file), data.pages[0]);
    }
  }
  const { readHtml } = await import("@kumu/slides-html/source");
  const source = relativePageFile(file)(path);
  return readHtml(path, fs).pages.map(({ title }, i) => ({
    json: { page: i + 1, type: "page", file: source, title, kicker: null, num: null, lead: null, takeaway: null },
    kickerBrief: null,
  }));
}

export async function listPages(a: Args) {
  need(a, 2);
  const rows = await pageRows(a.pos[1]!);
  if (!a.bools.has("--brief")) return out(rows.map((r) => r.json));
  const w = (k: "type" | "file") => Math.max(...rows.map((r) => r.json[k].length));
  return out(rows.map(({ json: p, kickerBrief }) => [`p${p.page}`.padEnd(`p${rows.length}`.length), p.type.padEnd(w("type")), p.file.padEnd(w("file")), kickerBrief ?? p.num ?? "", p.title ?? ""].join("  ").replace(/\s*[\n\v]\s*/g, " ")).join("\n")); // 1 ページを 1 行に保つ
}
