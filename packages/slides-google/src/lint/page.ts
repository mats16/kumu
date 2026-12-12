import { SLIDES_RULES as RULES, type Rule, type RuleId } from "@kumu/slides-core/lint-rules";
import { MONO_DEFAULT } from "@kumu/core/brand";
import { strip } from "@kumu/core/py";
import { createTextMetrics } from "@kumu/core/text";
import { ACCENT_SOFT } from "@kumu/elements/palette";
import { EMU } from "@kumu/slides-core/layout/constants";
import { BUILTIN, FOOTER, footerFrames, layoutDefs, snap } from "@kumu/elements/layouts";
import { COVER_TITLE_GAP, LEAD_AT, SECTION_TITLE_GAP, TITLE_GAP } from "@kumu/slides-core/layout/page-layout";
import { colorHex, solid, magnitudeEmu } from "../presentation/elements.ts";
import { boxes as elementBoxes } from "../presentation/geometry.ts";
import { deckFont, markValues } from "@kumu/slides-core/theme";
import { type Dict } from "@kumu/elements/theme";
import { shapeText, hasText, type Box } from "./shapes.ts";
import { TextLayout } from "./text-layout.ts";
import type { Diagnostic, LintOptions } from "./diagnostics.ts";

export const CLASSIFICATION = /\s*｜\s*(?:Internal Only|Confidential)\s*$/i;
/** ページの右上の札のグループの ID（Deck が <ページの ID>_b1・_b2… を付ける） */
const BADGE_ID = /_b\d+$/;
// 前の版の kumu は、デッキの name の末尾の機密区分（｜Internal Only・｜Confidential）を著作権表示に付けていた。その版で組んだデッキのフッターも読む
export const COPYRIGHT_FOOTER = /^©\s*\p{Nd}{4}\s+.+?\s+All rights reserved\.(?:\s*｜\s*(?:Internal Only|Confidential))?\s*$/iu;
export const PAGE_W = 12192000, PAGE_H = 6858000;
function schemeOf(p: Dict, mid: string | undefined): Record<string, string> {
  const m = (p.masters ?? []).find((m: Dict) => m.objectId === mid) ?? (p.masters ?? [{}])[0] ?? {};
  return Object.fromEntries((m.pageProperties?.colorScheme?.colors ?? []).map((c: Dict) => [c.type, colorHex({ rgbColor: c.color }, {})]));
}

function pageFill(p: Dict, s: Dict, scheme: Record<string, string>): Dict | null {
  const sp = s.slideProperties ?? {};
  const pages = [s, ...(p.layouts ?? []).filter((x: Dict) => x.objectId === sp.layoutObjectId), ...(p.masters ?? []).filter((x: Dict) => x.objectId === sp.masterObjectId)];
  for (const pg of pages) {
    const f = pg.pageProperties?.pageBackgroundFill;
    if (solid(f, scheme)) return f.solidFill.color;
  }
  return null;
}

/** 表紙・扉か。地の色の値でなくテーマの枠（DARK1）で見る。shortcut: 版面を渡さない lint では、明るい地・赤の地のパターンを本文のページと見る。直すなら Google のページに版面の名前を残す */
function isDark(p: Dict, s: Dict, scheme: Record<string, string>): boolean {
  const c = pageFill(p, s, scheme) ?? {};
  return "themeColor" in c ? c.themeColor === "DARK1" : (colorHex(c, scheme) ?? "FFFFFF") === (scheme.DARK1 ?? "1B3139");
}

/** グループの中の線（角丸の囲みを組む辺と弧）の ID */
function* groupLines(els: Dict[], inside = false): Generator<string> {
  for (const e of els) {
    if (e.elementGroup) yield* groupLines(e.elementGroup.children ?? [], true);
    else if (inside && e.line) yield e.objectId;
  }
}

/** 要素の ID → 入っているグループの ID の並び（外から内） */
function* ancestry(els: Dict[], up: string[] = []): Generator<[string, string[]]> {
  for (const e of els) {
    if (e.elementGroup) yield* ancestry(e.elementGroup.children ?? [], [...up, e.objectId]);
    else yield [e.objectId, up];
  }
}

/** spotlight ページか（穴の空いた半透明の黒の覆いがある。全面 1 枚の背景オーバーレイとは区別する） */
function isSpotlightPage(els: [Dict, Box][], scheme: Record<string, string>, pageW: number, pageH: number): boolean {
  let area = 0;
  for (const [e, b] of els) {
    if (e.shape?.shapeType !== "RECTANGLE" || hasText(e)) continue;
    const sf = e.shape.shapeProperties?.shapeBackgroundFill?.solidFill;
    if (!sf || (sf.alpha ?? 1) >= 1) continue;
    if (colorHex(sf.color, scheme) !== "000000") continue;
    if (b[2]! >= pageW - 0.1 * EMU && b[3]! >= pageH - 0.1 * EMU) continue;
    area += b[2]! * b[3]!;
  }
  return area >= pageW * pageH * 0.2;
}

export function deckContext(p: Dict, o: LintOptions, matched: Map<number, [Dict, number]>) {
  const out: Diagnostic[] = [];
  const referenceScopes = [...new Set(Object.values(o.referenceMeta ?? {}).map((meta) => meta.scope))];
  const hit = (rule: RuleId, page: number, message: string, objectId?: string) => {
    const r: Rule = RULES[rule];
    out.push({ rule, layer: r.layer, severity: r.severity, page, message, ...(objectId ? { objectId } : {}), ...(r.estimate ? { estimate: true } : {}) });
  };
  const reuse = String(p.title ?? "").includes("差し替え用"); // 社内資料の差し替え用は元の大きさのまま
  const font = deckFont(p), t = markValues(p);
  const mono = typeof t.mono === "string" && t.mono.trim() ? t.mono.trim() : MONO_DEFAULT;
  let defs = o.layoutDefs;
  if (!defs) {
    try {
      defs = layoutDefs({ pageLayouts: t.pageLayouts, footer: t.footer });
    } catch {
      defs = layoutDefs({}); // 目印の値が読めなければ組み込みの値
    }
  }
  const [copyrightX, copyrightY] = footerFrames(defs.footer).copyright;
  // 版面の目印がない古いデッキだけは、既定のフッター行で見る。
  const legacyFooter = !o.layoutDefs && t.footer === undefined && t.pageLayouts === undefined;
  /** k 枚目の版面（手元のデッキはページの ID、Google のデッキは対応づけた手元のページの ID で引く） */
  const layoutOf = (s: Dict, k: number) => {
    const id = matched.get(k + 1)?.[0].objectId ?? s.objectId;
    return defs!.pageLayouts[o.pageLayouts?.[id] ?? "page"] ?? defs!.pageLayouts.page ?? BUILTIN.page!;
  };
  const copyright = strip(typeof t.copyright === "string" ? t.copyright : (o.copyright ?? ""));
  const crights = new Set([copyright, copyright.replace(CLASSIFICATION, "")].filter(Boolean));
  const L = new TextLayout(o.metrics ?? [], createTextMetrics(font, mono), font);
  const codeIds = new Set(o.codeIds ?? []);
  const accentSoft = typeof t.ACCENT_SOFT === "string" && t.ACCENT_SOFT.trim() ? t.ACCENT_SOFT.trim().toUpperCase() : ACCENT_SOFT;
  const pageW = p.pageSize ? magnitudeEmu(p.pageSize.width) : PAGE_W, pageH = p.pageSize ? magnitudeEmu(p.pageSize.height) : PAGE_H;
  return { p, o, out, hit, referenceScopes, matched, reuse, font, mono, defs, copyrightX, copyrightY, legacyFooter,
    layoutOf, crights, L, codeIds, accentSoft, pageW, pageH };
}
export type DeckContext = ReturnType<typeof deckContext>;

export function pageContext(deck: DeckContext, s: Dict, k: number) {
  const { p, o, matched, layoutOf, defs, codeIds, pageW, pageH, copyrightX, copyrightY, crights, legacyFooter } = deck;
  const i = k + 1;
  const referenceId = o.local ? matched.get(i)?.[0].objectId : s.objectId;
  const reference = referenceId ? o.referenceMeta?.[referenceId] : undefined;
  const selected = layoutOf(s, k), lay = selected.extends === "page" ? selected : defs!.pageLayouts.page ?? BUILTIN.page!;
  const BODY_TOP = lay.body!.y * EMU, BODY_BOTTOM = lay.body!.bottom * EMU, LEAD_Y = snap(lay.title.y + LEAD_AT);
  const BODY_X = lay.body!.x * EMU, BODY_W = lay.body!.w * EMU;
  const TITLE_Y = snap(selected.title.y + (selected.extends === "cover" ? COVER_TITLE_GAP : selected.extends === "section" ? SECTION_TITLE_GAP : TITLE_GAP));
  const scheme = schemeOf(p, s.slideProperties?.masterObjectId);
  const bg = colorHex(pageFill(p, s, scheme), scheme) ?? "FFFFFF";
  const dark = selected.extends !== "page" || isDark(p, s, scheme); // 表紙・扉のパターンの地は明るいこともあるので、版面の系統を先に見る
  const bs = elementBoxes(s);
  const els: [Dict, Box][] = [...bs.values()].map(({ e, x, y, w, h }) => [e, [x, y, w, h].map((v) => v * 12700)]);
  const isSpot = isSpotlightPage(els, scheme, pageW, pageH);
  // 要素のキーはページの中の番号なので、Google のページでも対応づけた手元のページのキーで引ける
  const sourcePage = matched.get(i)?.[0] ?? (!o.local ? o.textSource?.deck.slides?.find((pg: Dict) => pg.objectId === s.objectId) : undefined);
  const localBoxes = elementBoxes(sourcePage ?? s);
  const sourceBoxes = new Map([...localBoxes.values()].map((b) => [b.e.objectId, b]));
  const sourceElementIds = new Map<Dict, string>();
  for (const [key, b] of bs) {
    const id = o.local ? matched.has(i) ? localBoxes.get(key)?.e.objectId : undefined : b.e.objectId;
    if (id) sourceElementIds.set(b.e, id);
  }
  const codeKeys = new Set([...localBoxes].filter(([, b]) => codeIds.has(b.e.objectId)).map(([key]) => key));
  const sourceIds = new Set(reference?.citationIds ?? []);
  const sourceKeys = new Set([...localBoxes].filter(([, b]) => sourceIds.has(b.e.objectId)).map(([key]) => key));
  const sources = new Set([...bs].filter(([key]) => sourceKeys.has(key)).map(([, b]) => b.e));
  const code = new Set([...bs].filter(([key]) => codeKeys.has(key)).map(([, b]) => b.e));
  const ups = new Map(ancestry(s.pageElements ?? []));
  const parts = new Set(groupLines(s.pageElements ?? []));
  const gbox = new Map<string, number[]>(), rootBox = new Map<string, number[]>();
  for (const [e, b] of els) {
    const g = ups.get(e.objectId);
    if (!g?.length) continue;
    for (const [map, gid] of [[gbox, g.at(-1)!], [rootBox, g[0]!]] as const) {
      const [x0, y0, x1, y1] = map.get(gid) ?? [b[0]!, b[1]!, b[0]! + b[2]!, b[1]! + b[3]!];
      map.set(gid, [Math.min(x0!, b[0]!), Math.min(y0!, b[1]!), Math.max(x1!, b[0]! + b[2]!), Math.max(y1!, b[1]! + b[3]!)]);
    }
  }
  const outer = (oid: string | null): Box | null => {
    const g = oid ? ups.get(oid) : undefined;
    if (!g?.length) return null;
    const t = gbox.get(g.at(-1)!)!;
    return [t[0]!, t[1]!, t[2]! - t[0]!, t[3]! - t[1]!];
  };
  const isFooterEl = (e: Dict, b: Box): boolean => {
    const sh: Dict = e.shape ?? {};
    const notice = shapeText(e);
    const copyrightShape = Math.abs(b[0]! / EMU - copyrightX) < 0.02 && Math.abs(b[1]! / EMU - copyrightY) < 0.02
      && (COPYRIGHT_FOOTER.test(notice) || crights.has(notice.replace(CLASSIFICATION, "")));
    return sh.placeholder?.type === "SLIDE_NUMBER" || copyrightShape
      || (legacyFooter && b[1]! >= (FOOTER.copyright.y - 0.13) * EMU);
  };
  const isBadgeEl = (e: Dict): boolean => !!ups.get(e.objectId)?.some((g) => BADGE_ID.test(g));
  return {
    s, i, dark, isSpot, selected, scheme, bg, reference, els, sourcePage, sourceBoxes, sourceElementIds,
    sources, code, ups, parts, rootBox, outer, isFooterEl, isBadgeEl, BODY_TOP, BODY_BOTTOM, BODY_X, BODY_W, LEAD_Y, TITLE_Y,
  };
}
export type PageContext = ReturnType<typeof pageContext>;
