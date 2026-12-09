// 組んだデッキ（presentations.get の形）の点検。規則の一覧は skills/kumu-slides/references/lint.md、作りは docs/lint.md。
// 規則は 3 層に分ける: json（JSON の文と組み方で決まる）、layout（scene の行と位置で決まる。描く形式によらない）、google（保存したデッキの状態）。
// 手元のデッキ（localJson）には json・layout を、Google のデッキには 3 層ともかける。結果はデータ（Diagnostic）で返し、CLI と viewer が同じものを見せる。
import { lintReferences } from "@kumu/core/reference-lint";
import type { DeckReferenceMeta } from "@kumu/core/references";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { contrast, lum } from "@kumu/core/color";
import type { Metrics } from "@kumu/core/font";
import type { SourceOrigin } from "@kumu/core/origin";
import { codePoints, roundHalfEven, strip } from "@kumu/core/py";
import { createTextMetrics, type TextMetrics } from "@kumu/core/text";
import { FEED, NUM, POLITE_END, scan, TEXT_RULES as CORE_RULES, W_CHAR } from "@kumu/core/textlint";
import { ACCENT_SOFT, BAR_MARK, COPYRIGHT_PT, EMU, INSET } from "@kumu/slides-core/consts";

const CLASSIFICATION = /\s*｜\s*(?:Internal Only|Confidential)\s*$/i;
import { BUILTIN, COVER_TITLE_GAP, FOOTER, footerFrames, LEAD_AT, SECTION_TITLE_GAP, TITLE_GAP, layoutDefs, snap, type LayoutDefs } from "@kumu/slides-core/layouts";
import { PAGE_HASH } from "./google/build.ts";
import { flatten, mag, noteText, PAGE_KEY, pageKey, paras, ptext } from "./google/notes.ts";
import { boxes as elementBoxes, matchBoxes, pt } from "./geometry.ts";
import { CELL_X, Faces, layoutParagraphs, runWeight, shapeTextFrame } from "@kumu/core/scene";
import { toTextParagraphs } from "./google/decode.ts";
import { cells, hexof, solid } from "./create.ts";
import type { TextSource } from "@kumu/slides-core/layout/scene-builder";
import type { TextParagraph } from "@kumu/core/scene";
import { deckFont, deckMark, isBlank, markValues, type Dict } from "@kumu/slides-core/theme";

export type Layer = "json" | "layout" | "google";
export type Rule = {
  layer: Layer;
  /** error は要修正。lint は 1 で終わる */
  severity: "error" | "warn";
  /** 規則の短い名前 */
  label?: string;
  /** 決まりの出どころの ID（slides-lint-001 など） */
  cite?: string;
  /** 字幅と行の高さの見積もりから出す（Google の画像で確定する） */
  estimate?: boolean;
};

/** 決まりの台帳。ID はこのリポジトリが持ち、一度出したら変えない（docs/lint.md）。 */
export const RULES = {
  "json/emoji": { layer: "json", severity: "error", label: "絵文字" },
  "json/long-dash": { layer: "json", severity: "error", label: "長いダッシュ" },
  "json/leftover": { layer: "json", severity: "error", label: "置き換え忘れ" },
  "json/stub-page": { layer: "json", severity: "error", label: "差し替えの仮ページ" },
  "json/empty-phrase": { layer: "json", severity: "warn", label: "空疎な言い回し" },
  "json/hype": { layer: "json", severity: "warn", label: "あおり" },
  "json/caps-label": { layer: "json", severity: "warn", label: "英語の大文字ラベル" },
  "json/ja-latin-space": { layer: "json", severity: "warn", label: "和欧間のスペース抜け" },
  "json/punct-space": { layer: "json", severity: "warn", label: "約物の前後のスペース" },
  "json/tbd": { layer: "json", severity: "warn", label: "要確認・TBD" },
  "json/confidential": { layer: "json", severity: "warn", label: "社外秘の表示" },
  "json/desu-masu": { layer: "json", severity: "warn", label: "スライドに です・ます" },
  "json/head-period": { layer: "json", severity: "error", label: "見出しの句点" },
  "json/head-polite": { layer: "json", severity: "error", label: "見出しが「ください・します」で終わる" },
  "json/head-claims": { layer: "json", severity: "warn", label: "言い切りの見出しが多い", cite: "deck-lint-023" },
  "json/bullet-period": { layer: "json", severity: "warn", label: "箇条書きの句点の混在" },
  "json/internal-source": { layer: "json", severity: "error", label: "社外向け資料に社外可でない出典", cite: "deck-content-033" },
  "json/unbacked-number": { layer: "json", severity: "warn", label: "事実台帳にない数字", cite: "deck-lint-026" },
  "json/missing-fact-source": { layer: "json", severity: "warn", label: "事実の出典がページにない", cite: "deck-content-033" },
  "json/weak-source": { layer: "json", severity: "warn", label: "製品事実の出典が弱い", cite: "deck-content-064" },
  "json/unverified-fact": { layer: "json", severity: "warn", label: "未確認の事実", cite: "deck-content-064" },
  "json/sourceless-fact": { layer: "json", severity: "warn", label: "出典のない事実", cite: "deck-content-064" },
  "json/stale-source": { layer: "json", severity: "warn", label: "古い出典", cite: "deck-content-064" },
  "json/no-source": { layer: "json", severity: "warn", label: "数字に出典の行がない" },
  "json/source-link": { layer: "json", severity: "warn", label: "出典の行にリンクがない", cite: "slides-lint-015" },
  "json/feed-link": { layer: "json", severity: "warn", label: "人の読むページでないリンク", cite: "deck-lint-029" },
  "json/open-bracket": { layer: "json", severity: "warn", label: "手の改行のあとの行頭に全角の開き括弧", cite: "slides-lint-007" },
  "json/number-unit": { layer: "json", severity: "warn", label: "大きな数字に単位がない", cite: "slides-lint-006" },
  "json/font": { layer: "json", severity: "error", label: `書体が ${FONT} でない` },
  "json/mono-ja": { layer: "json", severity: "error", label: `等幅の ${MONO_DEFAULT} に和文` },
  "json/no-cover": { layer: "json", severity: "warn", label: "1 枚目が表紙（濃紺の地）でない", cite: "slides-lint-018" },
  "json/no-divider": { layer: "json", severity: "warn", label: "12 枚を超えるのに章の扉がない", cite: "slides-lint-003" },
  "json/short-chapter": { layer: "json", severity: "warn", label: "扉のあとが 1 枚だけの章", cite: "slides-lint-003" },
  "json/body-chars": { layer: "json", severity: "warn", label: "話す資料の字数が多い" },
  "json/takeaway-repeat": { layer: "json", severity: "warn", label: "結論バンドが見出しの言い直し" },
  "json/takeaway-overuse": { layer: "json", severity: "warn", label: "結論バンドが多い" },
  "json/build": { layer: "json", severity: "warn" },
  "json/spec": { layer: "json", severity: "error" },
  "layout/min-size": { layer: "layout", severity: "warn", label: "11pt 未満の文字", cite: "slides-lint-001" },
  "layout/copyright-size": { layer: "layout", severity: "error", label: `${COPYRIGHT_PT}pt 未満の著作権フッター` },
  "layout/contrast": { layer: "layout", severity: "warn" },
  "layout/pad": { layer: "layout", severity: "warn", label: "塗りの箱の端と文字の間が 1 字分より狭い", cite: "slides-lint-014" },
  "layout/arrow-mid": { layer: "layout", severity: "warn", label: "横向きの矢印が、両側の箱の上下の中央にない", cite: "slides-lint-016" },
  "layout/axis-near": { layer: "layout", severity: "warn", label: "箱の列の間の矢印が、上か下の箱に近い", cite: "slides-lint-034" },
  "layout/text-over": { layer: "layout", severity: "warn", label: "文字が枠の下からはみ出し、下の文字に重なる見込み", cite: "slides-lint-025", estimate: true },
  "layout/body-lines": { layer: "layout", severity: "warn", label: "本文が 8 行を超える見込み", estimate: true },
  "layout/two-lines": { layer: "layout", severity: "warn", label: "見出しかリードが 2 行の見込み", estimate: true },
  "layout/orphan-line": { layer: "layout", severity: "warn", label: "最終行が 1〜2 字", estimate: true },
  "layout/mid-gap": { layer: "layout", severity: "warn", label: "本文の中ほどに大きな空き" },
  "layout/accent-overuse": { layer: "layout", severity: "warn", label: "強調色の使いすぎ" },
  "layout/monotone-pages": { layer: "layout", severity: "warn", label: "同じ構成のページの連続" },
  "layout/text-overflow": { layer: "layout", severity: "warn", estimate: true },
  "layout/off-page": { layer: "layout", severity: "warn" },
  "layout/render": { layer: "layout", severity: "warn" },
  "layout/font-missing": { layer: "layout", severity: "warn" },
  "layout/width-drift": { layer: "layout", severity: "warn" },
  "layout/wrap-unverified": { layer: "layout", severity: "warn", label: "Google に渡した改行で、行がそろうと確かめていない" },
  "layout/text-on-image": { layer: "layout", severity: "warn" },
  "google/added-page": { layer: "google", severity: "warn" },
  "google/added-element": { layer: "google", severity: "warn" },
  "google/edited-text": { layer: "google", severity: "warn" },
  "google/placeholder": { layer: "google", severity: "warn" },
  "google/layout": { layer: "google", severity: "warn" },
  "google/theme-mark": { layer: "google", severity: "warn" },
} as const satisfies Record<string, Rule>;
export type RuleId = keyof typeof RULES;

export type Diagnostic = {
  rule: RuleId;
  layer: Layer;
  severity: "error" | "warn";
  /** ページの番号（1 から）。デッキ全体の指摘は 0 */
  page: number;
  /** 何が問題か・引用・JSON での直し方（ページの番号は page に持つので書かない） */
  message: string;
  objectId?: string;
  /** Google の要素に対応した、手元の要素とページ（Google の ID・ページ番号は上に保つ） */
  sourceObjectId?: string;
  sourcePage?: number;
  /** 元の JSON の場所（loadDeck の deck が分かるとき） */
  where?: string;
  /** where を JSON Pointer にしたもの（compileDeck・html）。file はページを書いたファイル（値で渡した JSON ならない） */
  path?: string;
  file?: string;
  /** 構造化ソース位置（ファイル・JSON Pointer・Composer 展開チェーン） */
  origin?: SourceOrigin;
  estimate?: boolean;
};

export type LintOptions = {
  referenceMeta?: DeckReferenceMeta;
  external?: boolean;
  today?: string;
  /** デッキのテーマに copyright がないときの著作権表示（組むときの --copyright） */
  copyright?: string;
  /** 行を決める書体の字幅（描くときと同じもの）。なければ字幅の見積もり */
  metrics?: Metrics[];
  /** p が Google のデッキなら、同じ JSON から組んだ手元のデッキと、そのページの ID → build が付ける中身のハッシュ（pagesOf の 2 つ目）。
   * google の層をかけ、同じハッシュのページで画面で直した文字を見つける。pageNames は BuiltDeck.pageNames（ファイル名 → ページ ID）で、渡した場合は保存済みのファイル名キーも照合する。省略時は一意のハッシュだけで照合する */
  local?: { deck: Dict; hashes: Record<string, string>; pageNames?: Record<string, string> };
  /** 組むときの警告（BuiltDeck.warningSources）。where は部品の場所 */
  warnings?: { page: number; message: string; where: string | null; origin?: SourceOrigin }[];
  /** 手元のページの ID → 版面の名前（BuiltDeck.pageLayouts）。Google のデッキは local で対応づけた手元のページで引く。なければ page の版面 */
  pageLayouts?: Record<string, string>;
  /** 組んだときの版面とフッター（BuiltDeck.layoutDefs）。なければデッキのテーマの目印の値、それもなければ組み込みの値 */
  layoutDefs?: LayoutDefs;
  /** code の本文の図形の ID（BuiltDeck.codeIds）。Google のデッキは local で対応づけた手元のページで引く。なければ書体が全部等幅の枠をコードとみなす */
  codeIds?: string[];
  /** 元の部品の場所（BuiltDeck.specLocs）。外見だけで本文と結論バンドを取り違えないために使う */
  specLocs?: Record<string, string>;
  /** 自動改行前の段落と、その後にエンコードした比較元。現在の文字・書式・幅が一致するときだけ使う */
  textSource?: { deck: Dict; paragraphs: ReadonlyMap<string, TextSource> };
};

// ---- 表記の決まり（kumu-core/textlint。Docs と同じもの） ----
const TEXT_RULES = CORE_RULES.filter((r) => r.hard).map((r): [RuleId, RegExp] => [`json/${r.id}` as RuleId, r.rx]);
const WARN_RULES: [RuleId, RegExp][] = [...CORE_RULES.filter((r) => !r.hard).map((r): [RuleId, RegExp] => [`json/${r.id}` as RuleId, r.rx]),
  ["json/desu-masu", /(です|ます|でした|ました|ません|ください)(。|$|」)/u]];
/** 表記の決まりの指摘の文: [何が問題か, 直し方]。引用（「…」）の前に「」を書かない */
const SAY: Partial<Record<RuleId, [string, string]>> = {
  "json/emoji": ["絵文字がある", "言葉にするか、icon の部品を使う"],
  "json/long-dash": ["長いダッシュ（— ―）がある", "読点・コロン・括弧で書き換える"],
  "json/leftover": ["置き換え忘れ（TODO・XXX・〇〇 など）がある", "中身を書くか、消す"],
  "json/stub-page": ["差し替えの仮ページの印（差し替え：）がある", "中身を書いたページに替える"],
  "json/empty-phrase": ["中身のない言い回し", "何がどう変わるかを具体的に書く"],
  "json/hype": ["あおる言い回し", "事実と数字で書く"],
  "json/caps-label": ["英語の大文字だけのラベル", "日本語の言葉にするか、英語なら先頭だけ大文字にする"],
  "json/ja-latin-space": ["和文と英数字の間にスペースがない", "間に半角スペースを入れる"],
  "json/punct-space": ["約物（、。括弧）の前後にスペースがある", "スペースを消す"],
  "json/tbd": ["要確認・TBD が残っている", "確かめて書き直す"],
  "json/confidential": ["社外秘の表示がある", "社内向けなら意図どおり。顧客向けなら外す"],
  "json/desu-masu": ["スライドの文が です・ます", "言い切りの形にする（speakerNotes はどちらでもよい）"],
};
const say = (k: RuleId, quote: string): string => `${SAY[k]![0]}${quote}。${SAY[k]![1]}`;
const CONFIDENTIAL = WARN_RULES.find(([k]) => k === "json/confidential")![1];
const CLAIM_END = /[るうくすつむぶぐただい]$/u;
/** ページの右上の札のグループの ID（Deck が <ページの ID>_b1・_b2… を付ける） */
const BADGE_ID = /_b\d+$/;
// 前の版の kumu は、デッキの name の末尾の機密区分（｜Internal Only・｜Confidential）を著作権表示に付けていた。その版で組んだデッキのフッターも読む
const COPYRIGHT_FOOTER = /^©\s*\p{Nd}{4}\s+.+?\s+All rights reserved\.(?:\s*｜\s*(?:Internal Only|Confidential))?\s*$/iu;
const SOURCE_HEAD = /^(出典|Sources?)[：:]/iu;
const SOURCE_IN = new RegExp(`(?<!${W_CHAR})Sources?\\s*[：:]`, "iu");

const MIN_PT = 11, FIG_MIN_PT = MIN_PT - 2, BIG_NUM_PT = 28, DIVIDER_MIN = 12, CLAIM_MAX = 3;
const BODY_CHARS_MAX = 300, TAKEAWAY_MIN_PAGES = 6, TAKEAWAY_MAX_RATIO = 0.7;
const MID_GAP_MAX = 1.5 * EMU, ACCENT_MAX = 3, MONOTONE_CARDS = 3, MONOTONE_OTHER = 4;
const ORPHAN_BUILD_WARN = /^折り返した最終行が 2 字以下の見込み「([^」]+)」/u;
const THIN = 0.05 * EMU, AXIS_GAP = 0.2 * EMU;
const PAGE_W = 12192000, PAGE_H = 6858000;

const cut = (s: string, n: number): string => codePoints(s).slice(0, n).join("");
/** 不透明度 a の色 top を、色 under の上に重ねた色（sRGB の成分ごと。Slides と SVG と同じ） */
const blend = (top: string, under: string, a: number): string =>
  [0, 2, 4].map((i) => roundHalfEven(a * parseInt(top.slice(i, i + 2), 16) + (1 - a) * parseInt(under.slice(i, i + 2), 16)).toString(16).toUpperCase().padStart(2, "0")).join("");
const f2 = (v: number): string => v.toFixed(2);
const size = (st: Dict): number | undefined => st.fontSize?.magnitude;
type Box = number[];

function schemeOf(p: Dict, mid: string | undefined): Record<string, string> {
  const m = (p.masters ?? []).find((m: Dict) => m.objectId === mid) ?? (p.masters ?? [{}])[0] ?? {};
  return Object.fromEntries((m.pageProperties?.colorScheme?.colors ?? []).map((c: Dict) => [c.type, hexof({ rgbColor: c.color }, {})]));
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
  return "themeColor" in c ? c.themeColor === "DARK1" : (hexof(c, scheme) ?? "FFFFFF") === (scheme.DARK1 ?? "1B3139");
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

const shapeText = (e: Dict): string => strip(paras(e.shape?.text).map(ptext).join(""));
const hasText = (e: Dict): boolean => !!e.shape && shapeText(e) !== "";
const isMono = (sh: Dict, mono: string): boolean => {
  const rs = paras(sh.text).flatMap((x) => x[1]).filter(([c]) => strip(c));
  return rs.length > 0 && rs.every(([, st]) => st.fontFamily === mono);
};
const centerIn = (b: Box, box: Box): boolean => {
  const cx = b[0]! + b[2]! / 2, cy = b[1]! + b[3]! / 2;
  return box[0]! <= cx && cx <= box[0]! + box[2]! && box[1]! <= cy && cy <= box[1]! + box[3]!;
};

// Google に \v を渡して行がそろうと確かめた書体（parity・samples・corpus・fit と、正の kern の見本。docs/rendering.md の「Google に改行を渡す」）
const VERIFIED = new Set([FONT, MONO_DEFAULT]);

type TableCell = { r: number; c: number; rs: number; cs: number; cell: Dict; w: number };
/** 表の列の幅（pt）と、結合で覆われたものを除いたセル（w は字に使える幅 pt。結合したセルは列の幅の和） */
function tableCells(e: Dict): { cw: number[]; cells: TableCell[] } {
  const t = e.table, tw = pt(e.size?.width) || 300;
  const nc: number = t.columns ?? t.tableColumns?.length ?? 0;
  const cw = Array.from({ length: nc }, (_, j) => pt(t.tableColumns?.[j]?.columnWidth) || tw / nc);
  const cells: TableCell[] = [], covered = new Set<string>();
  (t.tableRows ?? []).forEach((row: Dict, r0: number) => (row.tableCells ?? []).forEach((cell: Dict, c0: number) => {
    const r = cell.location?.rowIndex ?? r0, c = cell.location?.columnIndex ?? c0;
    if (covered.has(`${r},${c}`)) return;
    const rs = cell.rowSpan ?? 1, cs = cell.columnSpan ?? 1;
    for (let i = r; i < r + rs; i++) for (let j = c; j < c + cs; j++) if (i !== r || j !== c) covered.add(`${i},${j}`);
    cells.push({ r, c, rs, cs, cell, w: cw.slice(c, c + cs).reduce((a, b) => a + b, 0) - 2 * CELL_X });
  }));
  return { cw, cells };
}

/** 1 回の lint で使う、scene の行（字幅は書体のファイルか見積もり） */
class Lines {
  faces: Faces;
  measured: boolean;
  defaultFont: string;
  constructor(metrics: Metrics[], textMetrics: TextMetrics, defaultFont: string) { this.faces = new Faces(metrics, undefined, textMetrics); this.measured = metrics.length > 0; this.defaultFont = defaultFont; }
  /** 図形の文字の行の数と高さ（EMU）。大きさの分からない字（プレースホルダーの継承）があれば null */
  of(sh: Dict, width: number): { n: number; h: number } | null {
    const ps = paras(sh.text);
    if (!ps.length || ps.some((x) => x[1].some(([c, st]) => c && size(st) === undefined))) return null;
    const avail = shapeTextFrame(sh.shapeType, { x: 0, y: 0, w: width / 12700, h: 0 }).w;
    if (avail <= 0) return null;
    const { lines, height } = layoutParagraphs(this.faces, toTextParagraphs(sh.text, { defaultFont: this.defaultFont }), avail);
    return { n: lines.length, h: (height / 72) * EMU };
  }
  /** Google と行がそろうと確かめていない形の理由。なければ null。
   * avail は字に使える幅（pt）。cell は表のセル（共通の描画経路と同じ行にする）。
   * 確かめたのは、Noto Sans JP と Cascadia Mono の書体のファイルで測り、行の字がすべて書式の書体にあり、切れる所のない 1 字だけで枠より広い行がないもの */
  unverified(text: Dict | undefined, avail: number, cell = false): string | null {
    if (!this.measured || !text) return null;
    const paras = toTextParagraphs(text, { defaultFont: this.defaultFont });
    for (const p of paras) for (const r of p.runs) {
      const fam = r.fontFamily, wt = runWeight(r);
      const groups: { text: string; family: string; weight: number }[] = [];
      for (const c of codePoints(r.text)) {
        const [family, , weight] = this.faces.glyph(c, fam, wt);
        const last = groups.at(-1);
        if (last && last.family === family && last.weight === weight) last.text += c;
        else groups.push({ text: c, family, weight });
      }
      for (const q of groups) {
        if (!q.text.trim()) continue;
        if (q.family !== fam) return `「${cut(q.text, 10)}」を ${fam} にない字としてほかの書体（${q.family}）で描く`;
        const missing = codePoints(q.text).find((c) => /\S/u.test(c) && !this.faces.has(c, q.family, q.weight));
        if (missing) return `字「${missing}」を ${q.family} の書体のファイルで測れず、字幅を見積もっている`;
        if (!VERIFIED.has(q.family)) return `書体 ${q.family} の行を Google で確かめていない`;
      }
    }
    const { lines } = layoutParagraphs(this.faces, paras, avail, cell);
    const wide = lines.find((l) => l.w > avail + 0.01);
    return wide ? `切れる所のない「${cut(wide.pieces.map((q) => q.text).join(""), 10)}」が枠より広い` : null;
  }
  /** 文字の下端の見込み（EMU）。上下の中央・下のそろえも見る */
  bottom(sh: Dict, b: Box): number | null {
    const t = this.of(sh, b[2]!);
    if (!t) return null;
    const a = sh.shapeProperties?.contentAlignment;
    const f = shapeTextFrame(sh.shapeType, { x: b[0]! / 12700, y: b[1]! / 12700, w: b[2]! / 12700, h: b[3]! / 12700 });
    const y = f.y * 12700, h = f.h * 12700;
    return a === "MIDDLE" ? y + (h + t.h) / 2 : a === "BOTTOM" ? y + h : y + t.h;
  }
  /** 文字と折り返しの書式を比べる。Google が分けた run や色の違いは行の切れ目に影響しない */
  sameText(a: Dict | undefined, b: Dict | undefined): boolean {
    const key = (text: Dict | undefined) => toTextParagraphs(text, { defaultFont: this.defaultFont }).map((p) => [
      p.align, p.lineSpacing, p.spaceAbove ?? 0, p.spaceBelow ?? 0, !!p.bullet, p.indentStart ?? 0, p.indentFirstLine ?? 0,
      p.runs.flatMap((r) => codePoints(r.text).map((c) => [c, r.fontFamily, r.fontSize, !!r.bold, !!r.italic, r.baselineOffset ?? ""])),
    ]);
    return JSON.stringify(key(a)) === JSON.stringify(key(b));
  }
  /** 自動で折り返した最終行が 1〜2 字の段落。現在の行を保ち、元段落は手動改行の由来だけに使う */
  orphans(text: Dict | undefined, avail: number, cell = false, source?: readonly TextParagraph[]): { para: string; last: string; len: number }[] {
    if (!text || avail <= 0) return [];
    const ps = paras(text);
    if (!ps.length || ps.some((x) => x[1].some(([c, st]) => c && size(st) === undefined))) return [];
    const paragraphs = toTextParagraphs(text, { defaultFont: this.defaultFont });
    const { lines } = layoutParagraphs(this.faces, paragraphs, avail, cell);
    const byPara = new Map<number, typeof lines>();
    for (const ln of lines) {
      const list = byPara.get(ln.paraIndex) ?? [];
      list.push(ln);
      byPara.set(ln.paraIndex, list);
    }
    const out: { para: string; last: string; len: number }[] = [];
    for (const [pi, plines] of byPara) {
      if (plines.length < 2) continue;
      const last = plines.at(-1)!;
      const ltxt = strip(last.pieces.map((q) => q.text).join(""));
      const len = codePoints(ltxt).length;
      if (len < 1 || len > 2) continue;
      let automatic = last.soft;
      if (!automatic && source?.[pi]) {
        const current = paragraphs[pi]!.runs.map((r) => r.text).join("");
        const authored = source[pi]!.runs.map((r) => r.text).join("");
        // pieces.at は段落内の UTF-16 位置。挿入された改行を除く同じ文字位置で、手動改行の有無を照合する。
        const start = last.pieces[0]!.at;
        const offset = codePoints(current.slice(0, start).replaceAll("\v", "")).length;
        let at = 0, manual = false;
        for (const c of codePoints(authored)) {
          if (c === "\v") { if (at === offset) manual = true; }
          else at++;
        }
        automatic = current[start - 1] === "\v" && !manual && current.replaceAll("\v", "") === authored.replaceAll("\v", "");
      }
      if (automatic) {
        const para = strip(plines.flatMap((l) => l.pieces.map((q) => q.text)).join(""));
        out.push({ para, last: ltxt, len });
      }
    }
    return out;
  }
}

/** 記号と空白を除いた文字 2-gram の Jaccard 係数（結論バンドが見出しの言い直しかを見る） */
function textSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const cs = codePoints(s.replace(/[\s、。，．・！？!?（）()「」『』\[\]【】\-—―:：/／]/gu, "").toLowerCase());
    const set = new Set<string>();
    for (let i = 0; i + 1 < cs.length; i++) set.add(cs[i]! + cs[i + 1]!);
    return { len: cs.length, set };
  };
  const A = grams(a), B = grams(b);
  if (A.len < 6 || B.len < 6 || !A.set.size || !B.set.size) return 0;
  let inter = 0;
  for (const x of A.set) if (B.set.has(x)) inter++;
  return inter / (A.set.size + B.set.size - inter);
}

/** 垂直区間 [y0, y1] を統合し、隣接する区間どうしの最大の空き [gap, y1, y2] を返す */
function maxMidGap(intervals: [number, number][]): [number, number, number] | null {
  if (intervals.length < 2) return null;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [sorted[0]!];
  for (const [a, b] of sorted.slice(1)) {
    const last = merged.at(-1)!;
    if (a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  let best: [number, number, number] | null = null;
  for (let i = 1; i < merged.length; i++) {
    const gap = merged[i]![0] - merged[i - 1]![1];
    if (!best || gap > best[0]) best = [gap, merged[i - 1]![1], merged[i]![0]];
  }
  return best;
}

/** spotlight ページか（穴の空いた半透明の黒の覆いがある。全面 1 枚の背景オーバーレイとは区別する） */
function isSpotlightPage(els: [Dict, Box][], scheme: Record<string, string>, pageW: number, pageH: number): boolean {
  let area = 0;
  for (const [e, b] of els) {
    if (e.shape?.shapeType !== "RECTANGLE" || hasText(e)) continue;
    const sf = e.shape.shapeProperties?.shapeBackgroundFill?.solidFill;
    if (!sf || (sf.alpha ?? 1) >= 1) continue;
    if (hexof(sf.color, scheme) !== "000000") continue;
    if (b[2]! >= pageW - 0.1 * EMU && b[3]! >= pageH - 0.1 * EMU) continue;
    area += b[2]! * b[3]!;
  }
  return area >= pageW * pageH * 0.2;
}

/** 本文の描画構造が一致するページを比べる。内容は除き、全要素の位置と大きさを保つ */
function pageSignature(
  els: [Dict, Box][],
  parts: Set<string>,
  scheme: Record<string, string>,
  bodyBox: [number, number, number, number],
  takeawayBox: Box | null,
  pageElements: Dict[],
): string | null {
  const unsupported = (es: Dict[]): boolean => es.some((e) => {
    const t = e.transform;
    return t && (t.shearX || t.shearY || t.scaleX < 0 || t.scaleY < 0)
      || e.elementGroup && unsupported(e.elementGroup.children ?? []);
  });
  if (unsupported(pageElements)) return null;
  const [bx0, by0, bx1, by1] = bodyBox;
  const structure: string[] = [];
  let largeBox = false;
  for (const [e, b] of els) {
    if (parts.has(e.objectId) || b[0]! + b[2]! <= bx0 || b[0]! >= bx1 || b[1]! < by0 - 0.1 * EMU || b[1]! >= by1
      || takeawayBox && centerIn(b, takeawayBox)) continue;
    if (!b.every(Number.isFinite)) return null;
    const text = shapeText(e);
    if (text && SOURCE_HEAD.test(text)) continue;
    let kind: unknown;
    if (e.table) kind = ["table", e.table.columns, e.table.tableRows?.length];
    else if (e.image) kind = "image";
    else if (e.line) kind = ["line", e.line.lineProperties?.startArrow, e.line.lineProperties?.endArrow];
    else if (e.shape) {
      const fill = solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme);
      const outline = hexof(e.shape.shapeProperties?.outline?.outlineFill?.solidFill?.color, scheme);
      if (!text && !fill && !outline) continue;
      const ps = paras(e.shape.text);
      kind = [e.shape.shapeType, !!text, !!fill, !!outline,
        (e.shape.text?.textElements ?? []).filter((t: Dict) => t.paragraphMarker?.bullet).length,
        [...new Set(ps.flatMap((p) => p[1].filter(([c]) => strip(c)).map(([, st]) => size(st))))].sort()];
      if ((fill || outline) && b[2]! >= 1.5 * EMU && b[3]! >= 0.6 * EMU) largeBox = true;
    } else return null;
    structure.push(JSON.stringify([kind, b]));
  }
  return structure.length ? `${largeBox ? "cards:" : "body:"}${JSON.stringify(structure.sort())}` : null;
}

/** 2 つの箱をつなぐ横の線の高さが、どちらかの箱の上下の中央からずれている */
function offCenterArrows(lines: Box[], boxes: Box[]): string[] {
  const pairs = new Map<string, [number, number][]>(), gap = 0.3 * EMU, tol = 0.02 * EMU;
  for (const [x, y, w, h] of lines as [number, number, number, number][]) {
    if (h > 0) continue;
    const inside = boxes.filter((b) => b[1]! < y && y < b[1]! + b[3]!);
    const left = inside.filter((b) => 0 <= x - (b[0]! + b[2]!) && x - (b[0]! + b[2]!) <= gap);
    const right = inside.filter((b) => 0 <= b[0]! - (x + w) && b[0]! - (x + w) <= gap);
    if (left.length && right.length) {
      const k = JSON.stringify([left[0], right[0]]);
      pairs.set(k, [...(pairs.get(k) ?? []), [Math.max(...[left[0]!, right[0]!].map((b) => Math.abs(y - (b[1]! + b[3]! / 2)))), y]]);
    }
  }
  return [...pairs.values()].filter((ys) => ys.length === 1).flat().filter(([d]) => d > tol).map(([d, y]) => `${f2(d / EMU)} in ずれている（y=${f2(y / EMU)} in）`);
}

/** 箱の列の間を通る長い横の矢印が、上か下の箱に近い */
function axisNear(arrows: Box[], boxes: Box[]): string[] {
  const out: string[] = [];
  for (const [x, y, w, h] of arrows as [number, number, number, number][]) {
    if (h || w < 2 * EMU) continue;
    const near = (b: Box) => Math.min(x + w, b[0]! + b[2]!) - Math.max(x, b[0]!) >= b[2]! / 2;
    const above = boxes.filter((b) => near(b) && b[1]! + b[3]! <= y).map((b) => y - (b[1]! + b[3]!));
    const below = boxes.filter((b) => near(b) && b[1]! >= y).map((b) => b[1]! - y);
    if (!above.length || !below.length) continue;
    const g = Math.min(Math.min(...above), Math.min(...below));
    if (0.01 * EMU < g && g < AXIS_GAP)
      out.push(`y=${f2(y / EMU)} in で、上の箱から ${f2(Math.min(...above) / EMU)} in・下の箱から ${f2(Math.min(...below) / EMU)} in。上下の箱の真ん中に引く`);
  }
  return out;
}

/** 塗りの箱に左か右に寄せた文字と、箱の端の間が 1 字分より狭い */
function tightPad(sh: Dict, b: Box, box: Box | null): string | null {
  const ps = paras(sh.text).filter((x) => strip(ptext(x)));
  const al = (ps[0]?.[0].alignment as string | undefined) ?? "START";
  if (!box || !ps.length || !["START", "END"].includes(al)) return null;
  let sz = Math.min(...ps.flatMap((x) => x[1].filter(([c]) => strip(c)).map(([, st]) => size(st) || 99)));
  if (sz === 99 || !Number.isFinite(sz)) sz = 0;
  const gap = al === "START" ? b[0]! + INSET * EMU - box[0]! : box[0]! + box[2]! - (b[0]! + b[2]! - INSET * EMU);
  const need = (sz / 72) * EMU;
  return sz && 0 <= gap && gap < need - 0.01 * EMU ? `${f2(gap / EMU)} in（${sz}pt の 1 字は ${f2(need / EMU)} in）「${cut(ptext(ps[0]!), 20)}」` : null;
}

/** p（presentations.get の形）を点検する。 */
export const lint = async (p: Dict, o: LintOptions = {}): Promise<Diagnostic[]> => lintIn(p, o);

function lintIn(p: Dict, o: LintOptions): Diagnostic[] {
  const out: Diagnostic[] = [];
  const matched = o.local ? localPages(p, o.local) : new Map<number, [Dict, number]>();
  const hit = (rule: RuleId, page: number, message: string, objectId?: string) => {
    const r: Rule = RULES[rule];
    out.push({ rule, layer: r.layer, severity: r.severity, page, message, ...(objectId ? { objectId } : {}), ...(r.estimate ? { estimate: true } : {}) });
  };
  for (const w of o.warnings ?? []) {
    const sourcePage = w.page;
    // 保存先の順序・複製を反映し、対応先のない警告には別ページの番号を借りない。
    const targets = o.local && sourcePage
      ? [...matched].filter(([, [, source]]) => source === sourcePage).map(([page]) => page) : [sourcePage];
    for (const page of targets.length ? targets : [0]) {
      hit("json/build", page, w.message);
      if (w.origin) out.at(-1)!.origin = w.origin;
      if (w.where) out.at(-1)!.where = w.where;
      if (o.local && sourcePage) out.at(-1)!.sourcePage = sourcePage;
    }
  }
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
  const L = new Lines(o.metrics ?? [], createTextMetrics(font, mono), font);
  const codeIds = new Set(o.codeIds ?? []);
  const accentSoft = typeof t.ACCENT_SOFT === "string" && t.ACCENT_SOFT.trim() ? t.ACCENT_SOFT.trim().toUpperCase() : ACCENT_SOFT;
  const dark: boolean[] = [], claims: number[] = [], footSecret: number[] = [], badgeSecret: number[] = [];
  const takeawayPages: number[] = [], pageSigs: [number, string | null][] = [];
  let bodyPageCount = 0;
  const pageW = p.pageSize ? mag(p.pageSize.width) : PAGE_W, pageH = p.pageSize ? mag(p.pageSize.height) : PAGE_H;

  (p.slides ?? []).forEach((s: Dict, k: number) => {
    const i = k + 1;
    const reference = o.referenceMeta?.[matched.get(i)?.[0].objectId ?? s.objectId];
    const referenceText: string[] = [];
    const selected = layoutOf(s, k), lay = selected.extends === "page" ? selected : defs!.pageLayouts.page ?? BUILTIN.page!;
    const BODY_TOP = lay.body!.y * EMU, BODY_BOTTOM = lay.body!.bottom * EMU, LEAD_Y = snap(lay.title.y + LEAD_AT);
    const BODY_X = lay.body!.x * EMU, BODY_W = lay.body!.w * EMU;
    const TITLE_Y = snap(selected.title.y + (selected.extends === "cover" ? COVER_TITLE_GAP : selected.extends === "section" ? SECTION_TITLE_GAP : TITLE_GAP));
    const scheme = schemeOf(p, s.slideProperties?.masterObjectId);
    const bg = hexof(pageFill(p, s, scheme), scheme) ?? "FFFFFF";
    dark.push(selected.extends !== "page" || isDark(p, s, scheme)); // 表紙・扉のパターンの地は明るいこともあるので、版面の系統を先に見る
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
    const sourceIds = new Set(reference?.sourceIds ?? []);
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
    const shapes: [Box, string | null, string | null, number][] = [], lines: Box[] = [], arrows: Box[] = [], boxes: Box[] = [];
    const pairs = new Map<string, [string, string, number, string[]]>();
    let best: [number, Dict | null, Box | null] = [0, null, null], top: [number, Dict | null, Box | null] = [0, null, null], hasSrc = false;
    const nums: [string, string | undefined][] = []; // 文と、その図形の ID（場所を図形から引く）
    for (const [e, b] of els) {
      const sh: Dict = e.shape ?? {};
      if (parts.has(e.objectId)) continue;
      if (e.line || (sh.shapeType === "RECTANGLE" && !sh.text && Math.min(b[2]!, b[3]!) < THIN)) {
        lines.push([b[0]!, b[1]!, b[2]! >= THIN ? b[2]! : 0, b[3]! >= THIN ? b[3]! : 0]);
        const lp = e.line?.lineProperties ?? {};
        if (!((lp.startArrow ?? "NONE") === "NONE" && (lp.endArrow ?? "NONE") === "NONE") && e.line) arrows.push(lines.at(-1)!);
        continue;
      }
      if (!e.shape && !e.table) { // 画像など。上に重ねた文字の地は分からない
        shapes.push([b, "IMAGE", null, 1]);
        continue;
      }
      const texts = cells(e, scheme);
      const own = e.shape ? texts[0]![1] : null;
      if (e.shape && ["RECTANGLE", "ROUND_RECTANGLE"].includes(sh.shapeType) && b[3]! > 0) boxes.push(b);
      const cx = b[0]! + b[2]! / 2, cy = b[1]! + b[3]! / 2;
      let under: string | null = bg, ub: Box | null = null, uid: string | null = null;
      let onImage: [string, string] | null = null; // 画像の上なら、黒と白の画像に半透明の塗りを重ねた地の 2 色
      for (const [ob, of, oi, alpha] of shapes) // 下に重なっている最後の塗り
        if (of && ob[0]! <= cx && cx <= ob[0]! + ob[2]! && ob[1]! <= cy && cy <= ob[1]! + ob[3]!) {
          if (of === "IMAGE") [under, ub, uid, onImage] = [null, null, null, ["000000", "FFFFFF"]];
          else if (onImage && alpha < 1) onImage = [blend(of, onImage[0], alpha), blend(of, onImage[1], alpha)];
          else [under, ub, uid, onImage] = [of, ob, oi, null];
        }
      let warnedImage = false;
      const up = ups.get(e.objectId);
      const badge = isBadgeEl(e); // compileDeck は ID を振り直すが、元の場所は残す
      const framed = !!(up?.length && uid && (ups.get(uid) ?? []).includes(up.at(-1)!)); // 下の塗りと同じグループの文字（角丸の札）
      const footer = isFooterEl(e, b);
      if (e.shape && !footer && !reuse) {
        const m = tightPad(e.shape, b, own ? b : (outer(uid) ?? ub));
        if (m) hit("layout/pad", i, `塗りの箱の端と文字の間が 1 字分より狭い: ${m}。padding を広げるか、言葉を削る`, e.objectId);
      }
      if (e.shape) {
        const ps = paras(sh.text);
        if (!isMono(sh, mono) && ps.some((x) => SOURCE_HEAD.test(strip(ptext(x)))) && !ps.some((x) => x[1].some(([, st]) => "link" in st)))
          hit("json/source-link", i, `出典にリンクがない「${cut(shapeText(e), 30)}」。この出典を [名前](URL) でリンクにするか、本文から外してページの source にリンク付きで移す`, e.objectId);
      }
      const urls = new Set(texts.flatMap(([text]) => paras(text).flatMap((x) => x[1].filter(([, st]) => "link" in st).map(([, st]) => String((st.link as Dict).url ?? "")))));
      for (const u of urls) if (FEED.test(u)) hit("json/feed-link", i, `人の読むページでないリンク（RSS・Atom など）${cut(u, 80)}。フィードやデータでなく、人の読むページにつなぐ`, e.objectId);
      for (const [text, f] of texts) {
        const items = paras(text).filter((x) => x[0].bullet && strip(ptext(x))).map((x) => strip(ptext(x)));
        if (new Set(items.map((x) => x.endsWith("。"))).size > 1) hit("json/bullet-period", i, `箇条書きの句点がそろっていない「${cut(items[0]!, 20)}」から ${items.length} 項目。文なら全部に「。」、語なら全部なし`, e.objectId);
        for (const para of paras(text)) {
          const pt = ptext(para), st0 = strip(pt);
          if (!st0) continue;
          const copyrightFooter = footer && (COPYRIGHT_FOOTER.test(st0) || crights.has(st0.replace(CLASSIFICATION, "")));
          if (footer && CONFIDENTIAL.test(pt)) footSecret.push(i);
          if (badge && CONFIDENTIAL.test(pt) && badgeSecret.at(-1) !== i) badgeSecret.push(i);
          const monoPara = para[1].filter(([c]) => strip(c)).every(([, st]) => st.fontFamily === mono);
          if (!copyrightFooter)
            for (const rule of [...TEXT_RULES, ...WARN_RULES].filter(([k]) => !((footer || badge) && k === "json/confidential") && !(monoPara && k === "json/caps-label"))) {
              // 和欧の隣接だけは改行を境目にする。他の規則では改行を空白とみなさない。
              const t = rule[0] === "json/ja-latin-space" ? para[1].map(([c]) => c).join("").replaceAll("\v", " ") : pt;
              for (const [k, m] of scan(t, [rule])) hit(k, i, say(k, m), e.objectId);
            }
          const raw = para[1].filter(([, st]) => st.fontFamily !== mono).map(([c]) => c).join("");
          const ob = /\v\s*[（「『]/u.exec(raw);
          if (ob) {
            const a = codePoints(raw.slice(0, ob.index)).length, z = a + codePoints(ob[0]).length, rc = codePoints(raw);
            hit("json/open-bracket", i, `<br> のすぐ後の行頭に全角の開き括弧「${rc.slice(Math.max(0, a - 12), z + 12).join("").replaceAll("\v", "⏎")}」。括弧の前で改行せず、括弧の後か句読点で改行する`, e.objectId);
          }
          if (!dark.at(-1) && /^[\p{Nd}.,]+$/u.test(st0) && Math.max(...para[1].map(([, st]) => size(st) ?? 0)) >= BIG_NUM_PT)
            hit("json/number-unit", i, `大きな数字に単位がない「${st0}」。単位と何の数かを数字と同じ枠に書く（stat なら unit と caption。例: 16 モデル）`, e.objectId);
          if (!footer && !monoPara && !sources.has(e)) referenceText.push(pt);
          if (pt.includes("出典") || SOURCE_IN.test(pt)) hasSrc = true;
          else if (!footer && !monoPara && NUM.test(pt)) nums.push([pt, e.objectId]);
          for (const [c, st] of para[1]) {
            const txt = strip(c), sz = size(st);
            if (!txt) continue;
            if (st.fontFamily === mono) {
              if (/[^\x00-\x7e]/u.test(txt)) hit("json/mono-ja", i, `等幅の書体（${mono}）に和文がある「${cut(txt, 20)}」。和文は code・mono の外に書く`, e.objectId);
            } else if (st.fontFamily !== undefined && st.fontFamily !== font)
              hit("json/font", i, `書体 ${st.fontFamily} がデッキの書体（${font}）でない「${cut(txt, 20)}」。書体はテーマが決める。画面で替えた書体を戻す`, e.objectId);
            if (sz === undefined) continue; // プレースホルダーから継承（ページ番号など）
            const minimum = copyrightFooter ? COPYRIGHT_PT : e.shape && (f || framed) ? FIG_MIN_PT : MIN_PT;
            if (sz < minimum && !reuse)
              hit(copyrightFooter ? "layout/copyright-size" : "layout/min-size", i, copyrightFooter
                ? `著作権表示が ${sz}pt（${COPYRIGHT_PT}pt 以上）「${cut(txt, 20)}」。build は ${COPYRIGHT_PT}pt で組むので、画面で縮めた大きさを戻す`
                : `${minimum}pt 未満の文字（${sz}pt）「${cut(txt, 20)}」。fontSize を ${minimum} 以上にし、入らなければ言葉を削る`, e.objectId);
            const col = hexof(st.foregroundColor as Dict, scheme);
            let ground = f ?? under;
            if (col && !ground && onImage) { // 画像の色によらず読めるかを、とりうる地の輝度の範囲で見る
              const [lo, hi] = [lum(onImage[0]), lum(onImage[1])], l = lum(col);
              if (l >= lo && l <= hi) {
                if (!warnedImage) hit("layout/text-on-image", i, `画像の上の文字が、画像の色によっては読めない「${cut(shapeText(e), 20)}」。読めるかを画像で確かめる（background の overlay の opacity を上げると、確かめずに済む）`, e.objectId);
                warnedImage = true;
              } else ground = l > hi ? onImage[1] : onImage[0];
            }
            if (col && ground) {
              // ACCENT の地の太字は、番号の丸と札が markInk で白にする組なので、大きな文字と同じ 3:1 で見る
              const need = sz >= 18 || (sz >= 11 && st.bold) || (st.bold && ground === scheme.HYPERLINK) ? 3 : 4.5, key = `${col}/${ground}/${need}`;
              const v = pairs.get(key) ?? pairs.set(key, [col, ground, need, []]).get(key)!;
              v[3].push(txt);
            }
            if (sz > best[0] && !/^[\p{Nd}\s.]+$/u.test(txt)) best = [sz, e, b];
            const distance = Math.abs(b[1]! / EMU - TITLE_Y), previous = top[2] ? Math.abs(top[2][1]! / EMU - TITLE_Y) : Infinity;
            if (distance < 0.12 && (distance < previous || (distance === previous && sz > top[0]))) top = [sz, e, b];
          }
        }
      }
      if (e.shape) shapes.push([b, own, e.objectId, e.shape.shapeProperties?.shapeBackgroundFill?.solidFill?.alpha ?? 1]);
    }
    for (const [fg, ground, need, ts] of pairs.values()) {
      const c = contrast(fg, ground);
      if (c < need) hit("layout/contrast", i, `文字と地のコントラストが足りない: ${fg} / ${ground}  ${f2(c)}（基準 ${need}）  ${ts.length} か所  例:「${cut(ts[0]!, 20)}」。文字の color を書かずに塗りから決めるか、地の色を替える`);
    }
    if (top[1]) best = top;
    let headText = "";
    if (best[1]) {
      const [, e, b] = best as [number, Dict, Box];
      const ps = cells(e).flatMap(([text]) => paras(text)).filter((x) => strip(ptext(x)));
      const ts = ps.map(ptext), head = ts.join("").replace(/\s+$/u, ""), shown = cut(ts.join(" / "), 30);
      headText = head;
      if (head.includes("。")) hit("json/head-period", i, `見出しに句点がある「${shown}」。句点を消す`, e.objectId);
      if (POLITE_END.test(head)) hit("json/head-polite", i, `見出しが ください・します で終わる「${shown}」。頼みごとは lead か本文で言う`, e.objectId);
      if (!dark.at(-1) && head.includes("、") && CLAIM_END.test(head) && !/\p{Nd}+ つ$/u.test(head)) claims.push(i);
      // 見出しの行は scene で数える
      const n = e.shape ? L.of(e.shape, b[2]!)?.n ?? 1 : 1;
      if (top[1] && selected.extends === "page" && n > 1) hit("layout/two-lines", i, `見出しが 2 行になる見込み「${shown}」。言い方を縮め、細かいことは lead か本文に移す`, e.objectId);
    }
    const leadShapes = new Set<Dict>();
    for (const [e, b] of els) // リード（組み込みの版面は上端 1.20 in）
      if (e.shape && e !== best[1] && Math.abs(b[1]! / EMU - LEAD_Y) < 0.12) {
        leadShapes.add(e);
        const lead = shapeText(e);
        if ((L.of(e.shape, b[2]!)?.n ?? 0) > 1) hit("layout/two-lines", i, `リードが 2 行になる見込み「${cut(lead, 30)}」。言い方を縮める`, e.objectId);
      }
    if (!dark.at(-1) && !reuse) {
      const cardsOn = els.filter(([e, b]) => e.shape && b[2]! >= 1.0 * EMU && b[3]! >= 0.4 * EMU && solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme)).map(([, b]) => b);
      for (const m of axisNear(arrows, cardsOn)) hit("layout/axis-near", i, `箱の列の間の矢印が、上か下の箱に近い: ${m}`);
    }
    for (const m of offCenterArrows(lines, boxes)) hit("layout/arrow-mid", i, `横向きの矢印が、両側の箱の上下の中央から ${m}。arrow の from・to を箱の id でつなぐか、row の arrows: true で並べる`);
    // 文字が枠の下からはみ出して下の文字に届く。下にそろえた文字は上に伸びるので見ない
    const ts = els.filter(([e]) => hasText(e));
    for (const [e, b] of ts) {
      const bot = L.bottom(e.shape, b);
      if (e.shape.shapeProperties?.contentAlignment === "BOTTOM" || bot === null || bot <= b[1]! + b[3]! - (INSET - 0.02) * EMU) continue;
      const below = ts.find(([e2, b2]) => e2 !== e && b2[1]! > b[1]! + b[3]! / 2 && b2[0]! < b[0]! + b[2]! && b[0]! < b2[0]! + b2[2]! && b2[1]! + (INSET + 0.02) * EMU < bot);
      if (below)
        hit("layout/text-over", i, `文字が枠の下からはみ出し、下の文字に重なる見込み: 「${cut(ptext(paras(e.shape.text)[0]!), 20)}」が「${cut(ptext(paras(below[0].shape.text)[0]!), 20)}」に ${f2((bot - below[1][1]!) / EMU - INSET)} in 重なる。`
          + "言葉を削るか、row の itemRatios で文字の多い部品を広げる（見込みなので画像で確かめる）", e.objectId);
    }
    for (const [e, b] of els) { // 本文の領域の文字の枠の行数（見出し・出典・フッター・表・コードは数えない）
      const sh = e.shape;
      if (!sh || e === best[1] || b[1]! < BODY_TOP || b[1]! >= BODY_BOTTOM || code.has(e) || isMono(sh, mono)) continue;
      const text = strip(paras(sh.text).map(ptext).join("\n"));
      if (!text || SOURCE_HEAD.test(text)) continue;
      const n = L.of(sh, b[2]!)?.n;
      if (n !== undefined && n > 8) hit("layout/body-lines", i, `本文が ${n} 行になる見込み（8 行まで）「${cut(paras(sh.text).map(ptext).join(" / "), 30)}」。言葉を削るか、ページを分ける`, e.objectId);
    }
    // 塗りの箱（自分か、下の塗り）から文字がはみ出す。両方の描画が同じに崩れても、ここで見つける。
    // 行の箱は字の見た目より上下に広い（札や番号の丸は行の箱が 0.04 in ほど出る）ので、枠の内側の余白（0.1 in）を超えたものだけ
    for (const [e, b] of ts) {
      const own = solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme);
      const box = own ? b : shapes.filter(([ob, of]) => of && of !== "IMAGE" && ob !== b && centerIn(b, ob)).map(([ob]) => ob).at(-1);
      const bot = L.bottom(e.shape, b);
      if (!box || bot === null || e.shape.shapeProperties?.contentAlignment === "BOTTOM") continue;
      const over = bot - (box[1]! + box[3]!);
      if (over > INSET * EMU) hit("layout/text-overflow", i, `文字が塗りの箱の下から ${f2(over / EMU)} in はみ出す見込み「${cut(shapeText(e), 20)}」。言葉を削るか、row の itemRatios で箱を広げる`, e.objectId);
    }
    for (const [e, b] of els) {
      const unverified = (why: string | null, where: string, text: string) => {
        if (why) hit("layout/wrap-unverified", i, `Google に渡した改行で、行がそろうと確かめていない: ${where}${why}「${cut(text, 20)}」。Google の画像で行を見る`, e.objectId);
      };
      if (e.shape) unverified(L.unverified(e.shape.text, shapeTextFrame(e.shape.shapeType, { x: 0, y: 0, w: b[2]! / 12700, h: 0 }).w), "", shapeText(e));
      if (e.table) for (const x of tableCells(e).cells)
        unverified(L.unverified(x.cell.text, x.w, true), `表の ${x.r + 1} 行 ${x.c + 1} 列目の`, strip(paras(x.cell.text).map(ptext).join("")));
    }
    for (const [e, b] of els) {
      const tol = 0.01 * EMU;
      if (b[0]! < -tol || b[1]! < -tol || b[0]! + b[2]! > pageW + tol || b[1]! + b[3]! > pageH + tol)
        hit("layout/off-page", i, `${e.table ? "表" : e.line ? "線" : e.image ? "画像" : "図形"}がページからはみ出す（${f2(b[0]! / EMU)}, ${f2(b[1]! / EMU)} in から ${f2(b[2]! / EMU)} × ${f2(b[3]! / EMU)} in）。frame の x・y・w・h を見直す`, e.objectId);
    }
    // 最終行が 1〜2 字の孤立行（見出し・リード・フッター・札・コード・spotlight を除く）
    if (!isSpot) {
      const orphanOwners = new Map<string, Set<string>>();
      const recordOrphan = (e: Dict, para: string) => {
        const id = sourceElementIds.get(e);
        if (!id) return;
        const texts = orphanOwners.get(id) ?? new Set<string>();
        texts.add(para);
        orphanOwners.set(id, texts);
      };
      for (const [e, b] of els) {
        if (parts.has(e.objectId) || isFooterEl(e, b) || isBadgeEl(e)) continue;
        if (e.shape && e !== top[1] && !leadShapes.has(e) && !code.has(e) && !isMono(e.shape, mono)) {
          const avail = shapeTextFrame(e.shape.shapeType, { x: 0, y: 0, w: b[2]! / 12700, h: 0 }).w;
          const sourceId = sourceElementIds.get(e), baseline = sourceBoxes.get(sourceId);
          const before = baseline?.e.shape;
          const beforeWidth = baseline ? shapeTextFrame(before?.shapeType, { x: 0, y: 0, w: baseline.w, h: 0 }).w : 0;
          const source = sourcePage && before && Math.abs(beforeWidth - avail) < 0.01 && L.sameText(e.shape.text, before.text)
            ? o.textSource?.paragraphs.get(sourceId ?? "")?.text : undefined;
          for (const f of L.orphans(e.shape.text, avail, false, source)) {
            recordOrphan(e, f.para);
            hit("layout/orphan-line", i, `最終行が ${f.len} 字だけになっている「${cut(f.para, 24)}」（最終行「${f.last}」）。言い換えか <br> で行の区切りを整える`, e.objectId);
          }
        }
        if (e.table) {
          const sourceId = sourceElementIds.get(e), baseline = sourceBoxes.get(sourceId);
          const beforeCells = new Map((baseline?.e.table ? tableCells(baseline.e).cells : []).map((c) => [`${c.r},${c.c}`, c]));
          const authoredCells = new Map((o.textSource?.paragraphs.get(sourceId ?? "")?.cells ?? []).map((c) => [`${c.row},${c.col}`, c.paragraphs]));
          for (const x of tableCells(e).cells) {
            const before = beforeCells.get(`${x.r},${x.c}`);
            const source = sourcePage && before && before.rs === x.rs && before.cs === x.cs && Math.abs(before.w - x.w) < 0.01 && L.sameText(x.cell.text, before.cell.text)
              ? authoredCells.get(`${x.r},${x.c}`) : undefined;
            for (const f of L.orphans(x.cell.text, x.w, true, source)) {
              recordOrphan(e, f.para);
              hit("layout/orphan-line", i, `表の ${x.r + 1} 行 ${x.c + 1} 列目の最終行が ${f.len} 字だけになっている「${cut(f.para, 20)}」（最終行「${f.last}」）。言葉を縮めるか columnRatios で列幅を広げる`, e.objectId);
            }
          }
        }
      }
      // 同文の別要素の警告を消さないため、元の場所と文から所有者が一意に決まる場合だけまとめる
      if (orphanOwners.size) {
        for (let idx = out.length - 1; idx >= 0; idx--) {
          const d = out[idx]!;
          if (d.rule === "json/build" && d.page === i) {
            const m = ORPHAN_BUILD_WARN.exec(d.message);
            if (!m || !d.where) continue;
            const para = strip(m[1]!);
            const owners = [...sourceBoxes.values()].filter(({ e }) => o.specLocs?.[e.objectId] === d.where
              && e.shape && paras(e.shape.text).some((p) => strip(p[1].map(([c]) => c).join("").replaceAll("\v", "")) === para));
            if (owners.length === 1 && orphanOwners.get(owners[0]!.e.objectId)?.has(para)) out.splice(idx, 1);
          }
        }
      }
    }
    if (!dark.at(-1) && !isSpot) {
      bodyPageCount++;
      // 塗りと位置だけでは本文のカードと区別できないため、元の JSON の場所が分かる帯だけを見る
      let takeawayBox: Box | null = null;
      let takeawayText = "", takeawayId: string | undefined;
      const bandElements = els.filter(([e]) => /\.takeaway$/.test(o.specLocs?.[sourceElementIds.get(e) ?? ""] ?? ""));
      for (const [, b] of bandElements) {
        if (!takeawayBox) takeawayBox = [...b];
        else {
          const x = Math.min(takeawayBox[0]!, b[0]!), y = Math.min(takeawayBox[1]!, b[1]!);
          takeawayBox = [x, y, Math.max(takeawayBox[0]! + takeawayBox[2]!, b[0]! + b[2]!) - x,
            Math.max(takeawayBox[1]! + takeawayBox[3]!, b[1]! + b[3]!) - y];
        }
      }
      if (takeawayBox) {
        for (const [e] of bandElements) {
          if (e.shape) {
            const first = paras(e.shape.text).map(ptext).map(strip).find(Boolean);
            if (first) { takeawayText = first; takeawayId = e.objectId; break; }
          }
        }
        if (takeawayText) {
          takeawayPages.push(i);
          if (headText && textSimilarity(headText, takeawayText) >= 0.5)
            hit("json/takeaway-repeat", i, `結論バンドが見出しの言い直しになっている「${cut(takeawayText, 30)}」。別の気づきを書くか、takeaway を外す`, takeawayId);
        }
      }
      // 本文の文字数・中ほどの空き・強調色の使いすぎ
      let bodyChars = 0;
      const bodyIntervals: [number, number][] = [];
      const accentGroups = new Set<string>();
      let accentMarks = 0;
      const accentTextCols = new Set([scheme.HYPERLINK, scheme.ACCENT3, scheme.DARK2].filter(Boolean));
      const accentFillCols = new Set([scheme.HYPERLINK, accentSoft].filter(Boolean));
      const hotBars = els.filter(([e]) => e.shape && e.description === BAR_MARK && accentFillCols.has(solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme) ?? "")).map(([, b]) => b);
      for (const [e, b] of els) {
        if (parts.has(e.objectId) || isFooterEl(e, b) || isBadgeEl(e)) continue;
        const txt = e.shape ? shapeText(e) : "";
        const isSource = sources.has(e) || (txt !== "" && SOURCE_HEAD.test(txt));
        const fill = e.shape ? solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme) : null;
        const outCol = e.shape ? hexof(e.shape.shapeProperties?.outline?.outlineFill?.solidFill?.color, scheme) : null;
        const visible = !!(e.table || e.image || fill || outCol || txt);
        if (e.shape && e !== top[1] && !leadShapes.has(e) && !isSource && !code.has(e) && !isMono(e.shape, mono) && b[1]! >= BODY_TOP - 0.1 * EMU && b[1]! < BODY_BOTTOM)
          bodyChars += codePoints(txt.replace(/\s+/gu, "")).length;
        if (visible && !e.line && e !== top[1] && !leadShapes.has(e) && !isSource && b[0]! + b[2]! > BODY_X && b[0]! < BODY_X + BODY_W && b[1]! + b[3]! > BODY_TOP && b[1]! < BODY_BOTTOM + 0.1 * EMU)
          bodyIntervals.push([Math.max(b[1]!, BODY_TOP), Math.min(b[1]! + b[3]!, BODY_BOTTOM)]);
        if (!reuse && !e.line && b[1]! >= BODY_TOP - 0.15 * EMU && b[1]! < BODY_BOTTOM + 0.1 * EMU) {
          const up = ups.get(e.objectId), root = up?.[0] ?? e.objectId;
          const r = up?.length ? rootBox.get(root) : undefined;
          const rw = r ? r[2]! - r[0]! : b[2]!, rh = r ? r[3]! - r[1]! : b[3]!;
          const isSmallNum = rw <= 0.6 * EMU && rh <= 0.6 * EMU && /^[\p{Nd}A-Za-z]{0,2}$/u.test(txt);
          const isBarLabel = !fill && !outCol && txt !== "" && hotBars.some((hb) =>
            b[0]! < hb[0]! + hb[2]! + 0.4 * EMU && b[0]! + b[2]! > hb[0]! - 0.4 * EMU
            && b[1]! < hb[1]! + hb[3]! + 0.4 * EMU && b[1]! + b[3]! > hb[1]! - 0.4 * EMU);
          if (!isSmallNum && !isBarLabel) {
            if (fill && accentFillCols.has(fill)) accentGroups.add(root);
            if (outCol && outCol === scheme.HYPERLINK) accentGroups.add(root);
            if (e.shape || e.table) {
              for (const [text] of cells(e, scheme)) {
                const ps = paras(text).filter((px) => px[1].some(([c]) => strip(c)));
                if (!ps.length) continue;
                const allAccent = e.shape && ps.every((px) => px[1].filter(([c]) => strip(c)).every(([, st]) => {
                  const col = hexof(st.foregroundColor as Dict, scheme);
                  return !!col && accentTextCols.has(col);
                }));
                if (allAccent) accentGroups.add(root);
                else for (const px of ps) {
                  let inAcc = false;
                  for (const [c, st] of px[1]) {
                    if (!strip(c)) continue;
                    const col = hexof(st.foregroundColor as Dict, scheme);
                    const isAcc = !!col && accentTextCols.has(col);
                    if (isAcc && !inAcc) { accentMarks++; inAcc = true; }
                    else if (!isAcc) inAcc = false;
                  }
                }
              }
            }
          }
        }
      }
      if (!reuse && bodyChars > BODY_CHARS_MAX)
        hit("json/body-chars", i, `本文の文字が ${bodyChars} 字ある（話す資料は ${BODY_CHARS_MAX} 字まで）。言い方を削るか、ページを分ける`);
      if (!reuse && selected.extends === "page") {
        const gap = maxMidGap(bodyIntervals);
        if (gap && gap[0] > MID_GAP_MAX)
          hit("layout/mid-gap", i, `本文の中ほどに ${f2(gap[0] / EMU)} in の空きがある（y=${f2(gap[1] / EMU)}〜${f2(gap[2] / EMU)} in）。中身を足すか、最後の row に valign: "middle" を付けるか、takeaway を外す`);
      }
      const accentCount = accentGroups.size + accentMarks;
      if (!reuse && accentCount > ACCENT_MAX)
        hit("layout/accent-overuse", i, `強調色（ACCENT・<mark>）が ${accentCount} か所ある（1〜2 か所に絞る）。本当に目立たせたい場所だけ残し、ほかは既定の色に戻す`);
      pageSigs.push([i, pageSignature(els, parts, scheme, [BODY_X, BODY_TOP, BODY_X + BODY_W, BODY_BOTTOM], takeawayBox, s.pageElements ?? [])]);
    } else {
      pageSigs.push([i, null]);
    }
    const visibleSource = reference?.refs.some((r) => !r.hidden);
    const hiddenSource = reference?.refs.some((r) => r.hidden) && !visibleSource;
    const external = o.external ?? reference?.scope.external;
    const sourcePresent = (reference?.source === "refs" && !o.local ? visibleSource : hasSrc) || !!hiddenSource && !external;
    if (nums.length && !sourcePresent) hit("json/no-source", i, `数字があるのに${hiddenSource && external ? "画面に可視の出典がない（すべて hidden）" : "出典がない"}「${cut(nums[0]![0], 30)}」。ページの source に出典を書く`, nums[0]![1]);
    if (reference) for (const d of lintReferences(reference, referenceText.join("\n"), { external: o.external, today: o.today })) {
      hit(`json/${d.rule}`, i, d.message);
      if (reference.origin) out.at(-1)!.origin = reference.origin;
    }
    for (const line of noteText(s).split("\n"))
      if (strip(line)) for (const [k, m] of scan(line, TEXT_RULES)) hit(k, i, `speakerNotes: ${say(k, m)}`);
  });

  if (dark.length && !dark[0] && !reuse) hit("json/no-cover", 1, "1 枚目が表紙でない。pages の先頭に type: cover のページを置く（定例の資料も）");
  const divs = dark.flatMap((d, k) => (d && k > 0 ? [k + 1] : []));
  if (dark.length > DIVIDER_MIN && !divs.length) hit("json/no-divider", 0, `${dark.length} 枚あるのに章の扉がない（${DIVIDER_MIN} 枚を超えたら置く）。テーマの切り替わりに type: divider のページを置く（意味のある単位で、挟みすぎない）`);
  divs.forEach((a, j) => {
    const b = divs[j + 1] ?? dark.length + 1;
    if (b - a <= 2) hit("json/short-chapter", a, `扉のあとが ${b - a === 2 ? `p${a + 1} だけ` : "1 枚もない"}。前後の章とまとめるか、扉を消す`);
  });
  if (claims.length > CLAIM_MAX)
    hit("json/head-claims", 0, `言い切りの見出しが ${claims.length} 枚（${claims.map((k) => `p${k}`).join(", ")}）。名詞句にし、言い切りは判断を頼むページと数字の結論のページの 2〜3 枚に絞る`);
  const span = (ps: number[]) => (ps.length === 1 ? `p${ps[0]}` : `p${ps[0]}〜p${ps.at(-1)}`);
  if (!reuse && bodyPageCount >= TAKEAWAY_MIN_PAGES && takeawayPages.length / bodyPageCount > TAKEAWAY_MAX_RATIO)
    hit("json/takeaway-overuse", 0, `結論バンドが ${bodyPageCount} 枚中 ${takeawayPages.length} 枚にある（どのページにも置くと埋もれる）。本当に言い切りたいページだけに takeaway を残す`);
  if (!reuse) {
    let curSig: string | null = null, run: number[] = [];
    const flush = () => {
      if (!curSig) return;
      const limit = curSig.includes("cards:") || curSig.includes("stats:") ? MONOTONE_CARDS : MONOTONE_OTHER;
      if (run.length >= limit)
        hit("layout/monotone-pages", 0, `同じ構成のページが ${run.length} 枚続いている（${span(run)}）。箇条書き・表・数字・図など、中身に合う別の部品を混ぜて単調さを崩す`);
    };
    for (const [page, sig] of pageSigs) {
      if (sig && sig === curSig) run.push(page);
      else { flush(); curSig = sig; run = sig ? [page] : []; }
    }
    flush();
  }
  if (badgeSecret.length)
    hit("json/confidential", 0, `右上の札に社外秘の表示: ${badgeSecret.length} ページ（${span(badgeSecret)}）。社内向けなら意図どおり。顧客向けなら、その札を外す`);
  if (footSecret.length)
    hit("json/confidential", 0, `フッターに社外秘の表示: ${footSecret.length} ページ（${span(footSecret)}）。社内向けなら意図どおり。顧客向けなら著作権表示（--copyright かテーマの copyright）から外す。前の版の kumu はデッキの name の末尾（Internal Only・Confidential）をフッターに付けていたので、今の版で組み直すと消える`);
  if (o.local) googleLayer(p, o.local, out);
  return out;
}

// ---- Google 固有（保存したデッキの状態） ----
/** Google のデッキ g の何枚目 → [同じ中身の手元のページ, 手元の何枚目]。同じ中身のページは ID の末尾のハッシュが同じ。
 * 保存済みのファイル名の印があれば、それも照合する。候補が 1 つに決まらないページは入れない。 */
function localPages(g: Dict, local: NonNullable<LintOptions["local"]>): Map<number, [Dict, number]> {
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

const textOf = (e: Dict): string => cells(e).map(([t]) => paras(t).map(ptext).join("\n")).join("\t");

/** 保存したデッキ g の、組んだ形にないもの: 画面で足したページ・要素、直した文字、build の使わないレイアウトとプレースホルダー、テーマの目印 */
function googleLayer(g: Dict, local: NonNullable<LintOptions["local"]>, out: Diagnostic[]): void {
  const sourcePages = new Map<number, number>();
  const sourceIds = new Map<string, string>();
  const hit = (rule: RuleId, page: number, message: string, objectId?: string) =>
    out.push({ rule, layer: "google", severity: RULES[rule].severity, page, message, ...(objectId ? { objectId } : {}) });
  if (!deckMark(g)) hit("google/theme-mark", 0, "マスターにテーマの目印がない（書体・等幅・著作権表示を既定の値で見た）。kumu new で作ったデッキでない。kumu new で作り直す");
  const matched = localPages(g, local);
  const layouts = new Map<string, Dict>((g.layouts ?? []).map((l: Dict) => [l.objectId, l]));
  (g.slides ?? []).forEach((s: Dict, k: number) => {
    const i = k + 1, h = PAGE_HASH.exec(s.objectId ?? "")?.[1];
    if (!h) {
      hit("google/added-page", i, "build が組んだページでない（画面で足したか、前の版の build のページ）。次の build で消して組み直すので、残すなら JSON に書く");
      return;
    }
    const lay = layouts.get(s.slideProperties?.layoutObjectId);
    if (lay && !isBlank(lay))
      hit("google/layout", i, `レイアウト「${lay.layoutProperties?.displayName ?? lay.objectId}」は build が使うもの（Blank）でない`);
    const run = /^(.*)_\d+/.exec(s.objectId)?.[1] ?? "";
    for (const [e] of flatten(s.pageElements ?? [])) {
      const ph = e.shape?.placeholder?.type;
      if (ph && ph !== "SLIDE_NUMBER" && hasText(e)) hit("google/placeholder", i, `${ph} のプレースホルダーの文字「${cut(shapeText(e), 20)}」。大きさと書体をレイアウトから受け継ぐので、大きさの点検から外れる`, e.objectId);
      else if (!ph && !(e.objectId ?? "").startsWith(`${run}_`)) hit("google/added-element", i, `build が作っていない要素（画面で足したもの）${hasText(e) ? `「${cut(shapeText(e), 20)}」` : ""}。JSON に書かなければ、このページを組み直すと消える`, e.objectId);
    }
    const m = matched.get(i);
    if (!m) return; // 同じ中身だけでは、元のファイルは決まらない
    const [want, sourcePage] = m;
    sourcePages.set(i, sourcePage);
    const actual = elementBoxes(s), a = elementBoxes(want);
    const tx = (g.pageSize ? mag(g.pageSize.width) : PAGE_W) / 12700 * 0.0025;
    const ty = (g.pageSize ? mag(g.pageSize.height) : PAGE_H) / 12700 * 0.0025;
    matchBoxes(actual, a, tx, ty);
    for (const [key, { e }] of actual) {
      const l = a.get(key)?.e;
      if (l) sourceIds.set(e.objectId, l.objectId);
      if (l && (e.shape || e.table) && textOf(e) !== textOf(l))
        hit("google/edited-text", i, `JSON と違う文字「${cut(strip(textOf(e).replace(/\s+/gu, " ")), 20)}」（JSON は「${cut(strip(textOf(l).replace(/\s+/gu, " ")), 20)}」）。画面で直したなら JSON にも書く`, e.objectId);
    }
  });
  for (const d of out) {
    if (d.rule === "json/build") continue; // 組む警告の出典は取り込み時に付けた手元のページ番号
    d.sourcePage = sourcePages.get(d.page) ?? 0;
    const id = d.objectId && sourceIds.get(d.objectId);
    if (id) d.sourceObjectId = id;
  }
}

/** 指摘に元の JSON の場所を付ける。図形の ID（組んだ Deck が覚えている）で引く */
export function locate(ds: Diagnostic[], deck: { specLocs: Record<string, string> }): Diagnostic[] {
  return ds.map((d) => {
    const sourceId = d.sourceObjectId ?? (d.sourcePage === undefined ? d.objectId : undefined);
    const at = d.where || (sourceId && deck.specLocs[sourceId]) || "";
    return at ? { ...d, where: at } : d;
  });
}
