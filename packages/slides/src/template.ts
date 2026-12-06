import { compile } from "./compile.ts";
// kumu のテンプレートを作る・合わせ直す（kumu template）。テーマはテーマのファイル（kind theme）。色は役割の名前で書く。
// 作ったテンプレートのマスターには、テーマの値をすべて書く（THEME_MARK）。Drive の説明に description を、プロパティにテーマの名前を書く。
// 設定のファイルは読まない: テンプレートの ID・作る先のフォルダ・テーマのファイルは呼ぶ側が渡し、作ったテンプレートの URL を残すのも呼ぶ側（record）。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { FONT_EM, JA, JP_FONTS, RULE, TEXT, themeFont, WHITE } from "@od/core/brand";
import { segment as budoux } from "@od/core/budoux";
import { contrast, lum } from "@od/core/color";
import { OdError } from "@od/core/errors";
import { pyRound, strip as pyStrip } from "@od/core/py";
import { phrasePrefetch, useFont, type Part } from "@od/core/text";
import {
  BG, BLANK, CARD, CARD_DOWN, DECOR, EMU, FIXED as FIXED_DEFAULT, GA, HEAD, HEAD_PT, INSET, LAYOUT_MARK, NAMED, NAVY, NAVY_BLOCK, ON_RED, OSS, PAD, PANEL, PREVIEW, RED,
  RED_ON_NAVY, RED_SOFT, RED_TEXT, ROLE, SLOTS, STAGE_TEXT, SUB, SUB_ON_NAVY, THEME_PROP, THEMES_DIR, TONES, W, X,
} from "./consts.ts";
import { LEAD_GAP, layoutDefs, snap } from "./layouts.ts";
import { Deck, makeDeck } from "./deck.ts";
import { build, type BuildResult } from "./google/build.ts";
import { fileId, folderId, trash, upload } from "./google/drive.ts";
import { net } from "./google/net.ts";
import { flatten, paras, pyQuote } from "./google/notes.ts";
import { DRIVE, FOLDER, GSLIDES, PPTX, SLIDES, batch, request } from "./google/request.ts";
import { deckThemeTools } from "./google/tools.ts";
import { cols } from "./measure.ts";
import {
  isBlank, loadTheme, needBrand, numberStyle, numberTransform, placeholders, pyIn, state, themeFile, themeFixed, themeNames, themeReqs, themeSlots, useLayouts, useTheme, type Dict, type Theme,
} from "./theme.ts";

/** 元の URL を渡さないときの元（白紙の pptx）。 */
export { BLANK_PPTX } from "./assets.ts";
import { BLANK_PPTX } from "./assets.ts";
export type Pair = [string, string, number, string];
export const ROLES: [string, string, string][] = [[NAVY, "NAVY", "表紙・扉の地・結論バンド・表の見出しの行"], [BG, "BG", "本文スライドの地"], [RED_ON_NAVY, "RED_ON_NAVY", "濃紺の上の赤（扉の小見出し）"],
  [PANEL, "PANEL", "パネル・表の 1 行おきの地"], [NAVY_BLOCK, "NAVY_BLOCK", "扉の中のブロック"], [GA, "GA", "GA の札の塗り"],
  [RED_TEXT, "RED_TEXT", "18pt 未満の赤の文字"], [PREVIEW, "PREVIEW", "Beta・Preview の札の塗り"], [SUB, "SUB", "補助の文字・フッター"],
  [OSS, "OSS", "OSS の札の塗り"], [RED, "RED", "赤のアクセント（塗り、18pt 以上）"]];
/** テーマに入れない色（既定の値か NAMED の名前, 名前, 用途, 載せる文字, 枠線）。 */
export const FIXED: [string, string, string, string, string | null][] = [[TEXT, "TEXT", "本文の文字", WHITE, null], [HEAD, "HEAD", "本文のページの見出し", WHITE, null],
  [CARD, "CARD", "カードと表のセルの地", TEXT, RULE], [WHITE, "WHITE", "濃紺の上の文字", TEXT, RULE], [RULE, "RULE", "罫線・カードの枠線", TEXT, null],
  [SUB_ON_NAVY, "SUB_ON_NAVY", "濃紺の上の補足・フッター", TEXT, null], [ON_RED, "ON_RED", "RED の塗りの上の文字", TEXT, RULE], [RED_SOFT, "RED_SOFT", "小さな赤の札の地", RED_TEXT, null],
  [STAGE_TEXT, "STAGE_TEXT", "札の文字", WHITE, null], [DECOR, "DECOR", "章番号。部品が使う", WHITE, null]];
/** 枠に載せる文字の色（届かなければ、札の文字か白の届くほう）。ほかは札の文字の色。 */
export const ON: Record<string, string> = { [NAVY]: WHITE, [NAVY_BLOCK]: WHITE, [RED_TEXT]: WHITE, [SUB]: WHITE, [OSS]: WHITE, [BG]: TEXT, [PANEL]: TEXT };
// 役割の組（文字, 地, 基準, どこで使うか）。18pt 未満の細字と 11pt 未満の太字は 4.5:1、18pt 以上と 11pt 以上の太字は 3:1（slides-visual-039）。
// NAMED の役割は、テーマが書いていなければ既定の色で測る（alias）
export const PAIRS: Pair[] = [[WHITE, NAVY, 4.5, "結論バンドの白"], [SUB_ON_NAVY, NAVY, 4.5, "濃紺の上の補足・フッター"], [RED_ON_NAVY, NAVY, 4.5, "表紙の小見出し"],
  [HEAD, BG, 4.5, "見出し"], [HEAD, PANEL, 4.5, "パネルの見出し"], [HEAD, CARD, 4.5, "カードの見出し・表の 1 列目"],
  [TEXT, BG, 4.5, "本文"], [TEXT, PANEL, 4.5, "パネルの本文"], [TEXT, CARD, 4.5, "カードの本文"], [SUB, BG, 4.5, "出典・フッター"], [SUB, PANEL, 4.5, "パネルの補足"],
  [SUB, CARD, 4.5, "カードの補足"], [RED_TEXT, BG, 4.5, "キッカー"], [RED_TEXT, PANEL, 4.5, "パネルの赤の文字"], [RED_TEXT, CARD, 4.5, "カードの赤の文字"],
  [RED_TEXT, RED_SOFT, 4.5, "淡い赤の札"], [RED, BG, 3.0, "18pt 以上の赤の文字"], [ON_RED, RED, 3.0, "赤の塗りの太字（番号の丸）"],
  [WHITE, NAVY_BLOCK, 4.5, "扉の中のブロックの白"], [SUB_ON_NAVY, NAVY_BLOCK, 4.5, "扉の中のブロックの補足"], [STAGE_TEXT, GA, 4.5, "GA の札"],
  [STAGE_TEXT, PREVIEW, 4.5, "Beta・Preview の札"], [WHITE, OSS, 4.5, "OSS の札"]];
/** 扉の章番号（88pt 太字）と扉の地の組（slides-visual-038）。地の明るさ（TONES）ごとに、テーマの扉が使うものだけを測る。 */
export const DIVIDER: Record<string, Pair> = { dark: [TONES.dark![2], NAVY, 3.0, "濃紺の地の扉の章番号"], accent: [TONES.accent![2], RED, 3.0, "赤の地の扉の章番号"],
  light: [TONES.light![2], BG, 3.0, "白の地の扉の章番号"] };

/** テーマの表 t で測る組: PAIRS と、扉のパターン（section）の地の明るさごとの章番号の組。 */
export function themePairs(t: Theme): Pair[] {
  const tones = new Set(["dark", ...(t.section ?? []).filter((s: unknown) => !!s && typeof s === "object" && !Array.isArray(s)).map((s: Dict) => s.tone ?? "dark")]);
  return [...PAIRS, ...Object.keys(DIVIDER).filter((k) => tones.has(k)).map((k) => DIVIDER[k]!)];
}
export const NO_RENDER = new Set(["Noto Sans CJK JP", "Hiragino Sans", "Yu Gothic"]); // API は受け付けるが、描くと明朝と欧文のセリフ体になる
export const PAGE = [13.333, 7.5] as const; // 版面（in）。違う大きさのテンプレートには組めない

/** presentations の pageSize が PAGE か。 */
export const pageOk = (size: Dict): boolean => (["width", "height"] as const).every((k, i) => Math.abs(size[k].magnitude / EMU - PAGE[i]!) < 0.02);

/** テーマ name の表。ファイルがなければ止める。themeFiles はワークスペースのテーマのファイル。 */
export function theme(name: string, themeFiles: string[] = []): Theme {
  const t = loadTheme(name, themeFiles);
  if (t === null) throw new OdError(`テーマ ${name} のファイルがない（ある: ${themeNames(themeFiles).join(", ")}）。ワークスペースの themes/slides/${name}.json に書く（../template.md）`);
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
const hex2 = (v: number) => pyRound(v).toString(16).toUpperCase().padStart(2, "0");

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
      const [slot, other] = (SLOTS as readonly string[]).includes(fg) || has(NAMED, fg) || fg === DECOR ? [fg, get(T, gr)] : [gr, get(T, fg)]; // 章番号は、地の主色を動かさずに自分が動く
      if (fg === DIVIDER.accent![0] && gr === DIVIDER.accent![1]) continue; // 赤の地の章番号（濃紺）は、主色も強調の色も動かさない
      if (!has(T, slot)) continue; // 文字も地も固定の色は動かさない。check が「届かない」に出す
      const old = T[slot]!;
      T[slot] = shift(old, other, need);
      if (T[slot] !== old) out.push([use, slot, old, T[slot]!, r, contrast(get(T, fg), get(T, gr))]);
    }
  }
  return [T, out];
}

const f2 = (x: number) => pyRound(x, 2).toFixed(2); // 2 進の値を偶数へ丸める（toFixed だけだと 5.625 が 5.63 になる）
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

/** ページの [要素, 文字, 書式] を、グループと表の中までたどって返す。empty なら空の連なりも（マスターのプレースホルダーは改行だけ）。 */
export function* runs(page: Dict, empty = false): Generator<[Dict, string, Dict]> {
  for (const [e] of flatten(page.pageElements ?? []))
    for (const [text] of cells(e))
      for (const [, rs] of paras(text))
        for (const [t, st] of rs) if (empty || pyStrip(t)) yield [e, t, st];
}

const counter = () => {
  const m = new Map<unknown, number>();
  return { add: (k: unknown) => m.set(k, (m.get(k) ?? 0) + 1), get: (k: unknown) => m.get(k) ?? 0, mostCommon: () => [...m.entries()].sort((a, b) => b[1] - a[1]) };
};
const usedMasters = (p: Dict) => {
  const used = counter();
  for (const s of p.slides ?? []) used.add(s.slideProperties?.masterObjectId);
  return used;
};
const JA_RE = new RegExp(`[${JA}]`, "u");

/** 元にするテンプレートを読み、テーマを決める材料を Markdown で返す（変えない）。 */
export async function audit(url: string): Promise<string> {
  const p = await request("GET", `${SLIDES}/${fileId(url)}`);
  const [w, h] = (["width", "height"] as const).map((k) => p.pageSize[k].magnitude / EMU) as [number, number];
  const out = [`# ${p.title ?? ""}`, "", `- ページの大きさ: ${f2(w)} × ${f2(h)} in` + (pageOk(p.pageSize) ? ""
    : `。kumu は ${f2(PAGE[0])} × ${PAGE[1]} in でしか組めない。複製を画面の「ファイル → ページ設定 → カスタム」で ${f2(PAGE[0])} × ${PAGE[1]} インチにし、その URL で audit し直す`)];
  const used = usedMasters(p);
  out.push(`- ページ: ${(p.slides ?? []).length} 枚。マスター ${p.masters.length} 個、レイアウト ${p.layouts.length} 個`);
  for (const m of p.masters) {
    const sch: Record<string, string> = {};
    for (const c of m.pageProperties?.colorScheme?.colors ?? []) sch[c.type] = ["red", "green", "blue"].map((k) => hex2((c.color[k] ?? 0) * 255)).join("");
    out.push("", `## マスター「${m.masterProperties.displayName}」（${used.get(m.objectId)} 枚が使う）`, "", "| 枠 | 色 | 白の上 | LIGHT1 の上 | DARK1 の上 |", "|---|---|---|---|---|");
    for (const k of SLOTS) {
      const c = sch[k];
      if (c) out.push(`| ${k} | \`${c}\` | ` + ["FFFFFF", sch.LIGHT1 ?? "FFFFFF", sch.DARK1 ?? "000000"].map((g) => f2(contrast(c, g))).join(" | ") + " |");
    }
    out.push("", "| レイアウト | プレースホルダー |", "|---|---|"); // kumu が使えるのは、ページ番号の枠だけのもの（isBlank）
    for (const l of p.layouts.filter((l: Dict) => l.layoutProperties.masterObjectId === m.objectId)) {
      const ph = placeholders(l);
      out.push(`| ${l.layoutProperties.displayName} | ${ph.join(", ") || "なし"}` + (isBlank(l) ? "（kumu が使える Blank）" : "") + " |");
    }
  }
  const fonts = counter(), sizes = new Map<string, Set<number>>();
  let ja = 0, latin = 0;
  for (const pg of [...p.masters, ...p.layouts])
    for (const [e, , st] of runs(pg, true)) {
      const ph = e.shape?.placeholder?.type;
      if (st.fontFamily) fonts.add(st.fontFamily);
      const sz = st.fontSize?.magnitude;
      if (ph && sz) (sizes.get(ph) ?? sizes.set(ph, new Set()).get(ph)!).add(sz);
    }
  for (const s of p.slides ?? [])
    for (const [, t, st] of runs(s)) {
      fonts.add(st.fontFamily ?? "（継承）");
      if (JA_RE.test(t)) ja += 1;
      else latin += 1;
    }
  const kind = (f: string) => JP_FONTS.has(f) ? "和文あり（Google Fonts）" : f in FONT_EM ? "欧文（和文は別のゴシック。字幅を測ってあり、font に書ける）"
    : NO_RENDER.has(f) ? "描けない（別の書体になる）" : "和文がない欧文の書体か、確かめていない書体";
  out.push("", "## 書体", "", "| 書体 | 使っている文字の連なり | 和文 |", "|---|---|---|");
  out.push(...fonts.mostCommon().map(([f, n]) => `| ${f} | ${n} | ${f !== "（継承）" ? kind(f as string) : ""} |`));
  out.push("", "## プレースホルダーの文字の大きさ（マスターとレイアウト）", "",
    ...[...sizes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, vs]) => `- ${k}: ${[...vs].sort((a, b) => a - b).map((v) => `${v}pt`).join(", ")}`));
  out.push("", "## 和文の有無", "", `- ページの文字の連なり: 和文を含む ${ja}、含まない ${latin}` + (latin && !ja ? "。英語だけのテンプレート（テーマの font・mono を欧文の書体にする）" : ""));
  return out.join("\n");
}

export type SpecimenOpts = {
  /** 表紙の日付（YYYY-MM-DD）。既定は今日 */
  today?: string;
  /** Deck の ID の先頭（テストが r0 に固める） */
  run?: string;
  /** 文節の切れ目（既定は @od/core/budoux）。
   * 外側のコンパイルが完了する前に、このコールバックから loadDeck()・template()・specimen() を呼ぶと OdError で拒否する。
   * 必要なデッキは先に組むか、外側の Promise が完了してから組む。 */
  segment?: (texts: string[]) => Promise<Map<string, Set<number>> | null>;
};

const localDate = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** テンプレートの見本のページ。テーマの色と部品を一通り、決まりどおりの使い方で置く。
 * origin は、色の早見表の出典の行に足す元のテンプレートの部品（template が作る）。表紙・扉のパターンは state.variants（useLayouts）から。 */
export function specimen(name: string, t: Theme, origin: Part[] = [], o: SpecimenOpts = {}): Promise<Deck> {
  return compile(() => specimenIn(name, t, origin, o));
}

// template の内側から、すでに占有している設定のまま組む。
async function specimenIn(name: string, t: Theme, origin: Part[] = [], o: SpecimenOpts = {}): Promise<Deck> {
  const T = palette(t);
  useTheme(t); // 固定の色と著作権表示はテーマの値
  const Y_BODY = snap(state.layouts.pageLayouts.page!.body!.y + LEAD_GAP); // 見本の本文のページはリードがある
  useFont(themeFont(t)); // 字幅は、styles がマスターに書く書体のもの
  const today = o.today ?? localDate();
  const docs = "https://developers.google.com/workspace/slides"; // 出典の行の見本のリンク。会社に結びつかない公開のページ
  const on = (fill: string, want?: string | null): string => { // 色の箱に載せる文字の色。want が届かなければ、札の文字か白の届くほう
    const ratio = (c: string) => contrast(tone(T, c), tone(T, fill));
    return want && ratio(want) >= 4.5 ? want : ratio(WHITE) > ratio(STAGE_TEXT) ? WHITE : STAGE_TEXT;
  };
  const B = { bold: true };

  const make = (d: Deck) => {
    let s = d.cover({ title: `テーマ「${name}」の見本`, kicker: `社内｜${today}`, sub: "kumu のテンプレート" });
    d.note(s, "表紙です。小見出しは相手と日付、タイトルは白、副題と小見出しは濃紺の上の赤、社名は濃紺の上の補足の色（SUB_ON_NAVY）です。表紙にはページ番号を置きません。");

    s = d.divider({ num: "01", title: "色と部品", sub: "テーマの色の役割と、本文ページの部品" });
    d.card(s, { x: X, y: 5.0, w: 2.4, h: 0.85 + CARD_DOWN, head: null, body: [["扉の中のブロック\n", { bold: true, color: WHITE }], ["白と SUB_ON_NAVY だけを載せる", { color: SUB_ON_NAVY }]], fill: NAVY_BLOCK, line: null });
    d.note(s, "章の扉です。章番号は飾りの色ですが、濃紺の上で大きな文字の基準（3:1）に届く色にします。扉の中のブロックには、白と濃紺の上の補足の色（SUB_ON_NAVY）だけを載せます。濃紺の上の赤は、ブロックの上ではコントラストが届きません。");

    s = d.page({ title: "色は役割の名前で選び、値はテーマが決める", lead: "濃い色の枠には白か札の文字、淡い色の枠には本文の色を載せる。", kicker: "早見表" });
    let cw = (W - 3 * 0.2) / 4, ch = 1.0;
    const gap = 0.2;
    ROLES.forEach(([slot, nm, use], i) => {
      const x = X + (i % 4) * (cw + gap), y = Y_BODY + Math.floor(i / 4) * (ch + 0.15);
      d.box(s, { x, y, w: cw, h: ch, fill: slot, line: slot === BG ? RULE : null }); // BG は地と同じ色なので、見本だけ罫線を付ける
      d.text(s, { x: x + PAD, y: y + PAD, w: cw - 2 * PAD, h: ch - 2 * PAD, parts: [[`${nm}（${slot}）\n`, B], `${T[slot]}\n`, use], color: on(slot, ON[slot]), spacing: 115 });
    });
    d.text(s, { x: X + 3 * (cw + gap) + PAD, y: Y_BODY + 2 * (ch + 0.15) + PAD, w: cw - 2 * PAD, h: ch - 2 * PAD,
      parts: [["テーマに入れない色（次のページ）\n", B], "ページに名前で書く\n値はテーマのファイルで変えられる"], spacing: 115 });
    d.source(s, [`出典: テーマ「${name}」のファイル。`, ...origin]);
    d.note(s, `テーマ「${name}」の 11 の枠です。キッカーは、このページのように役割を示すときだけ置きます。`
      + "BG は地と同じ色なので、見本だけ罫線を付けています。値はテーマのファイルの colors に書く形（# を付けない 6 桁）です。");

    s = d.page({ title: "テーマに入れない色は名前で書き、値はテーマのファイルで替える", lead: "書かなければ既定の値。本文の地が暗いテーマは、HEAD・CARD・SUB_ON_NAVY・ON_RED も書く。", kicker: "早見表" });
    cw = (W - 4 * 0.2) / 5, ch = 1.1; // 3 行の下を、カードの決まり（box_pad の 0.28 in）より空ける
    FIXED.forEach(([c, nm, use, fg, line], i) => {
      const x = X + (i % 5) * (cw + 0.2), y = Y_BODY + Math.floor(i / 5) * (ch + 0.15);
      d.box(s, { x, y, w: cw, h: ch, fill: c, line });
      d.text(s, { x: x + PAD, y: y + PAD, w: cw - 2 * PAD, h: ch - 2 * PAD, parts: [[`${nm}\n`, B], `${tone(T, c)}\n`, use], color: on(c, fg), spacing: 115 });
    });
    d.source(s, [`出典: テーマ「${name}」のファイル。`, ...origin]);
    d.note(s, `テーマ「${name}」の、テーマに入れない ${FIXED.length} の色です。HEAD・CARD・SUB_ON_NAVY・ON_RED は、書かなければ NAVY・白・RULE・白と同じ色です。`
      + "DECOR は章の扉が使い、ページには書きません。");

    s = d.page({ title: "部品は役割の色で塗り、大きさと間隔は既定に従う", lead: "カード、パネル、数字、札、正円の番号、表、矢印、結論バンド、出典の行の見本。" });
    const hw = (W - 0.3) / 2; // d.card の h は、中身を下げる CARD_DOWN の分を足す
    d.card(s, { x: X, y: Y_BODY, w: hw, h: 1.5 + CARD_DOWN, head: "カードの見出し（本文と同じ大きさの太字）", body: ["本文は 11pt。", ["強調は太字", B], "。\n",
      ["赤の文字", { color: RED_TEXT, bold: true }], "は 18pt 未満でも読める色。\n", ["リンク", { link: docs }], "は周りの色のまま下線を付ける。"] });
    d.text(s, { x: X - INSET, y: 3.4, w: hw + 2 * INSET, h: 0.65, parts: [["32", { size: 32, bold: true, color: HEAD }], ["%", { size: 16, bold: true, color: HEAD }],
      ["  数字 32pt・単位 16pt。赤にするなら RED", { color: SUB }]] });
    d.card(s, { x: X, y: 4.18, w: hw, h: 0.8 + CARD_DOWN, head: null, body: [["パネル\n", B], "塗りだけで囲み、枠線は付けない。"], fill: PANEL, line: null });
    ([["GA", GA, STAGE_TEXT], ["Beta", PREVIEW, STAGE_TEXT], ["OSS", OSS, WHITE]] as const).forEach(([label, fill, fg], i) =>
      d.text(s, { x: X + i * 0.95, y: 5.13, w: 0.8, h: 0.4, parts: label, color: fg, bold: true, align: "CENTER", valign: "MIDDLE", fill }));
    d.text(s, { x: X + 3.2, y: 5.13, w: 0.8, h: 0.4, parts: "推奨", color: RED_TEXT, bold: true, align: "CENTER", valign: "MIDDLE", fill: RED_SOFT }); // 提供ステージの札と離す
    ([["small", 4.35], ["medium", 4.85], ["large", 5.45]] as const).forEach(([size, cx], i) => d.num(s, { n: i + 1, cx: X + cx, cy: 5.33, size })); // 正円の番号の 3 つの大きさ
    const rx = X + hw + 0.3;
    const tb = d.table(s, { x: rx, y: Y_BODY, widths: [1.6, hw - 1.6], rows: [["役割", "使うところ"], ["NAVY", "扉、結論バンド、表の見出しの行"], ["HEAD", "見出し、表の 1 列目"], ["SUB", "出典、フッター、補足"],
      ["RED_TEXT", "キッカー、18pt 未満の強調"], ["RED", "番号の丸、図形の塗り、太い線"]], row_h: 0.36 }); // 6 行で、下の箱（4.18 in）の上に収める
    d.box(s, { x: rx, y: Y_BODY, w: 1.6, h: tb - Y_BODY, line: RED, kind: "ROUND_RECTANGLE" }); // 表の 1 列の強調。赤の線は既定で 2pt
    for (const [bx, label] of [[rx, "箱 A"], [rx + hw - 2.4, "箱 B"]] as const)
      d.text(s, { x: bx, y: 4.18, w: 2.4, h: 0.8, parts: label, align: "CENTER", valign: "MIDDLE", fill: CARD, line: RULE });
    d.arrow(s, { x1: rx + 2.48, y1: 4.58, x2: rx + hw - 2.48, y2: 4.58 });
    d.band(s, "結論バンド: 言いたいことを 1 文（13pt 太字）", "補足は 11pt の SUB_ON_NAVY。下端は 6.60 in に固定。");
    d.source(s, ["出典: ", ["Google Slides API のドキュメント", { link: docs }], "（URL へのリンクの例）、", ["p.3 の早見表", { link: 3 }], "（ページへのリンクの例）"]);
    d.note(s, "部品の見本です。カード、パネル、大きな数字、札、正円の番号（小・中・大の 3 つ）、表と 1 列の強調の囲み（赤の 2pt）、矢印、結論バンド、出典の行を置いています。"
      + "結論バンドは、だから何をするかを言うページにだけ置きます。");

    s = d.page({ title: "並べ方は中身で選び、まとまりは塗りのない囲みで示す", lead: "見出しと説明の組は items、短い並びは bullets にし、白いカードだけ薄い罫線を付ける。" });
    d.card(s, { x: X, y: Y_BODY, w: hw, h: 4.2, head: "項目のカード（items）", items: [
      ["items", "見出しと説明の組を、step の間隔で並べる"], ["step", "既定は 0.95 in。説明が 2 行になるなら広げる"],
      ["縦の並び", "見出しと説明は 1 つの枠に入れ、改行で分ける"], ["横の並び", "横に並ぶカードは y・h・valign をそろえる"]] });
    d.card(s, { x: rx, y: Y_BODY, w: hw, h: 1.5 + CARD_DOWN, head: "箇条書き（bullets）", body: "短い項目を並べるときに使う\n1 つの枠の本文は 8 行まで\n字下げは文字の大きさの 1.3 倍", bullets: true });
    const y0 = 3.48;
    d.box(s, { x: rx, y: y0, w: hw, h: 1.55, line: SUB, kind: "ROUND_RECTANGLE" }); // 塗りのない角丸は辺と弧を線でつなぐ。継ぎ目の段をここで見る
    d.text(s, { x: rx + PAD, y: y0 + 0.1, w: hw - 2 * PAD, h: 0.34, parts: "塗りのない角丸の囲み（まとまりを示す）", size: HEAD_PT, color: HEAD, bold: true });
    cols(2, 0.24, rx + 0.2, hw - 0.4).forEach(([x, w], i) =>
      d.text(s, { x, y: y0 + 0.55, w, h: 0.8, parts: ["部品 A", "部品 B"][i]!, align: "CENTER", valign: "MIDDLE", fill: PANEL }));
    const y1 = 5.2; // 強調の赤い点線の囲み。中のカードと同じ半径で、線は赤の既定の 2pt
    d.box(s, { x: rx, y: y1, w: hw, h: 1.3 + CARD_DOWN, line: RED, kind: "ROUND_RECTANGLE", dash: true });
    d.card(s, { x: rx + 0.12, y: y1 + 0.12, w: hw - 0.24, h: 1.06 + CARD_DOWN, head: "強調の点線の囲み（dash=True。赤の線は 2pt）", body: "重なる範囲や、見てほしいところを囲む。角は中のカードと同じ丸み" });
    d.note(s, "項目のカード、箇条書き、塗りのない角丸の囲み、強調の点線の囲みの見本です。塗りのない角丸の囲みは辺と弧を線でつないで描くので、"
      + "部品を直したら、継ぎ目に段が出ていないかと、点線の囲みの角が中のカードと同じ丸みになっているかを、ここで見ます。");

    s = d.page({ title: "本文と等幅の書体は、テーマの font と mono で選ぶ", lead: `本文は ${themeFont(t)}、コードは ${state.mono}。和文と英文、太字の幅と改行をここで見る。` });
    const cb = d.card(s, { x: X, y: Y_BODY, w: hw, head: "本文の書体（font）", body: [
      "宣言的に書いたページを、手元と Google で同じ改行で組む。\n", "Same positions and line breaks in SVG and Google Slides.\n",
      ["Pack my box with five dozen liquor jugs. 0123456789", B]] });
    d.code(s, { x: rx, y: Y_BODY, w: hw, h: cb - Y_BODY, title: "等幅の書体（mono）", lines: [
      "$ kumu html deck.json --out site", "const ok = (x) => x !== null && x >= 0;", "total = sum(rows[i].price * qty for i in ids)"] });
    d.text(s, { x: X - INSET, y: cb + 0.4, w: W + 2 * INSET, h: 0.65, parts: "Declarative slides, rendered twice", size: 32, bold: true, color: HEAD });
    d.text(s, { x: X - INSET, y: cb + 1.15, w: W + 2 * INSET, h: 0.45, parts: "Body text at 18pt: the theme font sets every letter width and line break.", size: 18, color: SUB });
    d.note(s, "書体の見本です。左は本文の書体で、和文、英文、太字の英文を並べています。右は等幅の書体で、=>・!==・>= が矢印や記号 1 字にならず、"
      + "2・3 字のまま並ぶ（リガチャが出ない）かを見ます。下の大きな英文で、本文の書体の欧文の字形と幅を見ます。");
  };

  const makeAll = (d: Deck) => {
    make(d);
    for (const [kind, vs] of Object.entries(state.variants)) { // 表紙・扉のパターンを 1 枚ずつ。1 は make の表紙・扉
      for (const [i, [, tn]] of [...vs.entries()].sort((a, b) => a[0] - b[0]).slice(1)) {
        const s = kind === "cover" ? d.cover({ title: `表紙のパターン ${i}`, kicker: `d.cover(…, variant=${i})`, sub: `地: ${tn}`, variant: i })
          : d.divider({ num: String(i).padStart(2, "0"), title: `扉のパターン ${i}`, sub: `d.divider(…, variant=${i})。地: ${tn}`, variant: i });
        d.note(s, `${kind === "cover" ? "表紙" : "章の扉"}のパターン ${i} です（地の明るさ ${tn}）。会社のテンプレートの図形と写真を残し、文字の色は地に合わせます。`);
      }
    }
  };

  const title = `kumu｜テーマ「${name}」の見本`;
  await phrasePrefetch(() => makeAll(new Deck(title, { run: o.run, radius: state.radius })), o.segment ?? budoux); // 文節の切れ目を先にまとめて取る
  return makeDeck(makeAll, title, { run: o.run, radius: state.radius });
}

const ln = (l: Dict): string => l.layoutProperties.displayName;

/** 残すマスター（いちばん多くのページが使うもの。同じなら先のもの）と、build が使うレイアウト（そのマスターの、プレースホルダーがページ番号の枠だけのもの。
 * 名前が BLANK のもの、型が BLANK のものの順に先）。names（{"cover"・"section": レイアウトの名前の並び}）があれば、その表紙・扉のパターンも選ぶ。 */
export function pick(p: Dict, names0: Record<string, unknown> | null = null): [Dict, Dict, Record<string, Dict[]>] {
  const used = usedMasters(p);
  const master = p.masters.reduce((a: Dict, m: Dict) => (used.get(m.objectId) > used.get(a.objectId) ? m : a));
  const ls: Dict[] = p.layouts.filter((l: Dict) => l.layoutProperties.masterObjectId === master.objectId);
  const names: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(names0 ?? {})) names[k] = typeof v === "string" ? [v] : v;
  let bad: string[] = Object.keys(names).filter((k) => !Array.isArray(names[k]) || !(names[k] as unknown[]).every((n) => typeof n === "string"));
  if (bad.length) throw new OdError(`テーマの ${bad.join("・")} は、レイアウトの名前の文字列か、その並びで書く（例: "cover": ["Title Slide 1", "Title Slide 2"]）`);
  const nm = names as Record<string, string[]>;
  const both = [...new Set(nm.cover ?? [])].filter((n) => (nm.section ?? []).includes(n)).sort(); // 目印はレイアウトに 1 つなので、両方に書くと後のものだけが残る
  if (both.length) throw new OdError(`レイアウト「${both.join("」「")}」が、テーマの cover と section の両方にある。どちらか一方に書く`);
  bad = Object.values(nm).flatMap((v) => v.filter((n) => !ls.some((l) => ln(l) === n)));
  if (bad.length) throw new OdError(`マスター「${master.masterProperties.displayName}」に、テーマの cover・section のレイアウト「${bad.join("」「")}」がない`
    + "（名前は kumu template audit の表のとおりに書く。合わせ直しなら --from-base で作り直す）");
  const extras: Record<string, Dict[]> = {};
  for (const [k, v] of Object.entries(nm)) extras[k] = uniq(v).flatMap((n) => ls.filter((l) => ln(l) === n));
  const kept = Object.values(extras).flat();
  const stale = ls.filter((l) => !pyIn(l, kept) && (l.pageElements ?? []).some((e: Dict) => LAYOUT_MARK.test(e.description ?? ""))).map(ln);
  // 前に表紙・扉として残し、テーマの cover・section から外したパターン。目印が残ると build が使い続け、Blank に選ぶこともある
  if (stale.length) throw new OdError(`テーマの cover・section にない表紙・扉のパターン「${stale.join("」「")}」が、テンプレートに残っている。パターンを減らすときは --from-base で作り直す`);
  bad = uniq(kept.filter((l) => !placeholders(l).includes("SLIDE_NUMBER")).map(ln)); // 目印はページ番号の枠に書き、build の createSlide もこの枠を対応づける
  if (bad.length) throw new OdError(`テーマの cover・section のレイアウト「${bad.join("」「")}」に、ページ番号の枠がない。元のテンプレートを複製し、`
    + "画面のテーマビルダーでそのレイアウトにスライド番号のプレースホルダーを足して、その URL を --from-base に渡す");
  const key = (l: Dict) => Number(ln(l) !== BLANK) * 2 + Number(l.layoutProperties.name !== "BLANK");
  const cands = ls.filter((l) => isBlank(l) && !pyIn(l, kept)).sort((a, b) => key(a) - key(b));
  if (!cands.length) throw new OdError(`マスター「${master.masterProperties.displayName}」に、プレースホルダーがページ番号の枠だけのレイアウトがない。元のテンプレートを複製し、`
    + "画面のテーマビルダーで Blank のレイアウトを作るか、Blank のレイアウトにスライド番号のプレースホルダーを足して、その URL を --from-base に渡す");
  return [master, cands[0]!, extras];
}

/** 表紙・扉のレイアウトに残す置き物（図形・画像・ロゴ・線）。プレースホルダーと、文字の入った枠（著作権の行など）は残さない。 */
export function decor(layout: Dict): Dict[] {
  const text = (e: Dict) => pyStrip((e.shape?.text?.textElements ?? []).map((t: Dict) => t.textRun?.content ?? "").join(""));
  return (layout.pageElements ?? []).filter((e: Dict) => !has(e.shape ?? {}, "placeholder") && !text(e));
}

const isTitle = (e: Dict) => ["TITLE", "CENTERED_TITLE"].includes(e.shape?.placeholder?.type);

/** 表紙・扉の置き物のうち、元のタイトルの枠と左端がそろっていたもの（ロゴ、短い線など）を、文字の左端 X に寄せる要求。ページの右端まで届くものは寄せない。 */
export function alignDecor(layout: Dict): Dict[] {
  const lefts: number[] = (layout.pageElements ?? []).filter(isTitle).map((e: Dict) => (e.transform?.translateX ?? 0) / EMU); // API の JSON は 0 の値を省く
  const right = (e: Dict) => { const t = e.transform ?? {}; return ((t.translateX ?? 0) + (e.size?.width?.magnitude ?? 0) * (t.scaleX ?? 1)) / EMU; };
  return decor(layout).filter((e) => lefts.length && Math.abs((e.transform?.translateX ?? 0) / EMU - lefts[0]!) < 0.05 && Math.abs(lefts[0]! - X) >= 0.05 && right(e) < 2 * X + W - 0.05)
    .map((e) => ({ updatePageElementTransform: { objectId: e.objectId, applyMode: "RELATIVE", transform: { scaleX: 1, scaleY: 1, translateX: pyRound((X - lefts[0]!) * EMU), translateY: 0, unit: "EMU" } } }));
}

/** 表紙・扉の文字の幅（in）。元のタイトルの枠の右端まで。枠がなければ前に書いた目印の幅。どちらもなければ null。 */
export function textW(layout: Dict): number | null {
  for (const e of layout.pageElements ?? []) {
    if (isTitle(e)) {
      const t = e.transform;
      return pyRound(((t.translateX ?? 0) + e.size.width.magnitude * (t.scaleX ?? 0)) / EMU - (X - INSET), 2);
    }
  }
  for (const e of layout.pageElements ?? []) {
    const m = (e.description ?? "").match(LAYOUT_MARK);
    if (m && m[3]) return parseFloat(m[3]);
  }
  return null;
}

/** 表紙・扉のパターンの地の明るさ（TONES）。地は、ページ全面を覆う塗りの四角（上にあるもの）、なければレイアウトの塗り、なければマスターの塗り。
 * 白の文字が 4.5:1 に届けば dark、3:1 なら accent、届かなければ light。ponytail: 全面の写真や絵の明るさは見ない（塗りだけ）。 */
export function bgTone(t: Theme, master: Dict, layout: Dict): string {
  const scheme = themeSlots(t);
  const full = (e: Dict) => { // ページ全面（13.33 × 7.5 in）を覆う図形か
    const tr = e.transform ?? {}, s = e.size ?? {};
    return (tr.translateX ?? 0) <= 0 && (tr.translateY ?? 0) <= 0 && ((s.width?.magnitude ?? 0) * (tr.scaleX ?? 1)) / EMU >= 2 * X + W - 0.05
      && ((s.height?.magnitude ?? 0) * (tr.scaleY ?? 1)) / EMU >= 7.45;
  };
  const rects = decor(layout).filter(full).map((e) => solid(e.shape?.shapeProperties?.shapeBackgroundFill, scheme));
  const page = (pg: Dict) => solid(pg.pageProperties?.pageBackgroundFill, scheme);
  const r = contrast(WHITE, [...rects].reverse().find((c) => c) || page(layout) || page(master) || "FFFFFF");
  return r >= 4.5 ? "dark" : r >= 3 ? "accent" : "light";
}

/** 元のテンプレートの複製から、残すマスターとレイアウト（pick）のほかを消す。表紙・扉のレイアウト（extras）は、置き物（decor）だけを残す。 */
export async function strip(pid: string, p: Dict, master: Dict, blank: Dict, extras: Record<string, Dict[]> = {}): Promise<void> {
  // 見本のページを消す前に 1 枚作っておく（0 枚になると、使われていないマスターごと消える）。残すマスターのページの直後に足す（末尾が別のマスターだと 400）
  const i = (p.slides ?? []).findIndex((s: Dict) => s.slideProperties?.masterObjectId === master.objectId);
  await batch(pid, [{ createSlide: { objectId: "keep_slide", slideLayoutReference: { layoutId: blank.objectId }, ...(i >= 0 ? { insertionIndex: i + 1 } : {}) } },
    ...(p.slides ?? []).map((s: Dict) => ({ deleteObject: { objectId: s.objectId } }))]);
  // ページを消すと、そのページだけが使っていたマスターとレイアウトを Google が消すことがある。読み直して、残っているものだけを消す
  const now = await request("GET", `${SLIDES}/${pid}?fields=masters.objectId,layouts.objectId,slides(objectId,pageElements.shape.placeholder.type)`);
  const slide = now.slides.find((s: Dict) => s.objectId === "keep_slide");
  if (!(slide.pageElements ?? []).some((e: Dict) => e.shape?.placeholder?.type === "SLIDE_NUMBER"))
    // 元のファイルの「スライド番号」の設定がオフだと、API で足したページにページ番号の枠ができない。API では変えられない
    throw new OdError("元のテンプレートは、足したページにページ番号の枠ができない（ファイルの「スライド番号」の設定がオフ）。元を複製し、複製の画面の"
      + "「挿入 → スライド番号」で「オン」にして「すべてに適用」を押し、その URL を --from-base に渡す");
  const kept = Object.values(extras).flat();
  const keep = new Set([blank.objectId, ...kept.map((l) => l.objectId)]);
  const dels: string[] = [...now.layouts.filter((l: Dict) => !keep.has(l.objectId)).map((l: Dict) => l.objectId),
    ...now.masters.filter((m: Dict) => m.objectId !== master.objectId).map((m: Dict) => m.objectId)];
  // マスターの著作権の行とロゴ、Blank の全面の四角など、プレースホルダーでないもの。フッターは build が書く
  for (const pg of [master, blank]) for (const e of pg.pageElements ?? []) if (!has(e.shape ?? {}, "placeholder")) dels.push(e.objectId);
  for (const l of kept) { // 置き物とページ番号の枠（2 つあれば先の 1 つ）のほかを消す
    const nums = (l.pageElements ?? []).filter((e: Dict) => isDeepStrictEqual(placeholders({ pageElements: [e] }), ["SLIDE_NUMBER"]));
    const dec = decor(l);
    for (const e of l.pageElements ?? []) if (!pyIn(e, dec) && !pyIn(e, nums.slice(0, 1))) dels.push(e.objectId);
  }
  await batch(pid, dels.map((o) => ({ deleteObject: { objectId: o } })));
}

/** テーマの表 t の cover・section に、テンプレートのレイアウト（extras）で測った文字の幅（textW）と地の明るさ（bgTone）を入れたもの。 */
export function measured(t0: Theme, master: Dict, extras: Record<string, Dict[]> | null): Theme {
  const t: Theme = { ...t0 };
  for (const [k, ls] of Object.entries(extras ?? {})) // テーマのパターンのほかのキー（pageLayout）は残し、測った w・tone だけを書く
    t[k] = ls.map((l, i) => { const w = textW(l); const { w: _w, tone: _t, ...rest } = (t0[k]?.[i] ?? {}) as Dict; return { ...rest, layout: ln(l), ...(w ? { w } : {}), tone: bgTone(t, master, l) }; });
  return t;
}

/** 配色・プレースホルダーの書体・目印（themeReqs。t は measured のもの）と、表紙・扉の置き物の左端、ページ番号の枠（文字は numberStyle。
 * 右端を本文の右端に、上端を著作権表示の文字にそろえる。この枠は内側の余白が 0）。 */
export function styles(name: string, t: Theme, master: Dict, blank: Dict, extras: Record<string, Dict[]> | null = null): Dict[] {
  const kept = Object.values(extras ?? {}).flat();
  const reqs = [...themeReqs(name, t, master, blank, extras ?? {}), ...kept.flatMap(alignDecor)];
  for (const pg of [master, blank, ...kept])
    for (const e of pg?.pageElements ?? []) {
      if (!isDeepStrictEqual(placeholders({ pageElements: [e] }), ["SLIDE_NUMBER"])) continue;
      if (!reqs.some((r) => r.updatePageElementAltText?.objectId === e.objectId)) continue; // 目印を書いた枠（表紙・扉の 2 つ目の枠は strip が消した）
      reqs.push(numberTransform(e, layoutDefs(t).footer),
      { updateShapeProperties: { objectId: e.objectId, shapeProperties: { contentAlignment: "TOP" }, fields: "contentAlignment" } },
      ...numberStyle(e.objectId));
    }
  return reqs;
}

/** root（フォルダの URL か ID）の下の name のフォルダの ID。なければ null（create なら作る）。2 つあれば古いほう（subfolder）。 */
export async function subfolder(root: string, name: string, create = false): Promise<string | null> {
  const q = pyQuote(`name = '${name}' and '${folderId(root)}' in parents and mimeType = '${FOLDER}' and trashed = false`);
  const found = (await request("GET", `${DRIVE}/files?q=${q}&orderBy=createdTime&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`)).files;
  if (found.length) return found[0].id;
  if (!create) return null;
  return (await request("POST", `${DRIVE}/files?supportsAllDrives=true&fields=id`, { name, mimeType: FOLDER, parents: [folderId(root)] })).id;
}

/** root（Drive のフォルダ）の下の Themes フォルダの ID。なければ作る。 */
export async function themesFolder(root: string | null | undefined): Promise<string> {
  if (!root) throw new OdError(`テンプレートを作る Drive のフォルダがない（--folder で渡す。その下の ${THEMES_DIR} に作る）`);
  return (await subfolder(root, THEMES_DIR, true))!;
}

/** テンプレートの Drive の説明（テーマの description）とプロパティ（テーマの名前）を書く。前のバージョンが書いた adf. の値は消す。 */
export async function publish(pid: string, name: string, t: Theme): Promise<void> {
  const old: Record<string, unknown> = (await request("GET", `${DRIVE}/files/${pid}?supportsAllDrives=true&fields=properties`)).properties || {};
  const properties: Record<string, unknown> = {};
  for (const k of Object.keys(old)) if (k.startsWith("adf.")) properties[k] = null;
  properties[THEME_PROP] = name;
  await request("PATCH", `${DRIVE}/files/${pid}?supportsAllDrives=true&fields=id`, { description: t.description ?? "", properties });
}

/** 白紙の pptx（BLANK_PPTX）を、Drive のフォルダ parent に title で上げる。Google Slides に変換して上げる（変換しないと Office のファイルのままで、Slides API が使えない。
 * presentations.create はページの大きさを選べず、作ったあとにも変えられないので、13.333 × 7.5 in のページはこの変換でしか作れない）。戻りは ID。 */
async function uploadBlank(title: string, parent: string): Promise<string> {
  return (await upload(new Uint8Array(readFileSync(BLANK_PPTX)), PPTX, { name: title, parent, convert: GSLIDES })).id;
}

/** Drive のフォルダ folder（URL か ID）に、title の Google のデッキを作って deck を組む（kumu new）。テーマ theme（[名前, テーマの表]）の配色・書体・目印にしてから組む。
 * 組めなければ、作ったデッキをゴミ箱に移す。deck は loadDeck で同じテーマで組み、fixLines で行の切れ目を入れたもの。checkedIcons は確かめ済みのアイコンの名前。 */
export async function createDeck(folder: string, title: string, deck: Deck, theme: [string, Theme], o: { checkedIcons?: ReadonlySet<string> } = {}): Promise<BuildResult> {
  const [name, t] = theme;
  const laid = ["cover", "section"].filter((k) => (t[k] ?? []).some((l: Dict) => l.layout));
  if (laid.length) throw new OdError(`テーマ ${name} の ${laid.map((k) => (k === "section" ? "divider" : k)).join("・")} にレイアウト（layout）がある。kumu new は白紙から作るので、会社のテンプレートのレイアウトは使えない`);
  deckThemeTools.needBrand(); // 作る前に止める
  const pid = await uploadBlank(title, folderId(folder));
  try {
    const p = await request("GET", `${SLIDES}/${pid}`);
    const [master, blank] = pick(p);
    await strip(pid, p, master, blank);
    await batch(pid, styles(name, t, master, blank));
    return await build(pid, deck as never, deckThemeTools, { force: true, theme, checkedIcons: o.checkedIcons }); // 作ったばかりなので、画面での修正もコメントもない
  } catch (e) {
    await trash(pid);
    net.err(`組めなかったので、作ったデッキ ${pid} をゴミ箱に移した`);
    throw e;
  }
}

export type TemplateOpts = SpecimenOpts & {
  /** 作る（元は base の URL、空なら BLANK_PPTX）。false なら pid のテンプレートを合わせ直す */
  fromBase?: boolean;
  base?: string;
  /** 合わせ直すテンプレートの ID */
  pid?: string | null;
  /** 作るときに、その下の Themes に置く Drive のフォルダ */
  desk?: string | null;
  /** ワークスペースのテーマのファイル（組み込みに勝つ） */
  themeFiles?: string[];
  /** 測った値が変わったときに、テーマのファイルを書くフォルダ。なければ書かない（戻りの theme を呼ぶ側が書く） */
  wsThemes?: string | null;
  /** 作るとき、作ったテンプレートを呼ぶ側の設定に残す。先頭で null（書けるかだけ確かめる）、組んだあとで ID を渡して呼ぶ。
   * 投げると複製をゴミ箱に移す。
   * 外側のコンパイルが完了する前に、このコールバックから loadDeck()・template()・specimen() を呼ぶと OdError で拒否する。
   * 必要なデッキは先に組むか、外側の Promise が完了してから組む。 */
  record?: (pid: string | null) => unknown;
};

export type TemplateResult = { id: string; theme: Theme; changed: boolean };

/** テンプレートを作る（fromBase）か、合わせ直す。Drive に複製する・テンプレートを書き換える前に、要るものを全部確かめる（テーマのファイル、著作権表示、record）。
 * 表紙・扉の文字の幅と地の明るさを測る（theme。changed なら wsThemes に書く）。複製したあとで止まったら、複製をゴミ箱に移す。著作権表示は先に useBrand で渡す。 */
export async function template(name: string, o: TemplateOpts = {}): Promise<TemplateResult> {
  return compile(async () => {
    const { fromBase = false, base = "" } = o;
    const t = theme(name, o.themeFiles); // 知らないテーマ・書けない値なら止まる
    useTheme(t);
    needBrand(); // 見本のページに著作権表示を書く
    if (fromBase) await o.record?.(null); // 残せるか（残せないのに複製を残さない）
    const src = fileId(base);
    let origin: Part[] = [], pid: string;
    if (fromBase) {
      const title = `テンプレート（${name}）`;
      origin = src ? ["ページの大きさとマスターは", ["元のテンプレート", { link: base }]] : ["ページの大きさとマスターは白紙の pptx（kumu の assets/blank.pptx）"];
      if (!src) pid = await uploadBlank(title, await themesFolder(o.desk));
      else if (!pageOk((await request("GET", `${SLIDES}/${src}?fields=pageSize`)).pageSize)) {
        throw new OdError(`元のテンプレートのページが ${f2(PAGE[0])} × ${PAGE[1]} in でない。kumu template audit ${base} の指示どおりに直す`);
      } else {
        pid = (await request("POST", `${DRIVE}/files/${src}/copy?supportsAllDrives=true&fields=id`, { name: title, parents: [await themesFolder(o.desk)] })).id;
      }
    } else if (!o.pid) {
      throw new OdError(`合わせ直すテンプレートがない（--presentation <テンプレート> で渡す。なければ kumu template ${name} --from-base --folder <フォルダ> で作る）`);
    } else pid = o.pid;
    try {
      const p = await request("GET", `${SLIDES}/${pid}`);
      const names: Record<string, string[]> = {};
      for (const k of ["cover", "section"]) if (t[k]?.length) names[k] = t[k].map((l: Dict) => l.layout);
      const [master, blank, extras] = pick(p, names);
      if (fromBase) await strip(pid, p, master, blank, extras);
      const m = measured(t, master, extras);
      await batch(pid, styles(name, m, master, blank, extras));
      useLayouts(await request("GET", `${SLIDES}/${pid}?fields=layouts(objectId,pageElements(description))`)); // 見本の表紙・扉を、置き物に重ならない幅で組む
      await build(pid, await specimenIn(name, m, origin, o), deckThemeTools, { force: true }); // 直前に配色を変えているので、リビジョンの確認はしない
      await publish(pid, name, m);
      const changed = !isDeepStrictEqual(m, t);
      if (changed && o.wsThemes) { // 測った文字の幅と地の明るさ。組み込みのファイルは書き換えず、いつもワークスペースのファイルに書く
        mkdirSync(o.wsThemes, { recursive: true });
        writeFileSync(join(o.wsThemes, `${name}.json`), JSON.stringify(themeFile(m), null, 1) + "\n");
      }
      if (fromBase) await o.record?.(pid); // 書けずに止まったときも、下で複製を片付ける
      return { id: pid, theme: m, changed };
    } catch (e) {
      if (fromBase) { // 作りかけの複製を残さない（record にも残していない）
        await trash(pid);
        net.err(`作れなかったので、複製 ${pid} をゴミ箱に移した`);
      }
      throw e;
    }
  });
}
