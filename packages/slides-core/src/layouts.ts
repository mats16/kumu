// 名前つきの版面（テーマの pageLayouts）とデッキ全体のフッター（footer）。組み込みの値は、今までの定数（X・W・Y_KICK など）と同じ（docs/slides-layouts.md）。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, type SourceOrigin } from "@kumu/core/origin";
import { DEFAULT_TEXT_METRICS, emWidth, type TextMetrics } from "@kumu/core/text";
import { INSET } from "./consts.ts";

/** かたまり（タイトル・出典・会社名・話す人）。x は見えている文字の左端、y は文字の枠の上端（in）。w がなければ、表紙と扉はパターンの幅 */
export type Block = { x: number; y: number; w?: number };
/** 版面の領域。content はテーマに書いた既定の中身（部品の並び。ページが同じ名前の領域を書けば、ページのものに替わる） */
export type Area = { x: number; y: number; w: number; h: number; content?: unknown[] };
/** 本文の領域。下端は bottom で持つ（JSON の h は y + h にする） */
export type Body = { x: number; y: number; w: number; bottom: number };
export type Family = "page" | "cover" | "section";
export type PageLayout = { extends: Family; title: Block; body?: Body; citation?: Block; company?: Block; speaker?: Block; areas: Record<string, Area> };
export type Spot = { x: number; y: number; w: number };
export type Footer = { copyright: Spot; pageNumber: Spot };
/** テーマの既定 content の参照元。themeBaseDir が null なら、Google の目印由来で手元のファイルは読めない。 */
export type LayoutDefs = { pageLayouts: Record<string, PageLayout>; footer: Footer; badgeSlot: Spot; themeFile?: string; themeBaseDir?: string | null; themeLabel?: string };

/** 描くフッターの枠。ページ番号だけは内側の余白がないため、上端をそろえる。 */
export function footerFrames(f: Footer): Record<keyof Footer, [number, number, number, number]> {
  const c = f.copyright, n = f.pageNumber;
  return { copyright: [c.x - INSET, c.y, c.w + 2 * INSET, 0.28], pageNumber: [n.x, n.y + INSET, n.w, 0.28] };
}

export const PAGE_W = 13.333, PAGE_H = 7.5;
const X = 0.6, W = 12.13, HALF = 6.667, GAP = 0.4;
const SIDE_W = 5.663; // 半分の版面の文字の幅（右の余白 0.6 in、画像との間 0.4 in）
/** かたまりの中の並び（今のコードの値）: 本文のページはタイトルがキッカーの 0.22 in 下、リードが 0.8 in 下、リードがあれば本文を 0.16 in 下げる。
 * 表紙はタイトルがキッカーの 0.4 in 下。扉はタイトルが章番号の 1.55 in 下、サブタイトルが 2.3 in 下 */
export const TITLE_GAP = 0.22, LEAD_AT = 0.8, LEAD_GAP = 0.16, COVER_TITLE_GAP = 0.4, SECTION_TITLE_GAP = 1.55, SECTION_SUB_GAP = 2.3;
/** 位置の足し算の丸め（0.4 + 0.22 を 0.62 と同じ数にする。in の 6 桁は EMU より細かい） */
export const snap = (v: number): number => Math.round(v * 1e6) / 1e6;

const page = (x: number, w: number, areas: Record<string, Area> = {}): PageLayout => ({
  extends: "page", title: { x, y: 0.4, w }, body: { x, y: 1.62, w, bottom: 6.6 }, citation: { x, y: 6.68, w }, areas,
});
const IMAGE_H = 6.95; // 画像の下端はフッターの行（7.08 in）の上で止める

export const BUILTIN: Record<string, PageLayout> = {
  page: page(X, W),
  cover: { extends: "cover", title: { x: X, y: 2.3 }, company: { x: X, y: 6.7 }, speaker: { x: X, y: 6.25 }, areas: {} },
  section: { extends: "section", title: { x: X, y: 1.9 }, areas: {} },
  "image-left": page(HALF + GAP, SIDE_W, { image: { x: 0, y: 0, w: HALF, h: IMAGE_H } }),
  "image-right": page(X, SIDE_W, { image: { x: HALF, y: 0, w: HALF, h: IMAGE_H } }),
};
export const FOOTER: Footer = { copyright: { x: X, y: 7.08, w: 10.73 }, pageNumber: { x: 11.73, y: 7.08, w: 1.0 } };
/** ページの右上の札の置き場所（本文のページのキッカーの行の右端）。札の文字の大きさ（pt）、高さ・札の間・キッカーとの間（in） */
export const BADGE_SLOT: Spot = { x: 9.73, y: 0.4, w: 3.0 };
export const BADGE_PT = 10, BADGE_H = 0.26, BADGE_GAP = 0.08, BADGE_CLEAR = 0.15;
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
/** 札の幅（太字の文字の幅に、左右 1 字分と、tag の w: "fit" と同じ余り） */
export const badgeW = (text: string, metrics: TextMetrics = DEFAULT_TEXT_METRICS): number => (emWidth(text, false, true, undefined, metrics) * BADGE_PT) / 72 + (2 * BADGE_PT) / 72 + 0.06;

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
export const FAMILIES: readonly Family[] = ["page", "cover", "section"];
/** 版面のかたまりの名前（areas に同じ名前を書けない） */
const BLOCKS: Record<Family, string[]> = { page: ["title", "body", "citation"], cover: ["title", "company", "speaker"], section: ["title"] };
const ALL_BLOCKS = ["title", "body", "citation", "company", "speaker"];
const NAME = /^[a-z0-9-]+$/;
const publicName = (n: string): string => n === "section" ? "divider" : n;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sourceAt = (origin: SourceOrigin | undefined, ...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((p, k) => p && childOrigin(p, k), origin);

/** テーマの JSON の 1 つのかたまり（{x, y, w[, h]}）を確かめる。 */
function rect(v: unknown, where: string, keys: string[], need: string[], origin?: SourceOrigin): Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new KumuError(`${where}: {${keys.join(", ")}} で書く（in）`, origin);
  const o = v as Record<string, unknown>;
  const bad = Object.keys(o).filter((k) => !keys.includes(k));
  if (bad.length) throw new KumuError(`${where}: 知らないキー ${bad.join(", ")}（書けるもの: ${keys.join("・")}）`, sourceAt(origin, bad[0]!));
  const lack = need.filter((k) => !(k in o));
  if (lack.length) throw new KumuError(`${where}: ${lack.join(", ")} がない`, origin);
  for (const [k, x] of Object.entries(o)) {
    if (!num(x) || x < 0 || ((k === "w" || k === "h") && x <= 0)) throw new KumuError(`${where}.${k}: ${JSON.stringify(x)} は書けない（${k === "w" || k === "h" ? "0 より大きい数" : "0 以上の数"}。in）`, sourceAt(origin, k));
  }
  const r = o as Record<string, number>;
  const x0 = r.x ?? 0, y0 = r.y ?? 0;
  if (x0 + (r.w ?? 0) > PAGE_W + 0.01 || y0 + (r.h ?? 0) > PAGE_H + 0.01 || x0 > PAGE_W || y0 > PAGE_H)
    throw new KumuError(`${where}: ページ（${PAGE_W} × ${PAGE_H} in）の外にはみ出す`, origin);
  return r;
}

/** base に、テーマに書いた版面 raw を重ねる（書いた項目だけを変える）。 */
function overlay(base: PageLayout, raw: Record<string, any>, where: string, origin?: SourceOrigin): PageLayout {
  const fam = base.extends;
  const out: PageLayout = { ...base, title: { ...base.title }, areas: { ...base.areas } };
  for (const k of Object.keys(raw)) {
    if (k === "extends") continue;
    if (k === "areas") continue;
    if (!ALL_BLOCKS.includes(k)) throw new KumuError(`${where}: 知らないキー ${k}（書けるもの: extends・${BLOCKS[fam].join("・")}・areas）`, sourceAt(origin, k));
    if (!BLOCKS[fam].includes(k)) throw new KumuError(`${where}.${k}: ${publicName(fam)} の版面には書けない（${publicName(fam)} 系の版面のかたまりは ${BLOCKS[fam].join("・")}）`, sourceAt(origin, k));
  }
  if (raw.title !== undefined) out.title = { ...base.title, ...rect(raw.title, `${where}.title`, ["x", "y", "w"], [], sourceAt(origin, "title")) };
  for (const k of ["citation", "company", "speaker"] as const)
    if (raw[k] !== undefined) out[k] = { ...(base[k] ?? { x: X, y: 0 }), ...rect(raw[k], `${where}.${k}`, ["x", "y", "w"], [], sourceAt(origin, k)) };
  if (raw.body !== undefined) {
    const r = rect(raw.body, `${where}.body`, ["x", "y", "w", "h"], [], sourceAt(origin, "body"));
    const b = base.body!;
    const y = r.y ?? b.y;
    out.body = { x: r.x ?? b.x, y, w: r.w ?? b.w, bottom: r.h !== undefined ? snap(y + r.h) : b.bottom };
    if (out.body.bottom <= y) throw new KumuError(`${where}.body: 下端（${b.bottom} in）が上端 ${y} in より上にある。h を書く`, sourceAt(origin, "body"));
  }
  if (raw.areas !== undefined) {
    if (!raw.areas || typeof raw.areas !== "object" || Array.isArray(raw.areas)) throw new KumuError(`${where}.areas: {"名前": {x, y, w, h}, …} で書く`, sourceAt(origin, "areas"));
    for (const [n, a] of Object.entries(raw.areas)) {
      if (!NAME.test(n)) throw new KumuError(`${where}.areas: 領域の名前「${n}」は英小文字・数字・- だけにする`, sourceAt(origin, "areas", n));
      if (ALL_BLOCKS.includes(n)) throw new KumuError(`${where}.areas.${n}: かたまりの名前（${ALL_BLOCKS.join("・")}）と同じ名前は付けられない`, sourceAt(origin, "areas", n));
      const plain = !!a && typeof a === "object" && !Array.isArray(a);
      const { content, ...box } = plain ? (a as Record<string, unknown>) : {};
      out.areas[n] = rect(plain ? box : a, `${where}.areas.${n}`, ["x", "y", "w", "h"], ["x", "y", "w", "h"], sourceAt(origin, "areas", n)) as unknown as Area;
      if (content === undefined) continue;
      if (!Array.isArray(content)) throw new KumuError(`${where}.areas.${n}.content: 部品の並び（[{"type": "image", …}]）で書く`, sourceAt(origin, "areas", n, "content"));
      out.areas[n].content = content; // 部品は、組むときにページの部品と同じく確かめる
    }
  }
  // 部分上書きで省略した座標と幅も、継承した値と合わせてから境界を確かめる
  for (const k of ["title", "citation", "company", "speaker"] as const)
    if (out[k]) rect(out[k], `${where}.${k}`, ["x", "y", "w"], [], sourceAt(origin, k));
  if (out.body) rect({ x: out.body.x, y: out.body.y, w: out.body.w, h: snap(out.body.bottom - out.body.y) }, `${where}.body`, ["x", "y", "w", "h"], [], sourceAt(origin, "body"));
  return out;
}

/** テーマの pageLayouts と footer を、組み込みと合わせた値にする。読めなければ止める（where はエラーの場所）。 */
export function layoutDefs(t: { pageLayouts?: unknown; footer?: unknown; badgeSlot?: unknown }, where = "テーマ", origin?: SourceOrigin): LayoutDefs {
  const raw = t.pageLayouts ?? {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new KumuError(`${where}.pageLayouts: {"名前": {…}, …} で書く`, sourceAt(origin, "pageLayouts"));
  const ls: Record<string, PageLayout> = { ...BUILTIN };
  const entries = Object.entries(raw as Record<string, any>);
  for (const [n, v] of entries) {
    const at = `${where}.pageLayouts.${publicName(n)}`;
    const source = sourceAt(origin, "pageLayouts", publicName(n));
    if (!NAME.test(n)) throw new KumuError(`${where}.pageLayouts: 版面の名前「${n}」は英小文字・数字・- だけにする`, source);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new KumuError(`${at}: {…} で書く`, source);
    if (n in BUILTIN) {
      if ("extends" in v && v.extends !== BUILTIN[n]!.extends) throw new KumuError(`${at}.extends: 組み込みの版面 ${publicName(n)} は ${publicName(BUILTIN[n]!.extends)} 系。extends は書かない`, sourceAt(source, "extends"));
    } else if (!("extends" in v)) throw new KumuError(`${at}: extends がない（元にする版面 ${FAMILIES.map(publicName).join("・")} を書く）`, source);
    else if (!(FAMILIES as readonly unknown[]).includes(v.extends)) throw new KumuError(`${at}.extends: ${JSON.stringify(v.extends)} は元にできない（${FAMILIES.map(publicName).join("・")} のどれか）`, sourceAt(source, "extends"));
  }
  // 組み込みの名前の上書きを先に（extends の元は、テーマで上書きした page・cover・section）
  for (const [n, v] of entries) if (n in BUILTIN) ls[n] = overlay(BUILTIN[n]!, v, `${where}.pageLayouts.${publicName(n)}`, sourceAt(origin, "pageLayouts", publicName(n)));
  for (const [n, v] of entries) if (!(n in BUILTIN)) ls[n] = overlay(ls[v.extends]!, v, `${where}.pageLayouts.${publicName(n)}`, sourceAt(origin, "pageLayouts", publicName(n)));
  const f = t.footer ?? {};
  if (!f || typeof f !== "object" || Array.isArray(f)) throw new KumuError(`${where}.footer: {"copyright": {x, y, w}, "pageNumber": {x, y, w}} で書く`, sourceAt(origin, "footer"));
  const bad = Object.keys(f).filter((k) => k !== "copyright" && k !== "pageNumber");
  if (bad.length) throw new KumuError(`${where}.footer: 知らないキー ${bad.join(", ")}（書けるもの: copyright・pageNumber）`, sourceAt(origin, "footer", bad[0]!));
  const fo = f as Record<string, unknown>;
  const footer: Footer = {
    copyright: { ...FOOTER.copyright, ...(fo.copyright !== undefined ? rect(fo.copyright, `${where}.footer.copyright`, ["x", "y", "w"], [], sourceAt(origin, "footer", "copyright")) : {}) },
    pageNumber: { ...FOOTER.pageNumber, ...(fo.pageNumber !== undefined ? rect(fo.pageNumber, `${where}.footer.pageNumber`, ["x", "y", "w"], [], sourceAt(origin, "footer", "pageNumber")) : {}) },
  };
  for (const [k, [x, y, w, h]] of Object.entries(footerFrames(footer)))
    rect({ x, y, w, h }, `${where}.footer.${k}`, ["x", "y", "w", "h"], [], sourceAt(origin, "footer", k));
  const badgeSlot: Spot = { ...BADGE_SLOT, ...(t.badgeSlot !== undefined ? rect(t.badgeSlot, `${where}.badgeSlot`, ["x", "y", "w"], [], sourceAt(origin, "badgeSlot")) : {}) };
  rect({ ...badgeSlot, h: BADGE_H }, `${where}.badgeSlot`, ["x", "y", "w", "h"], [], sourceAt(origin, "badgeSlot"));
  const file = (t as { $file?: unknown }).$file;
  return { pageLayouts: ls, footer, badgeSlot, ...(typeof file === "string" ? { themeFile: file } : {}) };
}

/** 表紙・扉のパターンが選んだ版面の名前を確かめる。 */
export function checkPattern(defs: LayoutDefs, kind: "cover" | "section", name: string, where: string, origin?: SourceOrigin): void {
  const l = defs.pageLayouts[name];
  if (!l) throw new KumuError(`${where}.pageLayout: 版面「${publicName(name)}」がない（${publicName(kind)} 系の版面: ${names(defs, kind).map(publicName).join("・")}）`, origin);
  if (l.extends !== kind) throw new KumuError(`${where}.pageLayout: 版面「${publicName(name)}」は ${publicName(l.extends)} 系。${kind === "cover" ? "表紙" : "扉"}のパターンには ${publicName(kind)} 系（${names(defs, kind).map(publicName).join("・")}）を選ぶ`, origin);
}

export const names = (defs: LayoutDefs, fam: Family): string[] => Object.keys(defs.pageLayouts).filter((n) => defs.pageLayouts[n]!.extends === fam);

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

/** 長い辺 4096 px の画素の大きさ（比の誤差は 0.03% 未満）と、仮の画像のファイルの名前。 */
export function fitName(w: number, h: number): [number, number, string] {
  const L = 4096, pw = w >= h ? L : Math.max(1, Math.round((L * w) / h)), ph = w >= h ? Math.max(1, Math.round((L * h) / w)) : L;
  return [pw, ph, `${pw}x${ph}-v2.png`]; // v2: 2026-12-03 にチャンクの後ろに 0 が余る PNG を書いていた（Google が読めない）
}
