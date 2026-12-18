// 名前つきの版面（テーマの pageLayouts）とデッキ全体のフッター（footer）。組み込みの値は、今までの定数（X・W・Y_KICK など）と同じ（docs/slides-layouts.md）。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, type SourceOrigin } from "@kumu/core/origin";

const INSET = 0.1;

/** かたまり（タイトル・出典・会社名・話す人）。x は見えている文字の左端、y は文字の枠の上端（in）。w がなければ、表紙と扉はパターンの幅 */
export type Block = { x: number; y: number; w?: number };
/** 版面の領域。content はテーマに書いた既定の中身（部品の並び。ページが同じ名前の領域を書けば、ページのものに替わる） */
export type Area = { x: number; y: number; w: number; h: number; content?: unknown[] };
/** 本文の領域。下端は bottom で持つ（JSON の h は y + h にする） */
export type Body = { x: number; y: number; w: number; bottom: number };
export type Family = "page" | "cover" | "section";
export type PageLayout = { extends: Family; title: Block; body?: Body; citation?: Block; company?: Block; speaker?: Block; areas: Record<string, Area> };
export type Spot = { x: number; y: number; w: number };
export type Footer = Record<"copyright" | "pageNumber", Spot & { h?: number }>;
/** テーマの既定 content の参照元。themeBaseDir が null なら、Google の目印由来で手元のファイルは読めない。 */
export type LayoutDefs = { pageLayouts: Record<string, PageLayout>; footer: Footer; badgeSlot: Spot; themeFile?: string; themeBaseDir?: string | null; themeLabel?: string };

/** 描くフッターの枠。ページ番号だけは内側の余白がないため、上端をそろえる。 */
export function footerFrames(f: Footer): Record<keyof Footer, [number, number, number, number]> {
  const c = f.copyright, n = f.pageNumber;
  return { copyright: [c.x - INSET, c.y, c.w + 2 * INSET, c.h ?? 0.28], pageNumber: [n.x, n.y + INSET, n.w, n.h ?? 0.28] };
}

export const PAGE_W = 13.333, PAGE_H = 7.5;
const X = 0.6, W = 12.13, HALF = 6.667, GAP = 0.4;
const SIDE_W = 5.663; // 半分の版面の文字の幅（右の余白 0.6 in、画像との間 0.4 in）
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
export const BADGE_H = 0.26;

export const FAMILIES: readonly Family[] = ["page", "cover", "section"];
/** 版面のかたまりの名前（areas に同じ名前を書けない） */
const BLOCKS: Record<Family, string[]> = { page: ["title", "body", "citation"], cover: ["title", "company", "speaker"], section: ["title"] };
const ALL_BLOCKS = ["title", "body", "citation", "company", "speaker"];
const NAME = /^[a-z0-9-]+$/;
export const publicName = (n: string): string => n === "section" ? "divider" : n;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sourceAt = (origin: SourceOrigin | undefined, ...keys: (string | number)[]) => keys.reduce<SourceOrigin | undefined>((p, k) => p && childOrigin(p, k), origin);

/** テーマの JSON の 1 つのかたまり（{x, y, w[, h]}）を確かめる。 */
function rect(v: unknown, where: string, keys: string[], need: string[], origin?: SourceOrigin, minY = 0): Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new KumuError(`${where}: expected {${keys.join(", ")}} in inches`, origin);
  const o = v as Record<string, unknown>;
  const bad = Object.keys(o).filter((k) => !keys.includes(k));
  if (bad.length) throw new KumuError(`${where}: unknown key ${bad.join(", ")}. Allowed keys: ${keys.join(", ")}`, sourceAt(origin, bad[0]!));
  const lack = need.filter((k) => !(k in o));
  if (lack.length) throw new KumuError(`${where}: missing ${lack.join(", ")}`, origin);
  for (const [k, x] of Object.entries(o)) {
    if (!num(x) || x < (k === "y" ? minY : 0) || ((k === "w" || k === "h") && x <= 0)) throw new KumuError(`${where}.${k}: invalid value ${JSON.stringify(x)}. Expected ${k === "w" || k === "h" ? "a positive number" : "a nonnegative number"} in inches.`, sourceAt(origin, k));
  }
  const r = o as Record<string, number>;
  const x0 = r.x ?? 0, y0 = r.y ?? 0;
  if (x0 + (r.w ?? 0) > PAGE_W + 0.01 || y0 + (r.h ?? 0) > PAGE_H + 0.01 || x0 > PAGE_W || y0 > PAGE_H)
    throw new KumuError(`${where}: extends beyond the page (${PAGE_W} × ${PAGE_H} in)`, origin);
  return r;
}

/** base に、テーマに書いた版面 raw を重ねる（書いた項目だけを変える）。 */
function overlay(base: PageLayout, raw: Record<string, any>, where: string, origin?: SourceOrigin): PageLayout {
  const fam = base.extends;
  const out: PageLayout = { ...base, title: { ...base.title }, areas: { ...base.areas } };
  for (const k of Object.keys(raw)) {
    if (k === "extends") continue;
    if (k === "areas") continue;
    if (!ALL_BLOCKS.includes(k)) throw new KumuError(`${where}: unknown key ${k}. Allowed keys: extends, ${BLOCKS[fam].join(", ")}, areas`, sourceAt(origin, k));
    if (!BLOCKS[fam].includes(k)) throw new KumuError(`${where}.${k}: invalid block for a ${publicName(fam)} layout. Supported ${publicName(fam)} blocks: ${BLOCKS[fam].join(", ")}`, sourceAt(origin, k));
  }
  if (raw.title !== undefined) out.title = { ...base.title, ...rect(raw.title, `${where}.title`, ["x", "y", "w"], [], sourceAt(origin, "title")) };
  for (const k of ["citation", "company", "speaker"] as const)
    if (raw[k] !== undefined) out[k] = { ...(base[k] ?? { x: X, y: 0 }), ...rect(raw[k], `${where}.${k}`, ["x", "y", "w"], [], sourceAt(origin, k)) };
  if (raw.body !== undefined) {
    const r = rect(raw.body, `${where}.body`, ["x", "y", "w", "h"], [], sourceAt(origin, "body"));
    const b = base.body!;
    const y = r.y ?? b.y;
    out.body = { x: r.x ?? b.x, y, w: r.w ?? b.w, bottom: r.h !== undefined ? snap(y + r.h) : b.bottom };
    if (out.body.bottom <= y) throw new KumuError(`${where}.body: bottom (${b.bottom} in) must be below top (${y} in). Set h.`, sourceAt(origin, "body"));
  }
  if (raw.areas !== undefined) {
    if (!raw.areas || typeof raw.areas !== "object" || Array.isArray(raw.areas)) throw new KumuError(`${where}.areas: expected {"name": {x, y, w, h}, …}`, sourceAt(origin, "areas"));
    for (const [n, a] of Object.entries(raw.areas)) {
      if (!NAME.test(n)) throw new KumuError(`${where}.areas: invalid area name "${n}". Use lowercase letters, digits and hyphens.`, sourceAt(origin, "areas", n));
      if (ALL_BLOCKS.includes(n)) throw new KumuError(`${where}.areas.${n}: area names cannot match block names (${ALL_BLOCKS.join(", ")})`, sourceAt(origin, "areas", n));
      const plain = !!a && typeof a === "object" && !Array.isArray(a);
      const { content, ...box } = plain ? (a as Record<string, unknown>) : {};
      out.areas[n] = rect(plain ? box : a, `${where}.areas.${n}`, ["x", "y", "w", "h"], ["x", "y", "w", "h"], sourceAt(origin, "areas", n)) as unknown as Area;
      if (content === undefined) continue;
      if (!Array.isArray(content)) throw new KumuError(`${where}.areas.${n}.content: expected an array of elements such as [{"type": "image", …}]`, sourceAt(origin, "areas", n, "content"));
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
export function layoutDefs(t: { pageLayouts?: unknown; footer?: unknown; badgeSlot?: unknown }, where = "theme", origin?: SourceOrigin): LayoutDefs {
  const raw = t.pageLayouts ?? {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new KumuError(`${where}.pageLayouts: expected {"name": {…}, …}`, sourceAt(origin, "pageLayouts"));
  const ls: Record<string, PageLayout> = { ...BUILTIN };
  const entries = Object.entries(raw as Record<string, any>);
  for (const [n, v] of entries) {
    const at = `${where}.pageLayouts.${publicName(n)}`;
    const source = sourceAt(origin, "pageLayouts", publicName(n));
    if (!NAME.test(n)) throw new KumuError(`${where}.pageLayouts: invalid layout name "${n}". Use lowercase letters, digits and hyphens.`, source);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new KumuError(`${at}: expected an object`, source);
    if (n in BUILTIN) {
      if ("extends" in v && v.extends !== BUILTIN[n]!.extends) throw new KumuError(`${at}.extends: built-in layout ${publicName(n)} already belongs to ${publicName(BUILTIN[n]!.extends)}. Omit extends.`, sourceAt(source, "extends"));
    } else if (!("extends" in v)) throw new KumuError(`${at}: missing extends. Choose a base layout from ${FAMILIES.map(publicName).join(", ")}.`, source);
    else if (!(FAMILIES as readonly unknown[]).includes(v.extends)) throw new KumuError(`${at}.extends: invalid base ${JSON.stringify(v.extends)}. Choose one of ${FAMILIES.map(publicName).join(", ")}.`, sourceAt(source, "extends"));
  }
  // 組み込みの名前の上書きを先に（extends の元は、テーマで上書きした page・cover・section）
  for (const [n, v] of entries) if (n in BUILTIN) ls[n] = overlay(BUILTIN[n]!, v, `${where}.pageLayouts.${publicName(n)}`, sourceAt(origin, "pageLayouts", publicName(n)));
  for (const [n, v] of entries) if (!(n in BUILTIN)) ls[n] = overlay(ls[v.extends]!, v, `${where}.pageLayouts.${publicName(n)}`, sourceAt(origin, "pageLayouts", publicName(n)));
  const f = t.footer ?? {};
  if (!f || typeof f !== "object" || Array.isArray(f)) throw new KumuError(`${where}.footer: expected {"copyright": {x, y, w}, "pageNumber": {x, y, w}}`, sourceAt(origin, "footer"));
  const bad = Object.keys(f).filter((k) => k !== "copyright" && k !== "pageNumber");
  if (bad.length) throw new KumuError(`${where}.footer: unknown key ${bad.join(", ")}. Allowed keys: copyright, pageNumber`, sourceAt(origin, "footer", bad[0]!));
  const fo = f as Record<string, unknown>;
  const footer: Footer = {
    copyright: { ...FOOTER.copyright, ...(fo.copyright !== undefined ? rect(fo.copyright, `${where}.footer.copyright`, ["x", "y", "w", "h"], [], sourceAt(origin, "footer", "copyright")) : {}) },
    pageNumber: { ...FOOTER.pageNumber, ...(fo.pageNumber !== undefined ? rect(fo.pageNumber, `${where}.footer.pageNumber`, ["x", "y", "w", "h"], [], sourceAt(origin, "footer", "pageNumber"), -INSET) : {}) },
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
  if (!l) throw new KumuError(`${where}.pageLayout: unknown layout "${publicName(name)}". Available ${publicName(kind)} layouts: ${names(defs, kind).map(publicName).join(", ")}`, origin);
  if (l.extends !== kind) throw new KumuError(`${where}.pageLayout: layout "${publicName(name)}" belongs to ${publicName(l.extends)}. Choose a ${publicName(kind)} layout (${names(defs, kind).map(publicName).join(", ")}).`, origin);
}

export const names = (defs: LayoutDefs, fam: Family): string[] => Object.keys(defs.pageLayouts).filter((n) => defs.pageLayouts[n]!.extends === fam);
