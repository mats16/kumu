// kumu variants（単一比較 HTML 生成＋安全反映）と kumu live（対話サーバ）が共有するコアエンジン。
// 対象検査・決定論的/外部候補の VirtualFS 評価・WOFF2 サブセット・単一比較 HTML 生成・安全なソース書き戻しを担う。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import type { VirtualFS } from "@kumu/core/fs";
import { fontsCacheDir, writeFileAtomic } from "@kumu/core/home";
import { childPointer, rootOrigin } from "@kumu/core/origin";
import { ancestorPointers, getAtPointer, parsePointer, setAtPointer } from "@kumu/core/pointer";
import { Faces, resolveTextLayout, type SceneDeck, type SceneDiagnostic } from "@kumu/core/scene";
import { sfntTables, subsetTables, toWoff2 } from "@kumu/core/subset";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { parseJson } from "@kumu/slides-core/spec/json";
import { generateVariants } from "@kumu/slides-core/variants";
import { prepareDeck, type Loaded, type Prepared } from "@kumu/slides-google/engine";
import { builtDeck } from "@kumu/slides-google/google/deck";
import { encodeGoogleSlides } from "@kumu/slides-google/google/encode";
import { resolved as resolvedRequests } from "@kumu/slides-google/google/theme";
import { sceneDiagnostics } from "@kumu/slides-google/html-deck";
import { deckFonts, imageResolver } from "@kumu/slides-render/html";
import { fontMetrics, type FontFile } from "@kumu/slides-render/raster";
import { esc, renderScenePageToSvg, type ResolveImage } from "@kumu/slides-render/scene-svg";
import { fontNeeds } from "@kumu/slides-render/webfonts";
import { VARIANTS_CSS, VARIANTS_JS } from "./live/web.gen.ts";

const SUBSET = /^Noto (Sans|Serif)( |$)/;
const MAX_CANDIDATES = 8;
const DEFAULT_AUTO_COUNT = 3;

/** 案の lint の指摘（画面の点検の欄と同じ形） */
export type CompareDiagnostic = {
  rule: string;
  severity: "error" | "warn";
  message: string;
  where?: string;
};

/** 比べる 1 つの案（元の状態か変換した案）。svg はそのページを描いたもの */
export type CompareItem = {
  id: string;
  label: string;
  description: string;
  svg: string;
  errors: number;
  warnings: number;
  deltaErrors?: number;
  deltaWarnings?: number;
  diagnostics: CompareDiagnostic[];
  value: unknown;
};

export type CompareData = {
  title?: string;
  target: string;
  file: string;
  pointer: string;
  page: number;
  original: CompareItem;
  variants: CompareItem[];
  rejected?: { id: string; label: string; error: string }[];
};

export class ConflictError extends KumuError {}
export class ForbiddenError extends KumuError {}

export type VariantCandidate = {
  id?: string;
  label: string;
  description?: string;
  value: unknown;
};

export type EvaluatedVariant = CompareItem;

export type EmbeddedFont = {
  family: string;
  weight: number;
  woff2: string;
};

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

export type EvaluatedSet = CompareData & {
  baseHash: string;
  fonts: EmbeddedFont[];
};

export type VariantManifest = {
  version: 1;
  deckFile: string;
  file: string;
  target: string;
  pointer: string;
  page: number;
  baseHash: string;
  lastApplied?: { variantId: string; hash: string };
  original: { value: unknown; errors: number; warnings: number; diagnostics: CompareDiagnostic[] };
  variants: {
    id: string;
    label: string;
    description: string;
    value: unknown;
    errors: number;
    warnings: number;
    deltaErrors: number;
    deltaWarnings: number;
    diagnostics: CompareDiagnostic[];
  }[];
  rejected: { id: string; label: string; error: string }[];
};

export type EvalOptions = {
  loadOpts: LoadOptions;
  fontsDir?: string;
  today?: string;
  maxAuto?: number;
  title?: string;
  retainFonts?: (fonts: FontFile[]) => void;
  /** false なら書体を埋め込まない（live の画面は Google Fonts から読む。サブセットの WOFF2 は 1 書体で 0.6 秒かかる） */
  embedFonts?: boolean;
};

export const sha256 = (text: string): string => `sha256:${createHash("sha256").update(text).digest("hex")}`;

function absoluteReference(p: string, base = process.cwd()): string {
  return isAbsolute(p) ? p : `${base}${sep}${p}`;
}

function canonicalPath(p: string): string {
  const abs = absoluteReference(p);
  try { return realpathSync.native(abs); } catch { return abs; }
}

/** link/.. を通常の文字列の .. と同一視せず、コンパイラが読む実体だけを差し替える。 */
function patchedSourceOptions(prepared: Prepared, opts: LoadOptions, file: string, text: string): LoadOptions {
  const base = prepared.meta.fs;
  const target = canonicalPath(file);
  const matches = (p: string): boolean => canonicalPath(p) === target;
  const fs: VirtualFS = {
    ...base,
    textSource(p) {
      return matches(p) ? { file: p, read: () => text } : base.textSource(p);
    },
    readText(p) { return this.textSource(p).read(); },
    readBytes(p) { return matches(p) ? Buffer.from(text) : base.readBytes(p); },
  };
  return { ...opts, fs, files: undefined };
}

/** 既存 JSON ファイルのインデントと末尾改行を検出する。 */
function detectFormat(raw: string): { indent: string | number; trailingNewline: boolean } {
  const trailingNewline = raw.endsWith("\n");
  for (const line of raw.split(/\r?\n/)) {
    const m = /^(\t+| +)\S/.exec(line);
    if (m) return { indent: m[1]!.startsWith("\t") ? "\t" : m[1]!.length, trailingNewline };
  }
  return { indent: 2, trailingNewline: true };
}

export function formatJsonLike(value: unknown, raw: string): string {
  const { indent, trailingNewline } = detectFormat(raw);
  return JSON.stringify(value, null, indent) + (trailingNewline ? "\n" : "");
}

/** デッキが参照する編集可能なページ／要素 JSON ファイルの正規化パス集合。テーマ・参照台帳は含めない。 */
export function editableFilesOf(prepared: Prepared): Map<string, string> {
  const map = new Map<string, string>();
  const add = (p: string | undefined): void => {
    if (!p) return;
    const abs = absoluteReference(p), real = canonicalPath(abs);
    if (!map.has(real)) map.set(real, abs);
  };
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
  if (pointer === "") return d.kind === "element" ? `${String(d.type ?? "element")} (単体)` : String(d.type ?? "page");
  const type = typeof d.type === "string" ? d.type : "";
  if (type === "row" || type === "grid" || type === "stack" || type === "frame") {
    const n = Array.isArray(d.items) ? d.items.length : 0;
    return `${type} (${n} 項目)`;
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

function pageIndexForFile(prepared: Prepared, file: string, preferredPage?: number): number {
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

/** --target <file>[#<pointer>] を解決し、絶対ファイルパス・JSON Pointer・1 始まりページ番号を返す。 */
export function resolveTargetSpec(
  deckFile: string,
  targetArg: string | undefined,
  prepared: Prepared,
): { file: string; pointer: string; page: number } {
  const editable = editableFilesOf(prepared);
  if (!targetArg) {
    if (editable.size === 1) {
      const onlyFile = [...editable.values()][0]!;
      return { file: onlyFile, pointer: "", page: pageIndexForFile(prepared, onlyFile) + 1 };
    }
    const sample = [...editable.values()][0];
    const ex = sample ? displayTarget(deckFile, sample, "/body/0") : "p01.json#/body/0";
    throw new KumuError(`対象を --target <ファイル>[#<JSON Pointer>] で指定する（例: --target ${ex}）`);
  }
  const hash = targetArg.indexOf("#");
  const filePart = hash >= 0 ? targetArg.slice(0, hash) : targetArg;
  const pointer = hash >= 0 ? targetArg.slice(hash + 1) : "";
  parsePointer(pointer);
  if (!filePart) throw new KumuError(`--target "${targetArg}": ファイルパスがない（例: p01.json#/body/0）`);
  const byDeck = absoluteReference(filePart, dirname(absoluteReference(deckFile)));
  const byCwd = absoluteReference(filePart);
  const file = existsSync(byDeck) ? byDeck : existsSync(byCwd) ? byCwd : "";
  if (!file) {
    const known = [...editable.values()].map((f) => displayTarget(deckFile, f, "")).slice(0, 6).join("・");
    throw new KumuError(`--target "${targetArg}": ファイルが見つからない（デッキ内のページ: ${known || "なし"}）`);
  }
  return { file, pointer, page: pageIndexForFile(prepared, file) + 1 };
}

/** 対象ファイルの pointer を調べ、編集可否・パンくず・baseHash・要素 JSON を返す。 */
export function inspectTarget(
  deckFile: string,
  file: string,
  pointer: string,
  prepared: Prepared,
  preferredPage?: number,
): TargetInspection {
  parsePointer(pointer);
  const editable = editableFilesOf(prepared);
  const real = canonicalPath(file), abs = editable.get(real) ?? absoluteReference(file);
  const page = pageIndexForFile(prepared, abs, preferredPage) + 1;
  const target = displayTarget(deckFile, abs, pointer);
  if (!editable.has(real)) {
    return {
      file: abs, target, pointer, page, editable: false,
      reason: "このファイルはテーマ・参照台帳またはデッキ外のため書き換えられない",
      baseHash: "", element: null, ancestors: [], elements: [],
    };
  }
  const raw = readFileSync(abs, "utf8");
  const doc = parseJson(raw);
  const got = getAtPointer(doc, pointer);
  if (!got.found) throw new KumuError(`${target}: JSON Pointer "${pointer}" の要素が見つからない`);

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

/** --candidates の JSON 文字列を検証して候補配列へ正規化する（1〜8 件）。 */
export function parseCandidates(rawText: string, sourceLabel: string): VariantCandidate[] {
  let parsed: unknown;
  try { parsed = parseJson(rawText); }
  catch (e) { throw new KumuError(`${sourceLabel}: JSON が読めない（${(e as Error).message}）`); }
  if (!Array.isArray(parsed) || parsed.length === 0)
    throw new KumuError(`${sourceLabel}: 候補は 1〜${MAX_CANDIDATES} 件の JSON 配列で書く（例: [{"label": "表", "value": {...}}]）`);
  if (parsed.length > MAX_CANDIDATES)
    throw new KumuError(`${sourceLabel}: 候補が多すぎる（${parsed.length} 件。最大 ${MAX_CANDIDATES} 件まで）`);
  const seen = new Set<string>();
  return parsed.map((item, i) => {
    const at = `${sourceLabel}[${i}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new KumuError(`${at}: オブジェクトで書く（{"label": "...", "value": ...}）`);
    const d = item as Record<string, unknown>;
    if (typeof d.label !== "string" || !d.label.trim()) throw new KumuError(`${at}.label: 空でない文字列で書く`);
    if (!Object.hasOwn(d, "value")) throw new KumuError(`${at}.value: 置換後の JSON 値を書く`);
    if (d.description !== undefined && typeof d.description !== "string") throw new KumuError(`${at}.description: 文字列で書く`);
    const id = d.id === undefined ? `v${i + 1}` : typeof d.id === "string" ? d.id.trim() : "";
    if (!id) throw new KumuError(`${at}.id: 空でない文字列で書く`);
    if (id === "original") throw new KumuError(`${at}.id: "original" は元案の予約 ID のため使えない`);
    if (seen.has(id)) throw new KumuError(`${at}.id: "${id}" が重複している`);
    seen.add(id);
    return { id, label: d.label.trim(), ...(typeof d.description === "string" ? { description: d.description } : {}), value: d.value };
  });
}

function toCompareDiag(d: SceneDiagnostic): CompareDiagnostic {
  return { rule: d.rule, severity: d.severity, message: d.message, ...(d.where ? { where: d.where } : {}) };
}

function collectUsedChars(deck: SceneDeck, pageIndex: number, acc: Set<string>): void {
  const pg = deck.pages[pageIndex];
  if (!pg) return;
  for (const chars of fontNeeds({ ...deck, pages: [pg] }).values()) for (const c of chars) acc.add(c);
}

/** 使用文字セットでサブセット化した WOFF2 配列を作る（html.ts と同じ方針）。 */
export function buildEmbeddedFonts(fonts: FontFile[], used: Set<string>): EmbeddedFont[] {
  const chars = new Set(["●", ...used]);
  return fonts.map((f) => {
    const ts = (SUBSET.test(f.family) && subsetTables(f.data, chars)) || sfntTables(f.data);
    return { family: f.family, weight: f.weight, woff2: Buffer.from(toWoff2(ts)).toString("base64") };
  });
}

async function renderEvaluatedPage(
  prepared: Prepared,
  pageIndex: number,
  fontsCache: Map<string, FontFile>,
  opts: EvalOptions,
): Promise<{ svg: string; diagnostics: CompareDiagnostic[]; errors: number; warnings: number; resolved: SceneDeck<"resolved">; fonts: FontFile[] }> {
  const dir = opts.fontsDir ?? fontsCacheDir();
  const pageScene = prepared.scene;
  const needFonts = await deckFonts(dir, pageScene);
  for (const f of needFonts) fontsCache.set(`${f.family}:${f.weight}`, f);
  const allFonts = [...fontsCache.values()];
  const metrics = fontMetrics(allFonts);
  const resolved = resolveTextLayout(pageScene, new Faces(metrics));
  const deck = builtDeck(pageScene, prepared.meta, encodeGoogleSlides(resolved, { run: prepared.run, font: FONT, insertSoftBreaks: true }));
  const loaded: Loaded = { deck, pages: prepared.pages, theme: prepared.theme, requests: resolvedRequests(deck, prepared.pages) };
  const { diagnostics: allDiags } = await sceneDiagnostics(loaded, metrics, opts.loadOpts.copyright ?? "", opts.today);
  const pageNo = pageIndex + 1;
  const pageDiags = allDiags.filter((d) => d.page === pageNo).map(toCompareDiag);
  const resolveImage: ResolveImage = await imageResolver({ ...resolved, pages: [resolved.pages[pageIndex]!] }, prepared.meta.fs);
  const svg = renderScenePageToSvg(resolved, pageIndex, { resolveImage });
  return {
    svg,
    diagnostics: pageDiags,
    errors: pageDiags.filter((d) => d.severity === "error").length,
    warnings: pageDiags.filter((d) => d.severity === "warn").length,
    resolved,
    fonts: needFonts,
  };
}

/** 対象に対する元案＋複数バリアント案を VirtualFS で無破壊評価し、SVG・lint・書体サブセットを返す。 */
export async function evaluateVariants(
  deckFile: string,
  target: TargetInspection,
  explicitCandidates: VariantCandidate[] | undefined,
  opts: EvalOptions,
): Promise<EvaluatedSet> {
  if (!target.editable) throw new ForbiddenError(target.reason ?? "このファイルは編集できない");
  const absDeck = resolve(deckFile);
  const rawText = readFileSync(target.file, "utf8");
  const origDoc = parseJson(rawText);
  const baseHash = sha256(rawText);
  const loadBase: LoadOptions = { ...opts.loadOpts, logWarnings: false };
  const basePrepared = prepareDeck(absDeck, loadBase);
  const basePageIdx = pageIndexForFile(basePrepared, target.file, target.page);

  const fontsCache = new Map<string, FontFile>();
  const usedChars = new Set<string>();
  const origEval = await renderEvaluatedPage(basePrepared, basePageIdx, fontsCache, opts);
  collectUsedChars(origEval.resolved, basePageIdx, usedChars);

  const isAuto = explicitCandidates === undefined;
  const maxAuto = opts.maxAuto ?? DEFAULT_AUTO_COUNT;
  const pool: VariantCandidate[] = isAuto
    ? generateVariants(target.element, maxAuto * 2)
    : explicitCandidates;

  const variants: EvaluatedVariant[] = [];
  const rejected: { id: string; label: string; error: string }[] = [];
  for (let i = 0; i < pool.length; i++) {
    const cand = pool[i]!;
    const id = cand.id ?? `v${i + 1}`;
    try {
      const nextValue = target.pointer === "" ? mergeRootMeta(origDoc, cand.value) : cand.value;
      const patchedDoc = setAtPointer(origDoc, target.pointer, nextValue);
      const patchedText = formatJsonLike(patchedDoc, rawText);
      const nextPrepared = prepareDeck(absDeck, patchedSourceOptions(basePrepared, loadBase, target.file, patchedText));
      const nextPageIdx = pageIndexForFile(nextPrepared, target.file, target.page);
      const evalRes = await renderEvaluatedPage(nextPrepared, nextPageIdx, fontsCache, opts);
      collectUsedChars(evalRes.resolved, nextPageIdx, usedChars);
      variants.push({
        id,
        label: cand.label,
        description: cand.description ?? "",
        value: nextValue,
        svg: evalRes.svg,
        errors: evalRes.errors,
        warnings: evalRes.warnings,
        deltaErrors: evalRes.errors - origEval.errors,
        deltaWarnings: evalRes.warnings - origEval.warnings,
        diagnostics: evalRes.diagnostics,
      });
      if (isAuto && variants.length >= maxAuto) break;
    } catch (e) {
      if (!isAuto) rejected.push({ id, label: cand.label, error: (e as Error).message });
    }
  }

  if (!variants.length && !isAuto) {
    const detail = rejected.map((r) => `${r.id} (${r.label}): ${r.error}`).join("\n");
    throw new KumuError(`有効なバリアント案が 0 件（全 ${rejected.length} 案がコンパイルに失敗）:\n${detail}`);
  }

  opts.retainFonts?.([...fontsCache.values()]);
  return {
    title: opts.title,
    target: target.target,
    file: target.file,
    pointer: target.pointer,
    page: basePageIdx + 1,
    baseHash,
    original: {
      id: "original",
      label: "Original",
      description: "現在のソース JSON",
      value: target.element,
      svg: origEval.svg,
      errors: origEval.errors,
      warnings: origEval.warnings,
      diagnostics: origEval.diagnostics,
    },
    variants,
    rejected,
    fonts: opts.embedFonts === false ? [] : buildEmbeddedFonts([...fontsCache.values()], usedChars),
  };
}

const cspSha = (s: string): string => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

/** EvaluatedSet から 1 ファイルの自己完結比較 HTML（file:// とチャットプレビュー対応・厳格 CSP）を生成する。 */
export function renderCompareHtml(result: EvaluatedSet): string {
  const fontCss = result.fonts.map((f) =>
    `@font-face{font-family:'${f.family.replace(/['\\]/g, "")}';font-weight:${f.weight};src:url(data:font/woff2;base64,${f.woff2}) format('woff2')}`,
  ).join("");
  const css = fontCss + VARIANTS_CSS;
  const js = VARIANTS_JS.replace(/<\/script/gi, "<\\/script");
  const payload: CompareData = {
    title: result.title,
    target: result.target,
    file: result.file,
    pointer: result.pointer,
    page: result.page,
    original: result.original,
    variants: result.variants,
    rejected: result.rejected,
  };
  const data = JSON.stringify(payload).replace(/</g, "\\u003c");
  const csp = [`default-src 'none'`, `script-src ${cspSha(js)}`, `style-src ${cspSha(css)}`, `font-src data:`, `img-src data:`].join("; ");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(result.title ?? `p.${result.page} ${result.target} — kumu variants`)}</title>
<style>${css}</style></head>
<body><div id="app"></div>
<script type="application/json" id="kumu-boot">${data}</script>
<script>${js}</script>
</body></html>
`;
}

/** EvaluatedSet から manifest.json と index.html を outDir に書き出す。 */
export function writeVariantOutput(deckFile: string, outDir: string, result: EvaluatedSet): { html: string; manifest: string; manifestData: VariantManifest } {
  mkdirSync(outDir, { recursive: true });
  const htmlPath = resolve(join(outDir, "index.html"));
  const manifestPath = resolve(join(outDir, "manifest.json"));
  const manifestData: VariantManifest = {
    version: 1,
    deckFile: resolve(deckFile),
    file: result.file,
    target: result.target,
    pointer: result.pointer,
    page: result.page,
    baseHash: result.baseHash,
    original: { value: result.original.value, errors: result.original.errors, warnings: result.original.warnings, diagnostics: result.original.diagnostics },
    variants: result.variants.map((v) => ({
      id: v.id, label: v.label, description: v.description, value: v.value,
      errors: v.errors, warnings: v.warnings, deltaErrors: v.deltaErrors ?? 0, deltaWarnings: v.deltaWarnings ?? 0, diagnostics: v.diagnostics,
    })),
    rejected: result.rejected ?? [],
  };
  writeFileSync(htmlPath, renderCompareHtml(result), "utf8");
  writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2) + "\n", "utf8");
  return { html: htmlPath, manifest: manifestPath, manifestData };
}

/** 許可ファイル・baseHash 楽観ロック・VirtualFS 事前検証を通して元 JSON をアトミック更新する。 */
export function applyVariantPatch(
  deckFile: string,
  patch: { file: string; pointer: string; value: unknown; baseHash: string },
  loadOpts: LoadOptions,
): { file: string; pointer: string; previousText: string; previousHash: string; newHash: string } {
  parsePointer(patch.pointer);
  const absDeck = resolve(deckFile), absFile = canonicalPath(patch.file), realFile = absFile;
  const prepared = prepareDeck(absDeck, { ...loadOpts, logWarnings: false });
  const editable = editableFilesOf(prepared);
  if (!editable.has(realFile)) throw new ForbiddenError(`${absFile}: デッキのページ・要素ファイルではないため書き換えられない`);

  const rawText = readFileSync(absFile, "utf8");
  const curHash = sha256(rawText);
  if (curHash !== patch.baseHash) {
    throw new ConflictError(`${absFile}: 読み込み後に外部で変更された（期待 ${patch.baseHash.slice(0, 19)} / 現在 ${curHash.slice(0, 19)}）。最新の状態でやり直す`);
  }
  const origDoc = parseJson(rawText);
  const nextValue = patch.pointer === "" ? mergeRootMeta(origDoc, patch.value) : patch.value;
  const patchedDoc = setAtPointer(origDoc, patch.pointer, nextValue);
  const patchedText = formatJsonLike(patchedDoc, rawText);

  // 書き込む実体と同じファイルを差し替えて検証し、参照元のリンクも残す。
  prepareDeck(absDeck, patchedSourceOptions(prepared, { ...loadOpts, logWarnings: false }, absFile, patchedText));

  writeFileAtomic(absFile, patchedText);
  return { file: absFile, pointer: patch.pointer, previousText: rawText, previousHash: curHash, newHash: sha256(patchedText) };
}

/** manifest.json から指定バリアント（または original）をソースへ安全に反映する。 */
export function applyManifestVariant(
  deckFile: string,
  manifestPath: string,
  variantId: string,
  loadOpts: LoadOptions,
): { file: string; target: string; pointer: string; variant: string; hash: string } {
  const absManifest = resolve(manifestPath);
  if (!existsSync(absManifest)) throw new KumuError(`--apply ${manifestPath}: manifest.json が見つからない`);
  let manifest: VariantManifest;
  try { manifest = parseJson(readFileSync(absManifest, "utf8")) as VariantManifest; }
  catch (e) { throw new KumuError(`--apply ${manifestPath}: manifest.json が読めない（${(e as Error).message}）`); }
  if (!manifest || manifest.version !== 1 || typeof manifest.file !== "string" || typeof manifest.pointer !== "string") {
    throw new KumuError(`--apply ${manifestPath}: kumu variants が出力した manifest.json ではない`);
  }
  const chosen = variantId === "original"
    ? { id: "original", value: manifest.original.value }
    : manifest.variants.find((v) => v.id === variantId);
  if (!chosen) {
    const names = ["original", ...manifest.variants.map((v) => v.id)].join("・");
    throw new KumuError(`--variant "${variantId}": manifest にない（選べるもの: ${names}）`);
  }
  const expectedHash = manifest.lastApplied?.hash ?? manifest.baseHash;
  const applied = applyVariantPatch(deckFile, { file: manifest.file, pointer: manifest.pointer, value: chosen.value, baseHash: expectedHash }, loadOpts);
  manifest.lastApplied = { variantId: chosen.id, hash: applied.newHash };
  writeFileAtomic(absManifest, JSON.stringify(manifest, null, 2) + "\n");
  return { file: applied.file, target: manifest.target, pointer: applied.pointer, variant: chosen.id, hash: applied.newHash };
}
