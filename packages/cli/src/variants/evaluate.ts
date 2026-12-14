import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { fontsCacheDir } from "@kumu/core/home";
import type { SceneDeck, SceneDiagnostic } from "@kumu/core/scene";
import { sfntTables, subsetTables, toWoff2 } from "@kumu/core/subset";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { parseJson } from "@kumu/core/json";
import { generateVariants } from "@kumu/slides-core/variants";
import { prepareDeck, encodePreparedDeck, type PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { sceneDiagnostics } from "@kumu/slides-google/lint-deck";
import { sceneFonts, imageResolver } from "@kumu/render/html";
import { fontMetrics, type FontFile } from "@kumu/render/raster";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { type ResolveImage } from "@kumu/render/svg";
import { pageFontNeeds } from "@kumu/render/page-fonts";
import { sha256, ForbiddenError } from "../source-file.ts";
import { pageIndexForFile, preparePatch, type TargetInspection } from "./target.ts";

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

export type VariantCandidate = {
  id?: string;
  label: string;
  description?: string;
  value: unknown;
};

export type EmbeddedFont = {
  family: string;
  weight: number;
  woff2: string;
};

export type EvaluatedSet = CompareData & {
  baseHash: string;
  fonts: EmbeddedFont[];
};

export type EvalOptions = {
  loadOpts: LoadOptions;
  fontsDir?: string;
  today?: string;
  maxAuto?: number;
  title?: string;
  retainFonts?: (fonts: FontFile[]) => void;
  onPage?: (deck: PreparedDeck, pageIndex: number, variant: boolean) => void;
  /** false なら書体を埋め込まない（live の画面は Google Fonts から読む。サブセットの WOFF2 は 1 書体で 0.6 秒かかる） */
  embedFonts?: boolean;
};

/** --candidates の JSON 文字列を検証して候補配列へ正規化する（1〜8 件）。 */
export function parseCandidates(rawText: string, sourceLabel: string): VariantCandidate[] {
  let parsed: unknown;
  try { parsed = parseJson(rawText); }
  catch (e) { throw new KumuError(`${sourceLabel}: Invalid JSON (${(e as Error).message})`); }
  if (!Array.isArray(parsed) || parsed.length === 0)
    throw new KumuError(`${sourceLabel}: Expected a JSON array of 1 to ${MAX_CANDIDATES} candidates, e.g. [{"label": "Table", "value": {...}}]`);
  if (parsed.length > MAX_CANDIDATES)
    throw new KumuError(`${sourceLabel}: Too many candidates (${parsed.length}, maximum ${MAX_CANDIDATES})`);
  const seen = new Set<string>();
  return parsed.map((item, i) => {
    const at = `${sourceLabel}[${i}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new KumuError(`${at}: Expected an object ({"label": "...", "value": ...})`);
    const d = item as Record<string, unknown>;
    if (typeof d.label !== "string" || !d.label.trim()) throw new KumuError(`${at}.label: Expected a nonempty string`);
    if (!Object.hasOwn(d, "value")) throw new KumuError(`${at}.value: Provide the replacement JSON value`);
    if (d.description !== undefined && typeof d.description !== "string") throw new KumuError(`${at}.description: Expected a string`);
    const id = d.id === undefined ? `v${i + 1}` : typeof d.id === "string" ? d.id.trim() : "";
    if (!id) throw new KumuError(`${at}.id: Expected a nonempty string`);
    if (id === "original") throw new KumuError(`${at}.id: "original" is reserved for the original version`);
    if (seen.has(id)) throw new KumuError(`${at}.id: Duplicate ID "${id}"`);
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
  for (const chars of pageFontNeeds({ ...deck, pages: [pg] }).values()) for (const c of chars) acc.add(c);
}

/** 使用文字セットでサブセット化した WOFF2 配列を作る（html.ts と同じ方針）。 */
function buildEmbeddedFonts(fonts: FontFile[], used: Set<string>): EmbeddedFont[] {
  const chars = new Set(["●", ...used]);
  return fonts.map((f) => {
    const ts = (SUBSET.test(f.family) && subsetTables(f.data, chars)) || sfntTables(f.data);
    return { family: f.family, weight: f.weight, woff2: Buffer.from(toWoff2(ts)).toString("base64") };
  });
}

async function renderEvaluatedPage(
  prepared: PreparedDeck,
  pageIndex: number,
  fontsCache: Map<string, FontFile>,
  opts: EvalOptions,
): Promise<{ svg: string; diagnostics: CompareDiagnostic[]; errors: number; warnings: number; resolved: SceneDeck<"resolved">; fonts: FontFile[] }> {
  const dir = opts.fontsDir ?? fontsCacheDir();
  const pageScene = prepared.scene;
  const needFonts = await sceneFonts(dir, pageScene);
  for (const f of needFonts) fontsCache.set(`${f.family}:${f.weight}`, f);
  const allFonts = [...fontsCache.values()];
  const metrics = fontMetrics(allFonts);
  const { resolved, loaded } = encodePreparedDeck(prepared, metrics);
  const { diagnostics: allDiags } = await sceneDiagnostics(loaded, metrics, loaded.deck.copyright, opts.today);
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
  if (!target.editable) throw new ForbiddenError(target.reason ?? "This file cannot be edited");
  const absDeck = resolve(deckFile);
  const rawText = readFileSync(target.file, "utf8");
  const source = { file: target.file, pointer: target.pointer, raw: rawText, document: parseJson(rawText) };
  const baseHash = sha256(rawText);
  const loadBase: LoadOptions = { ...opts.loadOpts, logWarnings: false };
  const basePrepared = prepareDeck(absDeck, loadBase);
  const basePageIdx = pageIndexForFile(basePrepared, target.file, target.page);
  opts.onPage?.(basePrepared, basePageIdx, false);

  const fontsCache = new Map<string, FontFile>();
  const usedChars = new Set<string>();
  const origEval = await renderEvaluatedPage(basePrepared, basePageIdx, fontsCache, opts);
  collectUsedChars(origEval.resolved, basePageIdx, usedChars);

  const isAuto = explicitCandidates === undefined;
  const maxAuto = opts.maxAuto ?? DEFAULT_AUTO_COUNT;
  const pool: VariantCandidate[] = isAuto
    ? generateVariants(target.element, maxAuto * 2)
    : explicitCandidates;

  const variants: CompareItem[] = [];
  const rejected: { id: string; label: string; error: string }[] = [];
  for (let i = 0; i < pool.length; i++) {
    const cand = pool[i]!;
    const id = cand.id ?? `v${i + 1}`;
    try {
      const { prepared: nextPrepared, replacement: nextValue } = preparePatch(absDeck, basePrepared, loadBase, source, cand.value);
      const nextPageIdx = pageIndexForFile(nextPrepared, target.file, target.page);
      opts.onPage?.(nextPrepared, nextPageIdx, true);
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
    throw new KumuError(`No valid variants. All ${rejected.length} candidates failed to compile:\n${detail}`);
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
      description: "Current source JSON",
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
