import { SLIDES_RULES as RULES, type RuleId } from "@kumu/slides-core/lint-rules";
import { strip } from "@kumu/core/py";
import { cells, flattenElements, magnitudeEmu, readParagraphs, paragraphText } from "../presentation/elements.ts";
import { PAGE_HASH, PAGE_KEY, pageKey } from "../presentation/page-identity.ts";
import { boxes as elementBoxes, matchBoxes } from "../presentation/geometry.ts";
import { deckMark, isBlank } from "@kumu/slides-core/theme";
import { type Dict } from "@kumu/elements/theme";
import type { Diagnostic, LintOptions } from "./diagnostics.ts";
import { cut, shapeText, hasText } from "./shapes.ts";
import { PAGE_W, PAGE_H } from "./page.ts";

/** Google のデッキ g の何枚目 → [同じ中身の手元のページ, 手元の何枚目]。同じ中身のページは ID の末尾のハッシュが同じ。
 * 保存済みのファイル名の印があれば、それも照合する。候補が 1 つに決まらないページは入れない。 */
export function localPages(g: Dict, local: NonNullable<LintOptions["local"]>): Map<number, [Dict, number]> {
  const byHash = new Map<string, [Dict, number][]>();
  (local.deck.slides ?? []).forEach((s: Dict, k: number) => {
    const h = local.hashes[s.objectId];
    if (h) byHash.set(h, [...(byHash.get(h) ?? []), [s, k + 1]]);
  });
  const keys = new Map(Object.entries(local.pageNames ?? {}).map(([name, id]) => [id, pageKey(name)]));
  const out = new Map<number, [Dict, number]>();
  (g.slides ?? []).forEach((s: Dict, k: number) => {
    const h = PAGE_HASH.exec(s.objectId ?? "")?.[1];
    if (!h) return;
    const savedKey = PAGE_KEY.exec(s.objectId ?? "")?.[1];
    const candidates = (byHash.get(h) ?? []).filter(([x]) => !savedKey || local.pageNames === undefined || keys.get(x.objectId) === savedKey);
    if (candidates.length === 1) out.set(k + 1, candidates[0]!);
  });
  return out;
}

const textOf = (e: Dict): string => cells(e).map(([t]) => readParagraphs(t).map(paragraphText).join("\n")).join("\t");

/** 保存したデッキ g の、組んだ形にないもの: 画面で足したページ・要素、直した文字、kumu の使わないレイアウトとプレースホルダー、テーマの目印 */
export function lintSavedSlides(g: Dict, matched: ReturnType<typeof localPages>, out: Diagnostic[]): void {
  const sourcePages = new Map<number, number>();
  const sourceIds = new Map<string, string>();
  const hit = (rule: RuleId, page: number, message: string, objectId?: string) =>
    out.push({ rule, layer: "google", severity: RULES[rule].severity, page, message, ...(objectId ? { objectId } : {}) });
  if (!deckMark(g)) hit("google/theme-mark", 0, "Missing theme marker on the master. Checked fonts, monospace and copyright using defaults. Recreate the deck with kumu new");
  const layouts = new Map<string, Dict>((g.layouts ?? []).map((l: Dict) => [l.objectId, l]));
  (g.slides ?? []).forEach((s: Dict, k: number) => {
    const i = k + 1, h = PAGE_HASH.exec(s.objectId ?? "")?.[1];
    if (!h) {
      hit("google/added-page", i, "Page added manually or built with an older version. The next apply will replace it. Add it to the JSON to keep it");
      return;
    }
    const lay = layouts.get(s.slideProperties?.layoutObjectId);
    if (lay && !isBlank(lay))
      hit("google/layout", i, `Unexpected layout "${lay.layoutProperties?.displayName ?? lay.objectId}". kumu uses Blank`);
    const run = /^(.*)_\d+/.exec(s.objectId)?.[1] ?? "";
    for (const [e] of flattenElements(s.pageElements ?? [])) {
      const ph = e.shape?.placeholder?.type;
      if (ph && ph !== "SLIDE_NUMBER" && hasText(e)) hit("google/placeholder", i, `Placeholder text on ${ph}: "${cut(shapeText(e), 20)}". Excluded from size checks because the layout sets its size and font`, e.objectId);
      else if (!ph && !(e.objectId ?? "").startsWith(`${run}_`)) hit("google/added-element", i, `Manually added element${hasText(e) ? ` "${cut(shapeText(e), 20)}"` : ""} will disappear when this page is rebuilt. Add it to the JSON to keep it`, e.objectId);
    }
    const m = matched.get(i);
    if (!m) return; // 同じ中身だけでは、元のファイルは決まらない
    const [want, sourcePage] = m;
    sourcePages.set(i, sourcePage);
    const actual = elementBoxes(s), a = elementBoxes(want);
    const tx = (g.pageSize ? magnitudeEmu(g.pageSize.width) : PAGE_W) / 12700 * 0.0025;
    const ty = (g.pageSize ? magnitudeEmu(g.pageSize.height) : PAGE_H) / 12700 * 0.0025;
    matchBoxes(actual, a, tx, ty);
    for (const [key, { e }] of actual) {
      const l = a.get(key)?.e;
      if (l) sourceIds.set(e.objectId, l.objectId);
      if (l && (e.shape || e.table) && textOf(e) !== textOf(l))
        hit("google/edited-text", i, `Saved text "${cut(strip(textOf(e).replace(/\s+/gu, " ")), 20)}" differs from JSON "${cut(strip(textOf(l).replace(/\s+/gu, " ")), 20)}". Copy manual edits into the JSON`, e.objectId);
    }
  });
  for (const d of out) {
    if (d.rule === "build/warning" || d.rule.startsWith("html/")) continue; // 組む警告の出典は取り込み時に付けた手元のページ番号
    d.sourcePage = sourcePages.get(d.page) ?? 0;
    const id = d.objectId && sourceIds.get(d.objectId);
    if (id) d.sourceObjectId = id;
  }
}
/** Google 側と照合できた手元ページ番号 → Google 側の先頭ページ番号。 */
export function sourcePageMap(matched: ReturnType<typeof localPages>): Map<number, number> {
  const map = new Map<number, number>();
  for (const [googlePage, [, sourcePage]] of matched) if (!map.has(sourcePage)) map.set(sourcePage, googlePage);
  return map;
}
