// フロントマター付きの Markdown から、座標を持たない DocumentIR を作る。
import { defaultFs, inputFile, trackingFs } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins } from "@kumu/core/origin";
import { requireId, validateReferences } from "@kumu/core/references";
import { frontmatter } from "./frontmatter.ts";
import { Doc } from "./doc.ts";
import { parseMarkdown, type MdOptions } from "./md.ts";
import { validateDocument } from "./schema.ts";
import { defaultTheme, themeIndex, themeNamed } from "./theme.ts";

export type CompileDocumentOptions = MdOptions & {
  /** false はテーマを解かず、本文の構造はすべて残す（照合用ダンプ）。 */
  resolveTheme?: boolean;
};
export function compileDocument(path: string, options: CompileDocumentOptions = {}): Doc {
  return compileDocumentWithManifest(path, options).document;
}

/** 書き出し先と本文を同じ doc.md から取り、Google の ID は文書の IR に含めない。 */
export function compileDocumentWithManifest(path: string, options: CompileDocumentOptions = {}) {
  const reads = new Set<string>(), fs = trackingFs(options.fs ?? defaultFs, reads);
  const source = inputFile(path, () => fs.realpath(path)), base = fs.dirname(source);
  const { data, body, markdown } = frontmatter(inputFile(path, () => fs.readText(source)), path);
  const meta = validateDocument(data, path);
  const themeName = meta.theme ?? options.defaultTheme ?? "standard";
  const theme = options.applyTheme === false || options.resolveTheme === false ? defaultTheme() : themeNamed(themeName, themeIndex(options.themeFiles ?? []), fs);
  const d = new Doc(meta.name, { ...options, fs, theme, base, lang: options.lang ?? meta.lang });
  d.themeName = themeName;
  d.meta = Object.fromEntries(Object.entries(meta).filter(([k, v]) => !["cover", "suppress"].includes(k) && (typeof v === "string" || Array.isArray(v)))) as Doc["meta"];
  if (meta.suppress) d.suppress = meta.suppress;
  if (meta.refs !== undefined) {
    const file = fs.resolve(base, meta.refs);
    const data = inputFile(meta.refs, () => JSON.parse(fs.readText(file)));
    attachOrigins(data, file);
    d.refs = validateReferences(data, { file, pointer: "" }, meta.refs);
  }
  d.manifestFile = path;
  d.origin = { file: path, pointer: "/cover" };
  if (meta.cover) d.cover(meta.cover.lines, meta.cover.left ?? null, meta.cover.logo ?? options.logo ?? null);
  if (meta.title) { d.origin = { file: path, pointer: "/title" }; d.para(meta.title, "TITLE"); }
  if (meta.subtitle) { d.origin = { file: path, pointer: "/subtitle" }; d.para(meta.subtitle, "SUBTITLE"); }
  try { parseMarkdown(d, markdown, path); } catch (error) {
    if (error instanceof KumuError) throw new KumuError(error.message, error.origin ?? d.origin);
    throw error;
  }
  for (const b of d.factBindings) {
    if (!d.refs) throw new KumuError("Missing refs in doc.md. Set refs to the ledger path before linking facts with <!-- facts: … -->.", b.origin);
    for (const id of b.ids) requireId(id, d.refs.facts ?? {}, "facts", b.origin);
  }
  // 監視用の不在候補は、複製する実ファイル一覧に混ぜない。
  d.readFiles = [...new Set([...reads, ...d.readFiles])].filter((file) => fs.exists(file));
  return { document: d, manifest: meta, body, markdown };
}
