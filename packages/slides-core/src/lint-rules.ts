// Slides の lint 規則の台帳（@kumu/slides-core に置き、スキーマ検証と lint 実装で共有する）。
// 規則の ID は意味カテゴリ（text・structure・ref・layout・build・google）/<名前> とし、評価層は layer で持つ。
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { COPYRIGHT_PT } from "./layout/constants.ts";

export type Layer = "json" | "layout" | "google";
export type Rule = {
  readonly layer: Layer;
  /** error は要修正。lint は 1 で終わる。suppress で抑制できない */
  readonly severity: "error" | "warn";
  /** 規則の短い名前 */
  readonly label?: string;
  /** 決まりの出どころの ID（slides-lint-001 など） */
  readonly cite?: string;
  /** 字幅と行の高さの見積もりから出す（Google の画像で確定する） */
  readonly estimate?: boolean;
  /** false なら warn でも suppress で抑制できない（build/unused-suppress 自身など） */
  readonly suppressible?: boolean;
};

/** Slides lint の規則台帳。 */
export const SLIDES_RULES = {
  "text/emoji": { layer: "json", severity: "error", label: "絵文字" },
  "text/long-dash": { layer: "json", severity: "error", label: "長いダッシュ" },
  "text/leftover": { layer: "json", severity: "error", label: "置き換え忘れ" },
  "text/stub-page": { layer: "json", severity: "error", label: "差し替えの仮ページ" },
  "text/empty-phrase": { layer: "json", severity: "warn", label: "空疎な言い回し" },
  "text/hype": { layer: "json", severity: "warn", label: "あおり" },
  "text/caps-label": { layer: "json", severity: "warn", label: "英語の大文字ラベル" },
  "text/ja-latin-space": { layer: "json", severity: "warn", label: "和欧間のスペース抜け" },
  "text/punct-space": { layer: "json", severity: "warn", label: "約物の前後のスペース" },
  "text/tbd": { layer: "json", severity: "warn", label: "要確認・TBD" },
  "text/confidential": { layer: "json", severity: "warn", label: "社外秘の表示" },
  "text/desu-masu": { layer: "json", severity: "warn", label: "スライドに です・ます" },
  "text/open-bracket": { layer: "json", severity: "warn", label: "手の改行のあとの行頭に全角の開き括弧", cite: "slides-lint-007" },
  "text/halfwidth-paren": { layer: "json", severity: "warn", label: "和文の中の半角の括弧" },
  "text/number-unit": { layer: "json", severity: "warn", label: "大きな数字に単位がない", cite: "slides-lint-006" },
  "structure/head-period": { layer: "json", severity: "error", label: "見出しの句点" },
  "structure/head-polite": { layer: "json", severity: "error", label: "見出しが「ください・します」で終わる" },
  "structure/head-claims": { layer: "json", severity: "warn", label: "言い切りの見出しが多い", cite: "deck-lint-023" },
  "structure/bullet-period": { layer: "json", severity: "warn", label: "箇条書きの句点の混在" },
  "structure/no-cover": { layer: "json", severity: "warn", label: "1 枚目が表紙（濃紺の地）でない", cite: "slides-lint-018" },
  "structure/no-divider": { layer: "json", severity: "warn", label: "12 枚を超えるのに章の扉がない", cite: "slides-lint-003" },
  "structure/short-chapter": { layer: "json", severity: "warn", label: "扉のあとが 1 枚だけの章", cite: "slides-lint-003" },
  "ref/nonpublic-source": { layer: "json", severity: "error", label: "社外向け資料に公開でない出典へのリンク", cite: "deck-content-033" },
  "ref/unbacked-number": { layer: "json", severity: "warn", label: "紐付けた事実にない数字", cite: "deck-lint-026" },
  "ref/no-facts": { layer: "json", severity: "warn", label: "数字のあるページに事実の紐付けがない" },
  "ref/weak-source": { layer: "json", severity: "warn", label: "製品事実の出典が弱い", cite: "deck-content-064" },
  "ref/unverified-fact": { layer: "json", severity: "warn", label: "未確認の事実", cite: "deck-content-064" },
  "ref/sourceless-fact": { layer: "json", severity: "warn", label: "出典のない事実", cite: "deck-content-064" },
  "ref/stale-source": { layer: "json", severity: "warn", label: "古い出典", cite: "deck-content-064" },
  "ref/no-citation": { layer: "json", severity: "warn", label: "数字に出典の行がない" },
  "ref/citation-link": { layer: "json", severity: "warn", label: "出典の行にリンクがない", cite: "slides-lint-015" },
  "ref/feed-link": { layer: "json", severity: "warn", label: "人の読むページでないリンク", cite: "deck-lint-029" },
  "layout/font": { layer: "json", severity: "error", label: `書体が ${FONT} でない` },
  "layout/mono-ja": { layer: "json", severity: "error", label: `等幅の ${MONO_DEFAULT} に和文` },
  "layout/min-size": { layer: "layout", severity: "warn", label: "11pt 未満の文字", cite: "slides-lint-001" },
  "layout/copyright-size": { layer: "layout", severity: "error", label: `${COPYRIGHT_PT}pt 未満の著作権フッター` },
  "layout/contrast": { layer: "layout", severity: "warn" },
  "layout/box-padding": { layer: "layout", severity: "warn", label: "塗りの箱の端と文字の間が 1 字分より狭い", cite: "slides-lint-014" },
  "layout/arrow-mid": { layer: "layout", severity: "warn", label: "横向きの矢印が、両側の箱の上下の中央にない", cite: "slides-lint-016" },
  "layout/axis-near": { layer: "layout", severity: "warn", label: "箱の列の間の矢印が、上か下の箱に近い", cite: "slides-lint-034" },
  "layout/text-overlap": { layer: "layout", severity: "warn", label: "文字が枠の下からはみ出し、下の文字に重なる見込み", cite: "slides-lint-025", estimate: true },
  "layout/body-lines": { layer: "layout", severity: "warn", label: "本文が 8 行を超える見込み", estimate: true },
  "layout/two-lines": { layer: "layout", severity: "warn", label: "見出しかリードが 2 行の見込み", estimate: true },
  "layout/text-overflow": { layer: "layout", severity: "warn", estimate: true },
  "layout/off-page": { layer: "layout", severity: "warn" },
  "layout/render-warning": { layer: "layout", severity: "warn", suppressible: false },
  "layout/font-missing": { layer: "layout", severity: "warn", suppressible: false },
  "layout/width-drift": { layer: "layout", severity: "warn", suppressible: false },
  "layout/wrap-unverified": { layer: "layout", severity: "warn", label: "Google に渡した改行で、行がそろうと確かめていない" },
  "layout/text-on-image": { layer: "layout", severity: "warn" },
  "build/warning": { layer: "json", severity: "warn" },
  "build/spec-error": { layer: "json", severity: "error" },
  "build/unused-suppress": { layer: "json", severity: "warn", label: "使われていない suppress", suppressible: false },
  "google/added-page": { layer: "google", severity: "warn" },
  "google/added-element": { layer: "google", severity: "warn" },
  "google/edited-text": { layer: "google", severity: "warn" },
  "google/placeholder": { layer: "google", severity: "warn" },
  "google/layout": { layer: "google", severity: "warn" },
  "google/theme-mark": { layer: "google", severity: "warn" },
  "layout/body-chars": { layer: "json", severity: "warn", label: "話す資料の字数が多い" },
  "structure/takeaway-repeat": { layer: "json", severity: "warn", label: "結論バンドが見出しかリードの言い直し", cite: "slides-lint-029" },
  "structure/takeaway-overuse": { layer: "json", severity: "warn", label: "結論バンドが多い" },
  "structure/kicker-repeat": { layer: "json", severity: "warn", label: "キッカーが見出しの語をくり返す" },
  "text/repeated-label": { layer: "json", severity: "warn", label: "同じ文がページに 3 か所以上" },
  "layout/size-step": { layer: "layout", severity: "warn", label: "近い大きさの文字（1.25 倍未満）" },
  "layout/line-length": { layer: "layout", severity: "warn", label: "1 行が長すぎる", estimate: true },
  "layout/large-text-wrap": { layer: "layout", severity: "warn", label: "大きな文字が 2 行以上になる", estimate: true },
  "structure/kicker-overuse": { layer: "json", severity: "warn", label: "キッカーが本文の半分を超える", cite: "slides-lint-030" },
  "structure/panel-band-overuse": { layer: "layout", severity: "warn", label: "本文の下の淡色の帯が本文の半分を超える", cite: "slides-lint-033" },
  "layout/orphan-line": { layer: "layout", severity: "warn", label: "最終行が 1〜2 字", estimate: true },
  "layout/mid-gap": { layer: "layout", severity: "warn", label: "本文の中ほどに大きな空き" },
  "layout/bottom-gap": { layer: "layout", severity: "warn", label: "本文の下が空いている", cite: "slides-lint-004", estimate: true },
  "layout/box-bottom-gap": { layer: "layout", severity: "warn", label: "塗りの箱の中の下が空いている", cite: "slides-lint-004", estimate: true },
  "layout/column-misalign": { layer: "layout", severity: "warn", label: "隣り合う列の箱の上端か下端がずれている", cite: "slides-lint-008" },
  "layout/line-grid": { layer: "layout", severity: "warn", label: "格子を線で組んでいる", cite: "slides-lint-017" },
  "layout/accent-overuse": { layer: "layout", severity: "warn", label: "強調色の使いすぎ" },
  "layout/monotone-pages": { layer: "layout", severity: "warn", label: "同じ構成のページの連続" },
} as const satisfies Record<string, Rule>;

export type RuleId = keyof typeof SLIDES_RULES;
