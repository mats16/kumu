import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { KumuError } from "@kumu/core/errors";
import type { VirtualFS } from "@kumu/core/fs";
import { writeFileAtomic } from "@kumu/core/home";
import { childPointer, rootOrigin } from "@kumu/core/origin";
import { ancestorPointers, getAtPointer, parsePointer, setAtPointer } from "@kumu/core/pointer";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { parseJson } from "@kumu/core/json";
import { prepareDeck, type PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { sha256, formatJsonLike, ForbiddenError, ConflictError } from "../source-file.ts";

export type TargetInspection = {
  file: string;
  target: string;
  pointer: string;
  page: number;
  editable: boolean;
  reason?: string;
  baseHash: string;
  element: unknown;
  ancestors: { pointer: string; label: string }[];
  /** ファイルの中の要素（type を持つオブジェクト）の場所。live は、グラフの棒など要素の中のデータの行を指したとき、ここに上がって要素を選ぶ */
  elements: string[];
};

/** JSON の中で type を持つオブジェクトの場所を、出てくる順に並べる。 */
function elementPointers(value: unknown, pointer = "", out: string[] = []): string[] {
  if (!value || typeof value !== "object") return out;
  if (!Array.isArray(value) && typeof (value as Record<string, unknown>).type === "string") out.push(pointer);
  for (const [key, child] of Object.entries(value)) elementPointers(child, childPointer(pointer, key), out);
  return out;
}

function absoluteReference(p: string, base = process.cwd()): string {
  return isAbsolute(p) ? p : `${base}${sep}${p}`;
}

function canonicalPath(p: string): string {
  const abs = absoluteReference(p);
  try { return realpathSync.native(abs); } catch { return abs; }
}

/** link/.. を通常の文字列の .. と同一視せず、コンパイラが読む実体だけを差し替える。 */
export function patchedSourceOptions(base: VirtualFS, opts: LoadOptions, edits: ReadonlyMap<string, string | null>): LoadOptions {
  const replacement = (p: string) => {
    const text = edits.get(canonicalPath(p));
    if (text === null) throw new ConflictError(`${p}: Cannot delete a referenced file`);
    return text;
  };
  const fs: VirtualFS = {
    ...base,
    exists(p) { return edits.get(canonicalPath(p)) !== null && base.exists(p); },
    textSource(p) {
      const text = replacement(p);
      return text === undefined ? base.textSource(p) : { file: p, read: () => text };
    },
    readText(p) { return this.textSource(p).read(); },
    readBytes(p) {
      const text = replacement(p);
      return text === undefined ? base.readBytes(p) : Buffer.from(text);
    },
  };
  return { ...opts, fs, files: undefined };
}

/** デッキが参照する編集可能なページ／要素 JSON ファイルの正規化パス集合。テーマ・参照台帳は含めない。 */
function editableFilesOf(prepared: PreparedDeck, pageId?: string): Map<string, string> {
  const map = new Map<string, string>();
  const add = (p: string | undefined): void => {
    if (!p) return;
    const abs = absoluteReference(p), real = canonicalPath(abs);
    if (!map.has(real)) map.set(real, abs);
  };
  // 同じ実体でもページごとに別名を使える。選択の表示とチャットには、そのページの表記を返す。
  if (pageId) {
    add(prepared.meta.pageFiles[pageId]);
    add(prepared.meta.pageBases[pageId]);
  }
  for (const f of Object.values(prepared.meta.pageFiles)) add(f);
  for (const f of Object.values(prepared.meta.pageBases)) add(f);
  for (const page of prepared.scene.pages) {
    const orig = page.origin ? rootOrigin(page.origin) : undefined;
    if (orig?.file) add(orig.file);
  }
  return map;
}

/** ルート置換（pointer === ""）で元ファイルの apiVersion / kind / $schema が落ちないよう補完する。 */
function mergeRootMeta(origDoc: unknown, nextValue: unknown): unknown {
  if (!origDoc || typeof origDoc !== "object" || Array.isArray(origDoc)) return nextValue;
  if (!nextValue || typeof nextValue !== "object" || Array.isArray(nextValue)) return nextValue;
  const src = origDoc as Record<string, unknown>, dst = nextValue as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["apiVersion", "kind", "$schema"] as const) {
    if (Object.hasOwn(src, k) && !Object.hasOwn(dst, k)) out[k] = src[k];
  }
  return { ...out, ...dst };
}

function displayTarget(deckFile: string, file: string, pointer: string): string {
  const rel = relative(dirname(canonicalPath(deckFile)), canonicalPath(file));
  const shown = rel && !rel.startsWith("..") ? rel : file;
  return pointer ? `${shown}#${pointer}` : shown;
}

function summarizeNode(val: unknown, pointer: string): string {
  if (!val || typeof val !== "object" || Array.isArray(val)) return pointer || "root";
  const d = val as Record<string, unknown>;
  if (pointer === "") return d.kind === "element" ? `${String(d.type ?? "element")} (kind: element)` : String(d.type ?? "page");
  const type = typeof d.type === "string" ? d.type : "";
  if (type === "row" || type === "grid" || type === "stack" || type === "frame" || type === "group") {
    const n = Array.isArray(d.items) ? d.items.length : 0;
    return `${type} (${n})`;
  }
  if (type === "card" || type === "stat") {
    const hint = typeof d.title === "string" ? d.title : typeof d.value === "string" || typeof d.value === "number" ? String(d.value) : "";
    const short = [...hint.trim()].slice(0, 12).join("");
    return short ? `${type}「${short}」` : type;
  }
  if (type) return type;
  const last = parsePointer(pointer).at(-1) ?? "";
  return last || "node";
}

export function pageIndexForFile(prepared: PreparedDeck, file: string, preferredPage?: number): number {
  const real = canonicalPath(file);
  if (preferredPage && preferredPage >= 1 && preferredPage <= prepared.scene.pages.length) {
    const sid = prepared.scene.pages[preferredPage - 1]!.id;
    const pf = prepared.meta.pageFiles[sid], pb = prepared.meta.pageBases[sid];
    if ((pf && canonicalPath(pf) === real) || (pb && canonicalPath(pb) === real)) return preferredPage - 1;
  }
  for (let i = 0; i < prepared.scene.pages.length; i++) {
    const sid = prepared.scene.pages[i]!.id;
    const pf = prepared.meta.pageFiles[sid];
    if (pf && canonicalPath(pf) === real) return i;
  }
  for (let i = 0; i < prepared.scene.pages.length; i++) {
    const sid = prepared.scene.pages[i]!.id;
    const pb = prepared.meta.pageBases[sid];
    if (pb && canonicalPath(pb) === real) return i;
  }
  return preferredPage && preferredPage >= 1 && preferredPage <= prepared.scene.pages.length ? preferredPage - 1 : 0;
}

export function parseTarget(deckFile: string, targetArg: string, cwd: string) {
  const hash = targetArg.indexOf("#");
  const filePart = hash >= 0 ? targetArg.slice(0, hash) : targetArg;
  const pointer = hash >= 0 ? targetArg.slice(hash + 1) : "";
  if (!filePart) throw new KumuError(`--target "${targetArg}": Missing file path. Example: p01.json#/body/0`);

  return { file: resolveFile(deckFile, filePart, cwd), pointer };
}

function resolveFile(deckFile: string, filePart: string, cwd: string) {
  const byDeck = absoluteReference(filePart, dirname(absoluteReference(deckFile)));
  return existsSync(byDeck) ? byDeck : absoluteReference(filePart, cwd);
}

/** --target <file>[#<pointer>] を解決し、絶対ファイルパス・JSON Pointer・1 始まりページ番号を返す。 */
export function resolveTargetSpec(
  deckFile: string,
  targetArg: string | { file: string; pointer: string } | undefined,
  prepared: PreparedDeck,
): { file: string; pointer: string; page: number } {
  const editable = editableFilesOf(prepared);
  if (!targetArg) {
    if (editable.size === 1) {
      const onlyFile = [...editable.values()][0]!;
      return { file: onlyFile, pointer: "", page: pageIndexForFile(prepared, onlyFile) + 1 };
    }
    const sample = [...editable.values()][0];
    const ex = sample ? displayTarget(deckFile, sample, "/body/0") : "p01.json#/body/0";
    throw new KumuError(`Specify --target <file>[#<JSON Pointer>], e.g. --target ${ex}`);
  }
  const { file, pointer } = typeof targetArg === "string" ? parseTarget(deckFile, targetArg, process.cwd())
    : { file: resolveFile(deckFile, targetArg.file, process.cwd()), pointer: targetArg.pointer };
  parsePointer(pointer);
  if (!existsSync(file)) {
    const known = [...editable.values()].map((f) => displayTarget(deckFile, f, "")).slice(0, 6).join(", ");
    throw new KumuError(`--target "${typeof targetArg === "string" ? targetArg : file}": File not found. Pages in this deck: ${known || "missing"}`);
  }
  return { file, pointer, page: pageIndexForFile(prepared, file) + 1 };
}

/** 対象ファイルの pointer を調べ、編集可否・パンくず・baseHash・要素 JSON を返す。 */
export function inspectTarget(
  deckFile: string,
  file: string,
  pointer: string,
  prepared: PreparedDeck,
  preferredPage?: number,
): TargetInspection {
  parsePointer(pointer);
  const index = pageIndexForFile(prepared, file, preferredPage), page = index + 1;
  const editable = editableFilesOf(prepared, prepared.scene.pages[index]?.id);
  const real = canonicalPath(file), abs = editable.get(real) ?? absoluteReference(file);
  const target = displayTarget(deckFile, abs, pointer);
  if (!editable.has(real)) {
    return {
      file: abs, target, pointer, page, editable: false,
      reason: "Cannot edit a theme, a reference ledger or a file outside the deck",
      baseHash: "", element: null, ancestors: [], elements: [],
    };
  }
  const raw = readFileSync(abs, "utf8");
  const doc = parseJson(raw);
  const got = getAtPointer(doc, pointer);
  if (!got.found) throw new KumuError(`${target}: No element at JSON Pointer "${pointer}"`);

  // 意味のあるオブジェクト階層だけをパンくずに並べる（/body・/items・/areas など配列・辞書コンテナ中間層は省く）
  const ancestors: { pointer: string; label: string }[] = [];
  for (const ap of ancestorPointers(pointer)) {
    const v = getAtPointer(doc, ap).value;
    if (ap === "" || (v && typeof v === "object" && !Array.isArray(v) && (typeof (v as Record<string, unknown>).type === "string" || ap === pointer))) {
      ancestors.push({ pointer: ap, label: summarizeNode(v, ap) });
    }
  }
  return { file: abs, target, pointer, page, editable: true, baseHash: sha256(raw), element: got.value, ancestors, elements: elementPointers(doc) };
}

/** 案のプレビューと保存前の検証で同じ内容・同じファイルを差し替える。 */
export function preparePatch(
  deck: string, base: PreparedDeck, options: LoadOptions,
  source: { file: string; pointer: string; raw: string; document: unknown },
  value: unknown,
) {
  const { file, pointer, raw, document } = source;
  const replacement = pointer === "" ? mergeRootMeta(document, value) : value;
  const text = formatJsonLike(setAtPointer(document, pointer, replacement), raw);
  const prepared = prepareDeck(deck, patchedSourceOptions(base.meta.fs, options, new Map([[canonicalPath(file), text]])));
  return { prepared, text, replacement };
}

/** 許可ファイル・baseHash 楽観ロック・VirtualFS 事前検証を通して元 JSON をアトミック更新する。 */
export function applyVariantPatch(
  deckFile: string,
  patch: { file: string; pointer: string; value: unknown; baseHash: string },
  loadOpts: LoadOptions,
): { file: string; pointer: string; previousText: string; previousHash: string; newHash: string } {
  parsePointer(patch.pointer);
  const absDeck = resolve(deckFile), absFile = canonicalPath(patch.file);
  const options = { ...loadOpts, logWarnings: false };
  const prepared = prepareDeck(absDeck, options);
  const editable = editableFilesOf(prepared);
  if (!editable.has(absFile)) throw new ForbiddenError(`${absFile}: Only deck pages and element files can be edited`);

  const rawText = readFileSync(absFile, "utf8");
  const curHash = sha256(rawText);
  if (curHash !== patch.baseHash) {
    throw new ConflictError(`${absFile}: File changed after reading (expected ${patch.baseHash.slice(0, 19)}, current ${curHash.slice(0, 19)}). Retry with the latest version.`);
  }
  const source = { file: absFile, pointer: patch.pointer, raw: rawText, document: parseJson(rawText) };
  const { text: patchedText } = preparePatch(absDeck, prepared, options, source, patch.value);
  writeFileAtomic(absFile, patchedText);
  return { file: absFile, pointer: patch.pointer, previousText: rawText, previousHash: curHash, newHash: sha256(patchedText) };
}
