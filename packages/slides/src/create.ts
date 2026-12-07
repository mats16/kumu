import type { Loaded } from "./engine.ts";
// Google のデッキを白紙から作る（kumu new）。白紙の pptx を変換して上げ、マスター・Blank・ページ番号の枠をテーマ（テーマのファイル、kind theme）の値にする。
// テーマの色の組のコントラストの点検（check）と、テーマの見本のデッキ（specimen。テストが組み込みのテーマで組む）もここに置く。
// 設定のファイルは読まない: 作る先のフォルダ・テーマのファイルは呼ぶ側が渡す。
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { RULE, TEXT, themeFont, WHITE } from "@kumu/core/brand";
import { contrast, lum } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven, strip as pyStrip } from "@kumu/core/py";
import type { Part } from "@kumu/core/text";
import {
  BACKGROUND, BLANK, CARD, CARD_DOWN, DECORATION, FIXED as FIXED_DEFAULT, STAGE_GA, HEADING, HEAD_PT, INSET, NAMED, INVERSE, INVERSE_BLOCK, ON_ACCENT, STAGE_OSS, PAD, PANEL, STAGE_PREVIEW, ACCENT,
  INVERSE_ACCENT, ACCENT_SOFT, ACCENT_TEXT, ROLE, SLOTS, ON_STAGE, MUTED, ON_INVERSE_MUTED, TONES, W, X,
} from "./consts.ts";
import { LEAD_GAP, layoutDefs, snap } from "./layouts.ts";
import { Deck, makeDeck } from "./google/deck.ts";
import { build, type BuildResult } from "./google/build.ts";
import { defaultGoogleClient, folderId, GSLIDES, PPTX, SLIDES, trash, upload, type GoogleClient } from "@kumu/google";
import { deckThemeTools } from "./google/tools.ts";
import { nodeFs } from "./read-node.ts";
import { cols } from "./measure.ts";
import {
  createThemeContext, isBlank, loadTheme, numberStyle, numberTransform, placeholders, themeFixed, themeFrom, themeNames, themePages, themeReqs, themeSlots, type Dict, type Theme,
} from "./theme.ts";

/** kumu new が上げる白紙の pptx（13.333 × 7.5 in）。 */
export { BLANK_PPTX } from "./assets.ts";
import { BLANK_PPTX } from "./assets.ts";
export type Pair = [string, string, number, string];
export const ROLES: [string, string, string][] = [[INVERSE, "INVERSE", "表紙・扉の地・結論バンド・表の見出しの行"], [BACKGROUND, "BACKGROUND", "本文スライドの地"], [INVERSE_ACCENT, "INVERSE_ACCENT", "濃紺の上の赤（扉の小見出し）"],
  [PANEL, "PANEL", "パネル・表の 1 行おきの地"], [INVERSE_BLOCK, "INVERSE_BLOCK", "扉の中のブロック"], [STAGE_GA, "STAGE_GA", "GA の札の塗り"],
  [ACCENT_TEXT, "ACCENT_TEXT", "18pt 未満の赤の文字"], [STAGE_PREVIEW, "STAGE_PREVIEW", "Beta・Preview の札の塗り"], [MUTED, "MUTED", "補助の文字・フッター"],
  [STAGE_OSS, "STAGE_OSS", "OSS の札の塗り"], [ACCENT, "ACCENT", "赤のアクセント（塗り、18pt 以上）"]];
/** テーマに入れない色（既定の値か NAMED の名前, 名前, 用途, 載せる文字, 枠線）。 */
export const FIXED: [string, string, string, string, string | null][] = [[TEXT, "TEXT", "本文の文字", WHITE, null], [HEADING, "HEADING", "本文のページの見出し", WHITE, null],
  [CARD, "CARD", "カードと表のセルの地", TEXT, RULE], [WHITE, "ON_INVERSE", "濃紺の上の文字", TEXT, RULE], [RULE, "RULE", "罫線・カードの枠線", TEXT, null],
  [ON_INVERSE_MUTED, "ON_INVERSE_MUTED", "濃紺の上の補足・フッター", TEXT, null], [ON_ACCENT, "ON_ACCENT", "ACCENT の塗りの上の文字", TEXT, RULE], [ACCENT_SOFT, "ACCENT_SOFT", "小さな赤の札の地", ACCENT_TEXT, null],
  [ON_STAGE, "ON_STAGE", "札の文字", WHITE, null], [DECORATION, "DECORATION", "章番号。部品が使う", WHITE, null]];
/** 枠に載せる文字の色（届かなければ、札の文字か白の届くほう）。ほかは札の文字の色。 */
export const ON: Record<string, string> = { [INVERSE]: WHITE, [INVERSE_BLOCK]: WHITE, [ACCENT_TEXT]: WHITE, [MUTED]: WHITE, [STAGE_OSS]: WHITE, [BACKGROUND]: TEXT, [PANEL]: TEXT };
// 役割の組（文字, 地, 基準, どこで使うか）。18pt 未満の細字と 11pt 未満の太字は 4.5:1、18pt 以上と 11pt 以上の太字は 3:1（slides-visual-039）。
// NAMED の役割は、テーマが書いていなければ既定の色で測る（alias）
export const PAIRS: Pair[] = [[WHITE, INVERSE, 4.5, "結論バンドの白"], [ON_INVERSE_MUTED, INVERSE, 4.5, "濃紺の上の補足・フッター"], [INVERSE_ACCENT, INVERSE, 4.5, "表紙の小見出し"],
  [HEADING, BACKGROUND, 4.5, "見出し"], [HEADING, PANEL, 4.5, "パネルの見出し"], [HEADING, CARD, 4.5, "カードの見出し・表の 1 列目"],
  [TEXT, BACKGROUND, 4.5, "本文"], [TEXT, PANEL, 4.5, "パネルの本文"], [TEXT, CARD, 4.5, "カードの本文"], [MUTED, BACKGROUND, 4.5, "出典・フッター"], [MUTED, PANEL, 4.5, "パネルの補足"],
  [MUTED, CARD, 4.5, "カードの補足"], [ACCENT_TEXT, BACKGROUND, 4.5, "キッカー"], [ACCENT_TEXT, PANEL, 4.5, "パネルの赤の文字"], [ACCENT_TEXT, CARD, 4.5, "カードの赤の文字"],
  [ACCENT_TEXT, ACCENT_SOFT, 4.5, "淡い赤の札"], [ACCENT, BACKGROUND, 3.0, "18pt 以上の赤の文字"], [ON_ACCENT, ACCENT, 3.0, "赤の塗りの太字（番号の丸）"],
  [WHITE, INVERSE_BLOCK, 4.5, "扉の中のブロックの白"], [ON_INVERSE_MUTED, INVERSE_BLOCK, 4.5, "扉の中のブロックの補足"], [ON_STAGE, STAGE_GA, 4.5, "GA の札"],
  [ON_STAGE, STAGE_PREVIEW, 4.5, "Beta・Preview の札"], [WHITE, STAGE_OSS, 4.5, "OSS の札"]];
/** 扉の章番号（88pt 太字）と扉の地の組（slides-visual-038）。地の明るさ（TONES）ごとに、テーマの扉が使うものだけを測る。 */
export const DIVIDER: Record<string, Pair> = { dark: [TONES.dark![2], INVERSE, 3.0, "濃紺の地の扉の章番号"], accent: [TONES.accent![2], ACCENT, 3.0, "赤の地の扉の章番号"],
  light: [TONES.light![2], BACKGROUND, 3.0, "白の地の扉の章番号"] };

/** テーマの表 t で測る組: PAIRS と、扉のパターン（section）の地の明るさごとの章番号の組。 */
export function themePairs(t: Theme): Pair[] {
  const tones = new Set(["dark", ...(t.section ?? []).filter((s: unknown) => !!s && typeof s === "object" && !Array.isArray(s)).map((s: Dict) => s.tone ?? "dark")]);
  return [...PAIRS, ...Object.keys(DIVIDER).filter((k) => tones.has(k)).map((k) => DIVIDER[k]!)];
}
/** テーマ name の表。ファイルがなければ止める。themeFiles はワークスペースのテーマのファイル。 */
export function theme(name: string, themeFiles: string[] = []): Theme {
  const t = loadTheme(name, themeFiles, nodeFs());
  if (t === null) throw new KumuError(`テーマ ${name} のファイルがない（ある: ${themeNames(themeFiles).join(", ")}）。テーマのファイル ${name}.json を書いて themeFiles で渡す`);
  return t;
}

const has = (o: object, k: string) => Object.hasOwn(o, k);
type Palette = Record<string, string>;

/** テーマの 12 の枠の色に、固定の色（既定の値 → テーマの値）と、テーマが書いた NAMED の色（名前 → 値）を足したもの。 */
export function palette(t: Theme): Palette {
  const fx = themeFixed(t), out: Palette = { ...themeSlots(t) };
  for (const [k, v] of Object.entries(fx)) if (has(FIXED_DEFAULT, k)) out[FIXED_DEFAULT[k]!] = v;
  for (const [k, v] of Object.entries(fx)) if (has(NAMED, k)) out[k] = v;
  return out;
}

/** T が書いていない NAMED の役割は、その既定の色。ほかはそのまま。 */
export const alias = (T: Palette, c: string): string => (has(T, c) ? c : NAMED[c] ?? c);
const get = (T: Palette, c: string): string => (has(T, c) ? T[c]! : c);
/** 役割・固定の色 c の 6 桁。 */
export const tone = (T: Palette, c: string): string => get(T, alias(T, c));

// ---- colorsys（HLS と RGB の変換） ----
const pyMod = (a: number, b: number): number => {
  let m = a % b;
  if (m !== 0 && (b < 0) !== (m < 0)) m += b;
  return m === 0 ? 0 : m;
};
export function rgbToHls(r: number, g: number, b: number): [number, number, number] {
  const maxc = Math.max(r, g, b), minc = Math.min(r, g, b);
  const sumc = maxc + minc, rangec = maxc - minc, l = sumc / 2.0;
  if (minc === maxc) return [0.0, l, 0.0];
  const s = l <= 0.5 ? rangec / sumc : rangec / (2.0 - maxc - minc);
  const rc = (maxc - r) / rangec, gc = (maxc - g) / rangec, bc = (maxc - b) / rangec;
  const h = r === maxc ? bc - gc : g === maxc ? 2.0 + rc - bc : 4.0 + gc - rc;
  return [pyMod(h / 6.0, 1.0), l, s];
}
const ONE_THIRD = 1.0 / 3.0, ONE_SIXTH = 1.0 / 6.0, TWO_THIRD = 2.0 / 3.0;
const v_ = (m1: number, m2: number, hue: number): number => {
  hue = pyMod(hue, 1.0);
  if (hue < ONE_SIXTH) return m1 + (m2 - m1) * hue * 6.0;
  if (hue < 0.5) return m2;
  if (hue < TWO_THIRD) return m1 + (m2 - m1) * (TWO_THIRD - hue) * 6.0;
  return m1;
};
export function hlsToRgb(h: number, l: number, s: number): [number, number, number] {
  if (s === 0.0) return [l, l, l];
  const m2 = l <= 0.5 ? l * (1.0 + s) : l + s - l * s;
  const m1 = 2.0 * l - m2;
  return [v_(m1, m2, h + ONE_THIRD), v_(m1, m2, h), v_(m1, m2, h - ONE_THIRD)];
}
const hex2 = (v: number) => roundHalfEven(v).toString(16).toUpperCase().padStart(2, "0");

/** c の色相と彩度を保ち、明るさだけを変えて、other とのコントラストを need に届かせた色（6 桁）。暗くする・明るくするの両方を試し、
 * 届くほうのうち明るさの変化の小さいものを返す。どちらも届かなければ、比の高いほう。 */
export function shift(c: string, other: string, need: number): string {
  const [h, l0, s] = rgbToHls(...([0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number]));
  const walk = (step: number): [string, number] => {
    let l = l0, x = c;
    while (contrast(x, other) < need && (step < 0 ? l > 0 : l < 1)) {
      l = Math.min(1.0, Math.max(0.0, l + step));
      x = hlsToRgb(h, l, s).map((v) => hex2(v * 255)).join("");
    }
    return [x, Math.abs(l - l0)];
  };
  const rank = ([x, moved]: [string, number]): [number, number] => (contrast(x, other) >= need ? [0, moved] : [1, -contrast(x, other)]);
  const a = walk(-0.005), b = walk(0.005), ra = rank(a), rb = rank(b);
  return (rb[0] < ra[0] || (rb[0] === ra[0] && rb[1] < ra[1]) ? b : a)[0]; // min は先のものを取る
}

export type Fixed = [string, string, string, string, number, number]; // (どこ, 枠, 前, 後, 前の比, 後の比)

/** T（palette）を pairs で測り、届かない組の色を shift で直す。直すのは、文字がテーマの枠かテーマが書いた NAMED ならその文字の色、文字が固定の色なら地の色。 */
export function fix(T0: Palette, pairs: Pair[] = [...PAIRS, DIVIDER.dark!]): [Palette, Fixed[]] {
  const T = { ...T0 }, out: Fixed[] = [];
  for (let i = 0; i < 3; i++) { // 1 つの枠を直すと、ほかの組の比が変わることがある
    for (const [fg0, gr0, need, use] of pairs) {
      const fg = alias(T, fg0), gr = alias(T, gr0);
      const r = contrast(get(T, fg), get(T, gr));
      if (r >= need) continue;
      const [slot, other] = (SLOTS as readonly string[]).includes(fg) || has(NAMED, fg) || fg === DECORATION ? [fg, get(T, gr)] : [gr, get(T, fg)]; // 章番号は、地の主色を動かさずに自分が動く
      if (fg === DIVIDER.accent![0] && gr === DIVIDER.accent![1]) continue; // 赤の地の章番号（濃紺）は、主色も強調の色も動かさない
      if (!has(T, slot)) continue; // 文字も地も固定の色は動かさない。check が「届かない」に出す
      const old = T[slot]!;
      T[slot] = shift(old, other, need);
      if (T[slot] !== old) out.push([use, slot, old, T[slot]!, r, contrast(get(T, fg), get(T, gr))]);
    }
  }
  return [T, out];
}

const f2 = (x: number) => roundHalfEven(x, 2).toFixed(2); // 2 進の値を偶数へ丸める（toFixed だけだと 5.625 が 5.63 になる）
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** テーマ theme（表 t）の役割の組のコントラストと、届かない色の直す案。ok はすべて届くか、out は人に見せる文。 */
export function check(theme: string, t: Theme): { ok: boolean; out: string } {
  const T = palette(t), ps = themePairs(t);
  const [F, out] = fix(T, ps);
  const name: Record<string, string> = {};
  for (const [c, n] of FIXED) name[c] = n;
  for (const [n, slot] of Object.entries(ROLE)) name[slot] = n;
  const nm = (c: string) => name[c] ?? c;
  const lines = [`テーマ ${theme} の役割の組（文字 / 地、比 / 基準）`];
  for (const [fg, gr, need, use] of ps) {
    const r = contrast(tone(T, fg), tone(T, gr));
    lines.push(`  ${r >= need ? "OK" : "NG"}  ${use}: ${nm(fg)} ${tone(T, fg)} / ${nm(gr)} ${tone(T, gr)}  ${f2(r)}:1 / ${need}:1`);
  }
  if (out.length) {
    lines.push(`\n直す案（色相と彩度を保ち、明るさだけを変えた。ユーザーに見せてから themes/slides/${theme}.json の colors に写す）:`);
    for (const slot of uniq(out.map((o) => o[1]))) {
      const old = out.find((o) => o[1] === slot)![2], nw = F[slot]!;
      lines.push(`  "${name[slot]}": "${nw}"  # ${old} から${lum(nw) < lum(old) ? "暗く" : "明るく"}した（${uniq(out.filter((o) => o[1] === slot).map((o) => o[0])).join("、")}）`);
    }
  }
  for (const [fg, gr, need, use] of ps) { // 明るさだけでは届かない組。当てる色を替える
    const r = contrast(tone(F, fg), tone(F, gr));
    if (r < need) lines.push(`  直す案でも届かない: ${use}（${f2(r)}:1 / ${need}:1）。役割に当てる色を替える`);
  }
  return { ok: ps.every(([fg, gr, need]) => contrast(tone(T, fg), tone(T, gr)) >= need), out: lines.join("\n") + "\n" };
}

// ---- presentations.get の JSON を読む ----
const truthy = (o: unknown) => !!o && (typeof o !== "object" || Object.keys(o).length > 0); // 空の dict は偽

/** OpaqueColor（テーマの色か RGB）を 6 桁にする。テーマの色はマスターの配色で引く。 */
export function hexof(c: Dict | null | undefined, scheme: Record<string, string>): string | null {
  if (!truthy(c)) return null;
  c = c!.opaqueColor ?? c;
  if (has(c!, "themeColor")) return scheme[c!.themeColor] ?? null;
  if (!has(c!, "rgbColor")) return null;
  return ["red", "green", "blue"].map((k) => hex2((c!.rgbColor[k] ?? 0) * 255)).join("");
}

/** 塗り（shapeBackgroundFill・pageBackgroundFill・tableCellBackgroundFill）。透明と継承は null。 */
export function solid(fill: Dict | null | undefined, scheme: Record<string, string>): string | null {
  if (["NOT_RENDERED", "INHERIT"].includes((fill ?? {}).propertyState)) return null; // 塗らない枠にも、API は既定の色を返す
  const sf = (fill ?? {}).solidFill;
  return truthy(sf) && (sf.alpha ?? 1) > 0 ? hexof(sf.color, scheme) : null;
}

/** 要素の [文字, 地の色] の並び。図形は 1 つ、表はセルごと（行の順）。地の色は塗りがなければ null。 */
export function cells(e: Dict, scheme: Record<string, string> = {}): [Dict | undefined, string | null][] {
  if (has(e, "shape")) return [[e.shape.text, solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme)]];
  return (e.table?.tableRows ?? []).flatMap((row: Dict) => (row.tableCells ?? []).map((c: Dict) => [c.text, solid(c.tableCellProperties?.tableCellBackgroundFill, scheme)]));
}

export type SpecimenOptions = {
  /** 表紙の日付（YYYY-MM-DD）。既定は今日 */
  today?: string;
  /** Deck の ID の先頭（テストが r0 に固める） */
  run?: string;
  /** フッターの著作権表示（テーマの copyright があればそちらが勝つ） */
  copyright?: string;
  /** 表紙の社名（テーマの company があればそちらが勝つ） */
  company?: string;
};

const localDate = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** テーマの見本のページ。テーマの色と部品を一通り、決まりどおりの使い方で置く。表紙・扉のパターン（テーマの cover・divider）も 1 枚ずつ。
 * origin は、色の早見表の出典の行に足す部品。 */
export async function specimen(name: string, t: Theme, origin: Part[] = [], o: SpecimenOptions = {}): Promise<Deck> {
  const T = palette(t);
  const ctx = createThemeContext(t, { copyright: o.copyright ?? "", company: o.company ?? "", font: themeFont(t), pages: themePages(name, t) });
  const Y_BODY = snap(ctx.layouts.pageLayouts.page!.body!.y + LEAD_GAP); // 見本の本文のページはリードがある
  const today = o.today ?? localDate();
  const docs = "https://developers.google.com/workspace/slides"; // 出典の行の見本のリンク。会社に結びつかない公開のページ
  const on = (fill: string, want?: string | null): string => { // 色の箱に載せる文字の色。want が届かなければ、札の文字か白の届くほう
    const ratio = (c: string) => contrast(tone(T, c), tone(T, fill));
    return want && ratio(want) >= 4.5 ? want : ratio(WHITE) > ratio(ON_STAGE) ? WHITE : ON_STAGE;
  };
  const B = { bold: true };

  const make = (d: Deck) => {
    let s = d.cover({ title: `テーマ「${name}」の見本`, kicker: `社内｜${today}`, sub: "kumu のテーマ" });
    d.note(s, "表紙です。小見出しは相手と日付、タイトルは白、副題と小見出しは濃紺の上の赤、社名は濃紺の上の補足の色（ON_INVERSE_MUTED）です。表紙にはページ番号を置きません。");

    s = d.divider({ num: "01", title: "色と部品", sub: "テーマの色の役割と、本文ページの部品" });
    d.card(s, { x: X, y: 5.0, w: 2.4, h: 0.85 + CARD_DOWN, head: null, body: [["扉の中のブロック\n", { bold: true, color: WHITE }], ["白と ON_INVERSE_MUTED だけを載せる", { color: ON_INVERSE_MUTED }]], fill: INVERSE_BLOCK, line: null });
    d.note(s, "章の扉です。章番号は飾りの色ですが、濃紺の上で大きな文字の基準（3:1）に届く色にします。扉の中のブロックには、白と濃紺の上の補足の色（ON_INVERSE_MUTED）だけを載せます。濃紺の上の赤は、ブロックの上ではコントラストが届きません。");

    s = d.page({ title: "色は役割の名前で選び、値はテーマが決める", lead: "濃い色の枠には白か札の文字、淡い色の枠には本文の色を載せる。", kicker: "早見表" });
    let cw = (W - 3 * 0.2) / 4, ch = 1.0;
    const gap = 0.2;
    ROLES.forEach(([slot, nm, use], i) => {
      const x = X + (i % 4) * (cw + gap), y = Y_BODY + Math.floor(i / 4) * (ch + 0.15);
      d.box(s, { x, y, w: cw, h: ch, fill: slot, line: slot === BACKGROUND ? RULE : null }); // BACKGROUND は地と同じ色なので、見本だけ罫線を付ける
      d.text(s, { x: x + PAD, y: y + PAD, w: cw - 2 * PAD, h: ch - 2 * PAD, parts: [[`${nm}（${slot}）\n`, B], `${T[slot]}\n`, use], color: on(slot, ON[slot]), spacing: 115 });
    });
    d.text(s, { x: X + 3 * (cw + gap) + PAD, y: Y_BODY + 2 * (ch + 0.15) + PAD, w: cw - 2 * PAD, h: ch - 2 * PAD,
      parts: [["テーマに入れない色（次のページ）\n", B], "ページに名前で書く\n値はテーマのファイルで変えられる"], spacing: 115 });
    d.source(s, [`出典: テーマ「${name}」のファイル。`, ...origin]);
    d.note(s, `テーマ「${name}」の 11 の枠です。キッカーは、このページのように役割を示すときだけ置きます。`
      + "BACKGROUND は地と同じ色なので、見本だけ罫線を付けています。値はテーマのファイルの colors に書く形（# を付けない 6 桁）です。");

    s = d.page({ title: "テーマに入れない色は名前で書き、値はテーマのファイルで替える", lead: "書かなければ既定の値。本文の地が暗いテーマは、HEADING・CARD・ON_INVERSE_MUTED・ON_ACCENT も書く。", kicker: "早見表" });
    cw = (W - 4 * 0.2) / 5, ch = 1.1; // 3 行の下を、カードの決まり（box_pad の 0.28 in）より空ける
    FIXED.forEach(([c, nm, use, fg, line], i) => {
      const x = X + (i % 5) * (cw + 0.2), y = Y_BODY + Math.floor(i / 5) * (ch + 0.15);
      d.box(s, { x, y, w: cw, h: ch, fill: c, line });
      d.text(s, { x: x + PAD, y: y + PAD, w: cw - 2 * PAD, h: ch - 2 * PAD, parts: [[`${nm}\n`, B], `${tone(T, c)}\n`, use], color: on(c, fg), spacing: 115 });
    });
    d.source(s, [`出典: テーマ「${name}」のファイル。`, ...origin]);
    d.note(s, `テーマ「${name}」の、テーマに入れない ${FIXED.length} の色です。HEADING・CARD・ON_INVERSE_MUTED・ON_ACCENT は、書かなければ INVERSE・白・RULE・白と同じ色です。`
      + "DECORATION は章の扉が使い、ページには書きません。");

    s = d.page({ title: "部品は役割の色で塗り、大きさと間隔は既定に従う", lead: "カード、パネル、数字、札、正円の番号、表、矢印、結論バンド、出典の行の見本。" });
    const hw = (W - 0.3) / 2; // d.card の h は、中身を下げる CARD_DOWN の分を足す
    d.card(s, { x: X, y: Y_BODY, w: hw, h: 1.5 + CARD_DOWN, head: "カードの見出し（本文と同じ大きさの太字）", body: ["本文は 11pt。", ["強調は太字", B], "。\n",
      ["赤の文字", { color: ACCENT_TEXT, bold: true }], "は 18pt 未満でも読める色。\n", ["リンク", { link: docs }], "は周りの色のまま下線を付ける。"] });
    d.text(s, { x: X - INSET, y: 3.4, w: hw + 2 * INSET, h: 0.65, parts: [["32", { size: 32, bold: true, color: HEADING }], ["%", { size: 16, bold: true, color: HEADING }],
      ["  数字 32pt・単位 16pt。赤にするなら ACCENT", { color: MUTED }]] });
    d.card(s, { x: X, y: 4.18, w: hw, h: 0.8 + CARD_DOWN, head: null, body: [["パネル\n", B], "塗りだけで囲み、枠線は付けない。"], fill: PANEL, line: null });
    ([["GA", STAGE_GA, ON_STAGE], ["Beta", STAGE_PREVIEW, ON_STAGE], ["OSS", STAGE_OSS, WHITE]] as const).forEach(([label, fill, fg], i) =>
      d.text(s, { x: X + i * 0.95, y: 5.13, w: 0.8, h: 0.4, parts: label, color: fg, bold: true, align: "CENTER", valign: "MIDDLE", fill }));
    d.text(s, { x: X + 3.2, y: 5.13, w: 0.8, h: 0.4, parts: "推奨", color: ACCENT_TEXT, bold: true, align: "CENTER", valign: "MIDDLE", fill: ACCENT_SOFT }); // 提供ステージの札と離す
    ([["small", 4.35], ["medium", 4.85], ["large", 5.45]] as const).forEach(([size, cx], i) => d.num(s, { n: i + 1, cx: X + cx, cy: 5.33, size })); // 正円の番号の 3 つの大きさ
    const rx = X + hw + 0.3;
    const tb = d.table(s, { x: rx, y: Y_BODY, widths: [1.6, hw - 1.6], rows: [["役割", "使うところ"], ["INVERSE", "扉、結論バンド、表の見出しの行"], ["HEADING", "見出し、表の 1 列目"], ["MUTED", "出典、フッター、補足"],
      ["ACCENT_TEXT", "キッカー、18pt 未満の強調"], ["ACCENT", "番号の丸、図形の塗り、太い線"]], row_h: 0.36 }); // 6 行で、下の箱（4.18 in）の上に収める
    d.box(s, { x: rx, y: Y_BODY, w: 1.6, h: tb - Y_BODY, line: ACCENT, kind: "ROUND_RECTANGLE" }); // 表の 1 列の強調。赤の線は既定で 2pt
    for (const [bx, label] of [[rx, "箱 A"], [rx + hw - 2.4, "箱 B"]] as const)
      d.text(s, { x: bx, y: 4.18, w: 2.4, h: 0.8, parts: label, align: "CENTER", valign: "MIDDLE", fill: CARD, line: RULE });
    d.arrow(s, { x1: rx + 2.48, y1: 4.58, x2: rx + hw - 2.48, y2: 4.58 });
    d.band(s, "結論バンド: 言いたいことを 1 文（13pt 太字）", "補足は 11pt の ON_INVERSE_MUTED。下端は 6.60 in に固定。");
    d.source(s, ["出典: ", ["Google Slides API のドキュメント", { link: docs }], "（URL へのリンクの例）、", ["p.3 の早見表", { link: 3 }], "（ページへのリンクの例）"]);
    d.note(s, "部品の見本です。カード、パネル、大きな数字、札、正円の番号（小・中・大の 3 つ）、表と 1 列の強調の囲み（赤の 2pt）、矢印、結論バンド、出典の行を置いています。"
      + "結論バンドは、だから何をするかを言うページにだけ置きます。");

    s = d.page({ title: "並べ方は中身で選び、まとまりは塗りのない囲みで示す", lead: "見出しと説明の組は items、短い並びは bullets にし、白いカードだけ薄い罫線を付ける。" });
    d.card(s, { x: X, y: Y_BODY, w: hw, h: 4.2, head: "項目のカード（items）", items: [
      ["items", "見出しと説明の組を、step の間隔で並べる"], ["step", "既定は 0.95 in。説明が 2 行になるなら広げる"],
      ["縦の並び", "見出しと説明は 1 つの枠に入れ、改行で分ける"], ["横の並び", "横に並ぶカードは y・h・valign をそろえる"]] });
    d.card(s, { x: rx, y: Y_BODY, w: hw, h: 1.5 + CARD_DOWN, head: "箇条書き（bullets）", body: "短い項目を並べるときに使う\n1 つの枠の本文は 8 行まで\n字下げは文字の大きさの 1.3 倍", bullets: true });
    const y0 = 3.48;
    d.box(s, { x: rx, y: y0, w: hw, h: 1.55, line: MUTED, kind: "ROUND_RECTANGLE" }); // 塗りのない角丸は辺と弧を線でつなぐ。継ぎ目の段をここで見る
    d.text(s, { x: rx + PAD, y: y0 + 0.1, w: hw - 2 * PAD, h: 0.34, parts: "塗りのない角丸の囲み（まとまりを示す）", size: HEAD_PT, color: HEADING, bold: true });
    cols(2, 0.24, rx + 0.2, hw - 0.4).forEach(([x, w], i) =>
      d.text(s, { x, y: y0 + 0.55, w, h: 0.8, parts: ["部品 A", "部品 B"][i]!, align: "CENTER", valign: "MIDDLE", fill: PANEL }));
    const y1 = 5.2; // 強調の赤い点線の囲み。中のカードと同じ半径で、線は赤の既定の 2pt
    d.box(s, { x: rx, y: y1, w: hw, h: 1.3 + CARD_DOWN, line: ACCENT, kind: "ROUND_RECTANGLE", dash: true });
    d.card(s, { x: rx + 0.12, y: y1 + 0.12, w: hw - 0.24, h: 1.06 + CARD_DOWN, head: "強調の点線の囲み（dash=True。赤の線は 2pt）", body: "重なる範囲や、見てほしいところを囲む。角は中のカードと同じ丸み" });
    d.note(s, "項目のカード、箇条書き、塗りのない角丸の囲み、強調の点線の囲みの見本です。塗りのない角丸の囲みは辺と弧を線でつないで描くので、"
      + "部品を直したら、継ぎ目に段が出ていないかと、点線の囲みの角が中のカードと同じ丸みになっているかを、ここで見ます。");

    s = d.page({ title: "本文と等幅の書体は、テーマの font と mono で選ぶ", lead: `本文は ${themeFont(t)}、コードは ${ctx.mono}。和文と英文、太字の幅と改行をここで見る。` });
    const cb = d.card(s, { x: X, y: Y_BODY, w: hw, head: "本文の書体（font）", body: [
      "宣言的に書いたページを、手元と Google で同じ改行で組む。\n", "Same positions and line breaks in SVG and Google Slides.\n",
      ["Pack my box with five dozen liquor jugs. 0123456789", B]] });
    d.code(s, { x: rx, y: Y_BODY, w: hw, h: cb - Y_BODY, title: "等幅の書体（mono）", lines: [
      "$ kumu html deck.json --out site", "const ok = (x) => x !== null && x >= 0;", "total = sum(rows[i].price * qty for i in ids)"] });
    d.text(s, { x: X - INSET, y: cb + 0.4, w: W + 2 * INSET, h: 0.65, parts: "Declarative slides, rendered twice", size: 32, bold: true, color: HEADING });
    d.text(s, { x: X - INSET, y: cb + 1.15, w: W + 2 * INSET, h: 0.45, parts: "Body text at 18pt: the theme font sets every letter width and line break.", size: 18, color: MUTED });
    d.note(s, "書体の見本です。左は本文の書体で、和文、英文、太字の英文を並べています。右は等幅の書体で、=>・!==・>= が矢印や記号 1 字にならず、"
      + "2・3 字のまま並ぶ（リガチャが出ない）かを見ます。下の大きな英文で、本文の書体の欧文の字形と幅を見ます。");
  };

  const makeAll = (d: Deck) => {
    make(d);
    for (const [kind, vs] of Object.entries(ctx.variants)) { // 表紙・扉のパターンを 1 枚ずつ。1 は make の表紙・扉
      for (const [i, { tone: tn }] of vs.map((v, k) => [k + 1, v] as const).slice(1)) {
        const s = kind === "cover" ? d.cover({ title: `表紙のパターン ${i}`, kicker: `d.cover(…, variant=${i})`, sub: `地: ${tn}`, variant: i })
          : d.divider({ num: String(i).padStart(2, "0"), title: `扉のパターン ${i}`, sub: `d.divider(…, variant=${i})。地: ${tn}`, variant: i });
        d.note(s, `${kind === "cover" ? "表紙" : "章の扉"}のパターン ${i} です（地の明るさ ${tn}）。置き物は版面の領域の中身で、文字の色は地に合わせます。`);
      }
    }
  };

  const title = `kumu｜テーマ「${name}」の見本`;
  return makeDeck(makeAll, title, { run: o.run, radius: ctx.radius, theme: ctx });
}

const counter = () => {
  const m = new Map<unknown, number>();
  return { add: (k: unknown) => m.set(k, (m.get(k) ?? 0) + 1), get: (k: unknown) => m.get(k) ?? 0 };
};

/** 残すマスター（いちばん多くのページが使うもの。同じなら先のもの）と、build が使うレイアウト（そのマスターの、プレースホルダーがページ番号の枠だけのもの。
 * 名前が BLANK のもの、型が BLANK のものの順に先）。 */
export function pick(p: Dict): [Dict, Dict] {
  const used = counter();
  for (const s of p.slides ?? []) used.add(s.slideProperties?.masterObjectId);
  const master = p.masters.reduce((a: Dict, m: Dict) => (used.get(m.objectId) > used.get(a.objectId) ? m : a));
  const key = (l: Dict) => Number(l.layoutProperties.displayName !== BLANK) * 2 + Number(l.layoutProperties.name !== "BLANK");
  const cands = p.layouts.filter((l: Dict) => l.layoutProperties.masterObjectId === master.objectId && isBlank(l)).sort((a: Dict, b: Dict) => key(a) - key(b));
  if (!cands.length) throw new KumuError(`マスター「${master.masterProperties.displayName}」に、プレースホルダーがページ番号の枠だけのレイアウトがない（白紙の pptx が壊れている）`);
  return [master, cands[0]!];
}

/** 上げた白紙のデッキから、残すマスターとレイアウト（pick）のほかを消す。 */
export async function strip(pid: string, p: Dict, master: Dict, blank: Dict, client: GoogleClient = defaultGoogleClient): Promise<void> {
  // 見本のページを消す前に 1 枚作っておく（0 枚になると、使われていないマスターごと消える）。残すマスターのページの直後に足す（末尾が別のマスターだと 400）
  const i = (p.slides ?? []).findIndex((s: Dict) => s.slideProperties?.masterObjectId === master.objectId);
  await client.batch(pid, [{ createSlide: { objectId: "keep_slide", slideLayoutReference: { layoutId: blank.objectId }, ...(i >= 0 ? { insertionIndex: i + 1 } : {}) } },
    ...(p.slides ?? []).map((s: Dict) => ({ deleteObject: { objectId: s.objectId } }))]);
  // ページを消すと、そのページだけが使っていたマスターとレイアウトを Google が消すことがある。読み直して、残っているものだけを消す
  const now = await client.request("GET", `${SLIDES}/${pid}?fields=masters.objectId,layouts.objectId,slides(objectId,pageElements.shape.placeholder.type)`);
  const slide = now.slides.find((s: Dict) => s.objectId === "keep_slide");
  if (!(slide.pageElements ?? []).some((e: Dict) => e.shape?.placeholder?.type === "SLIDE_NUMBER"))
    // ファイルの「スライド番号」の設定がオフだと、API で足したページにページ番号の枠ができない。API では変えられない
    throw new KumuError("白紙のデッキに足したページにページ番号の枠ができない（白紙の pptx の「スライド番号」の設定がオフ）");
  const dels: string[] = [...now.layouts.filter((l: Dict) => l.objectId !== blank.objectId).map((l: Dict) => l.objectId),
    ...now.masters.filter((m: Dict) => m.objectId !== master.objectId).map((m: Dict) => m.objectId)];
  for (const pg of [master, blank]) for (const e of pg.pageElements ?? []) if (!has(e.shape ?? {}, "placeholder")) dels.push(e.objectId); // フッターは build が書く
  await client.batch(pid, dels.map((o) => ({ deleteObject: { objectId: o } })));
}

/** 配色・プレースホルダーの書体・目印（themeReqs）と、ページ番号の枠（文字は numberStyle。右端を本文の右端に、上端を著作権表示の文字にそろえる。この枠は内側の余白が 0）。 */
export function styles(name: string, t: Theme, master: Dict, blank: Dict): Dict[] {
  const reqs = themeReqs(name, t, master, blank);
  for (const pg of [master, blank])
    for (const e of pg?.pageElements ?? []) {
      if (!isDeepStrictEqual(placeholders({ pageElements: [e] }), ["SLIDE_NUMBER"])) continue;
      reqs.push(numberTransform(e, layoutDefs(t).footer),
      { updateShapeProperties: { objectId: e.objectId, shapeProperties: { contentAlignment: "TOP" }, fields: "contentAlignment" } },
      ...numberStyle(e.objectId));
    }
  return reqs;
}

/** 白紙の pptx（BLANK_PPTX）を、Drive のフォルダ parent に title で上げる。Google Slides に変換して上げる（変換しないと Office のファイルのままで、Slides API が使えない。
 * presentations.create はページの大きさを選べず、作ったあとにも変えられないので、13.333 × 7.5 in のページはこの変換でしか作れない）。戻りは ID。 */
async function uploadBlank(title: string, parent: string, client: GoogleClient): Promise<string> {
  return (await upload(new Uint8Array(readFileSync(BLANK_PPTX)), PPTX, { name: title, parent, convert: GSLIDES, client })).id;
}

/** Drive のフォルダ folder（URL か ID）に、title の Google のデッキを作って loaded を組む（kumu new）。loadDeck が確かめた同じテーマの配色・書体・目印にしてから組む。
 * 組めなければ、作ったデッキをゴミ箱に移す。loaded は loadDeck の戻りを fixLines で行の切れ目を入れたもの。checkedIcons は確かめ済みのアイコンの名前。 */
export async function createDeck(folder: string, title: string, loaded: Loaded, o: { checkedIcons?: ReadonlySet<string>; client?: GoogleClient } = {}): Promise<BuildResult> {
  const client = o.client ?? defaultGoogleClient;
  const { deck, theme: name, pages } = loaded;
  const t = themeFrom(pages), theme: [string, Theme] = [name, t];
  deckThemeTools.needBrand(deck.copyright); // 作る前に止める
  const pid = await uploadBlank(title, folderId(folder), client);
  try {
    const p = await client.request("GET", `${SLIDES}/${pid}`);
    const [master, blank] = pick(p);
    await strip(pid, p, master, blank, client);
    await client.batch(pid, styles(name, t, master, blank));
    return await build(pid, deck as never, deckThemeTools, { force: true, theme, checkedIcons: o.checkedIcons, client }); // 作ったばかりなので、画面での修正もコメントもない
  } catch (e) {
    try {
      await trash(pid, client);
      client.err(`組めなかったので、作ったデッキ ${pid} をゴミ箱に移した`);
    } catch (cleanup) {
      client.err(`組めなかったデッキ ${pid} をゴミ箱に移せなかった。Drive で確認して片付ける（${cleanup instanceof Error ? cleanup.message : String(cleanup)}）`);
    }
    throw e;
  }
}
