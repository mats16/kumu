import type { BuildInput, Req, Theme as BuildTheme } from "./deck.ts";
// Google Slides のテーマ要求と、保存済みデッキとの比較。
import { deepEqual as isDeepStrictEqual } from "@kumu/core/fs";
import { FONT, themeFont } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { BLANK, COPYRIGHT_PT, EMU } from "@kumu/slides-core/layout/constants";
import { NAMED, SLOTS, MUTED } from "@kumu/elements/palette";
import { layoutDefs, type Footer } from "@kumu/elements/layouts";
import { DEFAULT_THEME_CONTEXT, fixed, rgb, themeSlots, type Dict, type Theme, type ElementTheme } from "@kumu/elements/theme";
import { deckFont, deckTheme, isBlank, markValues, numberPlace, placeholders, themeFrom, themeMark, themePages } from "@kumu/slides-core/theme";

export const pt = (v: number) => ({ magnitude: v, unit: "PT" });

/** 役割の名前ならテーマの色、6 桁ならその色。 */
export function paint(c: string, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): Dict {
  const k = c in ctx.named ? ctx.named[c]! : fixed(NAMED[c] ?? c, ctx);
  return (SLOTS as readonly string[]).includes(k) ? { themeColor: k } : { rgbColor: rgb(k) };
}

export function numberStyle(oid: string, color = MUTED, ctx: ElementTheme = DEFAULT_THEME_CONTEXT): Dict[] {
  return [
    { updateTextStyle: { objectId: oid, textRange: { type: "ALL" }, style: { fontSize: pt(COPYRIGHT_PT), foregroundColor: { opaqueColor: paint(color, ctx) } }, fields: "fontSize,foregroundColor" } },
    { updateParagraphStyle: { objectId: oid, textRange: { type: "ALL" }, style: { lineSpacing: 100, spaceAbove: pt(0), spaceBelow: pt(0) }, fields: "lineSpacing,spaceAbove,spaceBelow" } },
  ];
}

/** ページ番号の枠 e を numberPlace に置く変形（applyMode ABSOLUTE。縮尺は枠の今の大きさから）。 */
export function numberTransform(e: Dict, f: Footer): Dict {
  const [x, y, w, h] = numberPlace(f), size = e.size;
  return { updatePageElementTransform: { objectId: e.objectId, applyMode: "ABSOLUTE", transform: {
    scaleX: (w * EMU) / size.width.magnitude, scaleY: (h * EMU) / size.height.magnitude, translateX: roundHalfEven(x * EMU), translateY: roundHalfEven(y * EMU), unit: "EMU" } } };
}

/** マスターと Blank のページ番号の枠を実際の位置と比べる。指定を外した場合も既定位置に戻す。 */
export function numberReqs(t: Theme, p: Dict, syncDefault = false): Dict[] {
  const specified = ({ footer }: Theme) => footer && typeof footer === "object" && "pageNumber" in footer;
  if (!syncDefault && !specified(t) && !specified(markValues(p))) return [];
  const f = layoutDefs(t).footer, [x, y, w, h] = numberPlace(f).map((v) => roundHalfEven(v * EMU));
  const els = deckParts(p).flatMap((pg) => (pg?.pageElements ?? []).filter(isNum));
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.0005 * EMU; // Google は 3,000,000 EMU の正方形の縮尺を小数 4 けたに丸めて返す（高さ 256032 EMU が 255900 になる。2026-12-03）
  return els.filter((e) => e.size).flatMap((e) => {
    const tr = e.transform ?? {}, sw = e.size.width.magnitude * (tr.scaleX ?? 1), sh = e.size.height.magnitude * (tr.scaleY ?? 1);
    if (tr.unit === "EMU" && near(tr.translateX ?? 0, x!) && near(tr.translateY ?? 0, y!) && near(sw, w!) && near(sh, h!)) return [];
    return [numberTransform(e, f)];
  });
}

/** 組む requests の書体 FONT を font にする（fontFamily の値だけ）。 */
export function refont(o: any, font: string): any {
  if (Array.isArray(o)) return o.map((v) => refont(v, font));
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "fontFamily" && v === FONT ? font : refont(v, font)]));
  return o;
}

/** deck の要求に、デッキ p の書体と、Blank のレイアウトの ID を入れたもの。 */
export function resolveRequests(deck: { reqs: Dict[] }, p: Dict): Dict[] {
  const ls = p.layouts.filter(isBlank);
  const layout = ls.find((l: Dict) => l.layoutProperties.displayName === BLANK)?.objectId ?? (p.layouts.length === 1 && ls.length ? ls[0].objectId : null);
  if (!layout) throw new KumuError(`Layout "${BLANK}" is missing. Recreate this deck with kumu new`);
  return JSON.parse(JSON.stringify(refont(deck.reqs, deckFont(p))).replaceAll('"@LAYOUT"', JSON.stringify(layout)));
}

/** デッキ p の [マスター, Blank のレイアウト]。テーマを当てる枠（themeReqs）。Blank がなければ null。 */
export function deckParts(p: Dict): [Dict, Dict | null] {
  const ls = (p.layouts ?? []).filter(isBlank);
  return [p.masters[0], ls.find((l: Dict) => l.layoutProperties?.displayName === BLANK) ?? ls[0] ?? null];
}

const isNum = (e: Dict) => { const ph = placeholders({ pageElements: [e] }); return ph.length === 1 && ph[0] === "SLIDE_NUMBER"; };

/** マスター master とレイアウト blank を、テーマ t の配色・書体・目印にする要求。目印はページ番号の枠の代替テキストに書く。new と build が送る。 */
export function themeReqs(name: string, t: Theme, master: Dict, blank: Dict | null): Dict[] {
  const font = themeFont(t);
  const reqs: Dict[] = [{ updatePageProperties: { objectId: master.objectId, pageProperties: { colorScheme: { colors: Object.entries(themeSlots(t)).map(([k, v]) => ({ type: k, color: rgb(v) })) } }, fields: "colorScheme.colors" } }];
  for (const pg of [master, blank])
    for (const e of pg?.pageElements ?? []) {
      const ph = e.shape?.placeholder?.type;
      if (!ph) continue;
      reqs.push({ updateTextStyle: { objectId: e.objectId, textRange: { type: "ALL" }, style: { fontFamily: font }, fields: "fontFamily" } });
      if (isNum(e)) reqs.push({ updatePageElementAltText: { objectId: e.objectId, description: themeMark(name, t) } });
    }
  return reqs;
}

/** [slides-component-020] デッキ p のマスターとテーマのファイルの値 t の違い（値の違うキーの並び。同じなら []）。build がマスターをそろえる（themeReqs）。 */
export function themeDiff(name: string, t: Theme, p: Dict): string[] {
  const want = themeFrom(themePages(name, t)), have = themeFrom(p);
  return [...(deckTheme(p) !== name ? ["theme"] : []), ...[...new Set([...Object.keys(want), ...Object.keys(have)])].filter((k) => !isDeepStrictEqual(want[k], have[k]))];
}

/** build と保存後の lint が、同じレイアウト・テーマ適用後の書体で要求を解く（送信しない）。 */
export function resolveBuild(deck: BuildInput, p: any, theme: BuildTheme | null = null): { themed: string[]; q: any; reqs: Req[] } {
  const themed = theme ? themeDiff(theme[0], theme[1], p) : [];
  const q = themed.length ? { ...p, masters: themePages(theme![0], theme![1]).masters } : p;
  const reqs = resolveRequests(deck, q);
  return { themed, q, reqs };
}
