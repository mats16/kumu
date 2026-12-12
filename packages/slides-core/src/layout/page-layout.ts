import { KumuError } from "@kumu/core/errors";
import { DEFAULT_TEXT_METRICS, emWidth, type TextMetrics } from "@kumu/core/text";
import { BADGE_H, footerFrames, publicName, names, snap, PAGE_W, type LayoutDefs, type PageLayout, type Spot } from "@kumu/elements/layouts";

export const TITLE_GAP = 0.22, LEAD_AT = 0.8, LEAD_GAP = 0.16, COVER_TITLE_GAP = 0.4, SECTION_TITLE_GAP = 1.55, SECTION_SUB_GAP = 2.3;
export const BADGE_PT = 10, BADGE_GAP = 0.08, BADGE_CLEAR = 0.15;
/** 札の幅（太字の文字の幅に、左右 1 字分と、tag の w: "fit" と同じ余り） */
export const badgeW = (text: string, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number => (emWidth(text, false, true, undefined, metrics) * BADGE_PT) / 72 + (2 * BADGE_PT) / 72 + 0.06;

/** 左上のキッカーの角タブと右上角の札の共通の高さ（in）。角タブの文字の大きさは 11pt 太字（ACCENT 地でコントラスト基準 3.0 を満たす） */
export const CORNER_TAB_H = 0.34, KICKER_TAB_PT = 11, KICKER_NUM_MIN_W = 0.46;
export type KickerSpec = { text?: string; num?: string; placement?: "title" | "corner" };
export type BadgePlacement = "slot" | "corner";
/** 角タブ 1 枚の幅（太字の文字の幅に、左右 1 字分と余り） */
export const kickerTabW = (text: string, min = 0, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number => Math.max(min, (emWidth(text, false, true, undefined, metrics) * KICKER_TAB_PT) / 72 + (2 * KICKER_TAB_PT) / 72 + 0.06);
/** 左上の角タブ（num と text の四角と、全体を囲む四角 [x, y, w, h] in）。 */
export function kickerCornerBoxes(k: KickerSpec, metrics: TextMetrics = DEFAULT_TEXT_METRICS): { num?: [number, number, number, number]; text?: [number, number, number, number]; all: [number, number, number, number] } {
  let x = 0;
  let num: [number, number, number, number] | undefined;
  if (k.num) {
    const w = kickerTabW(k.num, KICKER_NUM_MIN_W, metrics);
    num = [0, 0, w, CORNER_TAB_H];
    x = w;
  }
  let text: [number, number, number, number] | undefined;
  if (k.text) {
    const w = kickerTabW(k.text, 0, metrics);
    text = [x, 0, w, CORNER_TAB_H];
    x += w;
  }
  return { ...(num ? { num } : {}), ...(text ? { text } : {}), all: [0, 0, x, CORNER_TAB_H] };
}
/** 札を置き場所の右端にそろえて、左から並べた四角 [x, y, w, h]（in）。入りきらなければ止める。 */
export function badgeBoxes(slot: Spot, texts: string[], where: string, placement: BadgePlacement = "slot", metrics: TextMetrics = DEFAULT_TEXT_METRICS): [number, number, number, number][] {
  const ws = texts.map((t) => badgeW(t, metrics)), need = ws.reduce((a, b) => a + b, 0) + BADGE_GAP * (ws.length - 1);
  const limit = placement === "corner" ? PAGE_W : slot.w;
  if (need > limit + 1e-9) {
    throw new KumuError(placement === "corner"
      ? `${where}: 札がページの幅（${PAGE_W} in）に入らない（要る幅 ${need.toFixed(2)} in）。札の文字を短くするか、数を減らす`
      : `${where}: 札が置き場所の幅（テーマの badgeSlot.w ${slot.w} in）に入らない（要る幅 ${need.toFixed(2)} in）。札の文字を短くするか、数を減らすか、テーマの badgeSlot.w を広げる`);
  }
  let x = (placement === "corner" ? PAGE_W : slot.x + slot.w) - need;
  const y = placement === "corner" ? 0 : slot.y, h = placement === "corner" ? CORNER_TAB_H : BADGE_H;
  return ws.map((w) => {
    const r: [number, number, number, number] = [x, y, w, h];
    x += w + BADGE_GAP;
    return r;
  });
}
/** ページが選んだ版面（page 系だけ）。 */
export function pageLayoutOf(defs: LayoutDefs, name: string | null | undefined, where: string): PageLayout {
  const n = name ?? "page", l = defs.pageLayouts[n];
  if (!l || l.extends !== "page") throw new KumuError(`${where}.pageLayout: ${l ? `版面「${n}」は ${publicName(l.extends)} 系で、本文のページには使えない` : `版面「${n}」がない`}（本文のページの版面: ${names(defs, "page").join("・")}）`);
  return l;
}

const hits = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/** 止めずに知らせる版面とフッターの重なり（組むときの警告）。 */
export function layoutWarnings(defs: LayoutDefs): string[] {
  const out: string[] = [];
  const { copyright: cb, pageNumber: nb } = footerFrames(defs.footer);
  if (hits(cb, nb)) out.push("テーマの footer の copyright と pageNumber が重なる");
  const top = Math.min(cb[1], nb[1]);
  const badge: [number, number, number, number] = [defs.badgeSlot.x, defs.badgeSlot.y, defs.badgeSlot.w, BADGE_H];
  for (const [name, l] of Object.entries(defs.pageLayouts)) {
    const rs: [string, [number, number, number, number]][] = [];
    if (l.body) rs.push(["body", [l.body.x, l.body.y, l.body.w, l.body.bottom - l.body.y]]);
    if (l.citation) rs.push(["citation", [l.citation.x, l.citation.y, l.citation.w ?? 0, 0.3]]);
    for (const [k, a] of Object.entries(l.areas)) rs.push([`areas.${k}`, [a.x, a.y, a.w, a.h]]);
    for (const [k, r] of rs) if (r[1] + r[3] > top + 0.001 && (hits(r, cb) || hits(r, nb))) out.push(`テーマの版面 ${publicName(name)} の ${k} が、フッターの行（${top} in から ${cb[3]} in）に重なる`);
    // 札の行は本文のページのキッカーの行に置く（キッカーは札の手前で縮める）。タイトルの文字に 0.05 in より深くかかれば知らせる
    const gap = l.extends === "page" ? TITLE_GAP : l.extends === "cover" ? COVER_TITLE_GAP : SECTION_TITLE_GAP;
    const title: [number, number, number, number] = [l.title.x, snap(l.title.y + gap) + 0.05, l.title.w ?? PAGE_W - l.title.x, 0.45];
    if (hits(badge, title)) out.push(`テーマの badgeSlot が、版面 ${publicName(name)} のタイトルに重なる。badgeSlot の y を上げるか、版面の title を下げる`);
  }
  return out;
}
