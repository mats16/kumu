import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { isRefsFile } from "@kumu/core/references";
import { slideLinks, jsonMetadata, jsonSource, markdownSource, type Extracted, type Kind, type Metadata } from "./extract.ts";

export type Target = { type: "directory" | "ledger"; path: string };
export type Issue = { file: string; message: string; kind?: Kind };

export function discover(target: Target, errors: Issue[]) {
  const json: string[] = [], markdown = new Set<string>();
  if (target.type === "ledger") json.push(target.path);
  else walk(target.path, json, markdown, errors);
  return { json: json.sort(), markdown };
}

const isJson = (path: string) => /\.json$/i.test(path);
const isMarkdown = (path: string) => /\.md$/i.test(path);
const excluded = (name: string) => name.startsWith(".") || name === "node_modules";

function walk(dir: string, json: string[], markdown: Set<string>, errors: Issue[]) {
  let items;
  try { items = readdirSync(dir, { withFileTypes: true }); }
  catch (e) { errors.push({ file: dir, message: `Cannot read directory (${(e as Error).message})` }); return; }
  for (const item of items) {
    if (excluded(item.name)) continue;
    const path = join(dir, item.name);
    if (item.isDirectory()) walk(path, json, markdown, errors);
    else if (item.isFile() && isJson(path)) json.push(path);
    else if (item.isFile() && isMarkdown(path)) markdown.add(path);
  }
}

// 一覧では直下の原稿の情報だけを読み、本文の抽出や索引の更新はしない。
export function readFolderMetadata(dir: string) {
  const files = new Map<string, Metadata>();
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((item) => item.isFile() && !excluded(item.name) && isJson(item.name)).map((item) => item.name).sort();
  for (const name of names) {
    const path = join(dir, name);
    let value: unknown;
    try { value = JSON.parse(readFileSync(path, "utf8")); } catch { continue; }
    const meta = jsonMetadata(value);
    if (meta) files.set(path, meta);
  }
  return files;
}

export function readSource(path: string, type: Target["type"], errors: Issue[]): Extracted | undefined {
  const markdown = type === "directory" && isMarkdown(path);
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (e) { errors.push({ file: path, kind: markdown ? "docs" : undefined, message: `Cannot read file (${(e as Error).message})` }); return; }
  if (markdown) {
    try { return markdownSource(text, path); }
    catch (e) { errors.push({ file: path, kind: "docs", message: (e as Error).message }); return; }
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
    if (type === "ledger" && !isRefsFile(value)) throw new KumuError("Not a ledger");
    return jsonSource(value, path);
  } catch (e) {
    const refs = value !== undefined ? isRefsFile(value) : /(?:refs|references)\/v1|"kind"\s*:\s*"(?:refs|references)"/.test(text);
    const kind = refs ? "refs" : /"(slides|canvas|docs)\/v1"/.exec(text)?.[1] as Kind | undefined;
    if (type === "ledger" && value !== undefined && !refs) throw new KumuError(`${path} is not a ledger. Pass a refs/v1 file`);
    if (type === "ledger" || kind) errors.push({ file: path, kind, message: (e instanceof SyntaxError ? "Invalid JSON: " : "") + (e as Error).message });
  }
}

// 実在する別表記だけを揃える。リンクの展開で探索範囲を広げない。
export function referencePath(file: string, name: string) {
  return actualPath(resolve(dirname(file), name));
}

const folded = (path: string) => path.normalize().toLowerCase();
function actualPath(path: string) {
  try {
    const actual = realpathSync.native(path);
    if (actual === path) return path;
    if (folded(actual) === folded(path) && !lstatSync(path).isSymbolicLink()) return actual;
  } catch { /* 未作成の参照は次の同期でも解決する */ }
  return path;
}

// 親の同期後に子だけが改名されることもある。表記が近いだけの別ファイルを除く。
export function referencedBodies(paths: string[], markdown: Set<string>) {
  return new Set(paths.map((path) => markdown.has(path) ? path : actualPath(path)).filter((path) => markdown.has(path)));
}

function regularFile(path: string) {
  const st = lstatSync(path, { bigint: true });
  if (!st.isFile() || realpathSync.native(path) !== path) throw new Error("Not a regular file");
  return st;
}

export function fileStamp(path: string, type: Target["type"], dictionary: string | null, errors: Issue[]) {
  try {
    const st = regularFile(path);
    return `14:${type === "directory" && isMarkdown(path) ? "md" : "json"}:${dictionary}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
  } catch (e) { errors.push({ file: path, message: `Cannot read file (${(e as Error).message})` }); }
}

// 範囲外の参照は構造だけを返し、本文や台帳を索引に渡さない。
export function referencedSlideLinks(path: string) {
  if (!isJson(path)) return;
  try {
    if (!statSync(path).isFile()) return;
    return slideLinks(JSON.parse(readFileSync(path, "utf8")));
  } catch { return undefined; }
}
