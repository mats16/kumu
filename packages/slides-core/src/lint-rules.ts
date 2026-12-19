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
  "text/emoji": { layer: "json", severity: "error", label: "Emoji" },
  "text/long-dash": { layer: "json", severity: "error", label: "Long dash" },
  "text/leftover": { layer: "json", severity: "error", label: "Unreplaced placeholder" },
  "text/stub-page": { layer: "json", severity: "error", label: "Placeholder slide" },
  "text/empty-phrase": { layer: "json", severity: "warn", label: "Vague phrasing" },
  "text/hype": { layer: "json", severity: "warn", label: "Hype" },
  "text/caps-label": { layer: "json", severity: "warn", label: "Uppercase English label" },
  "text/ja-latin-space": { layer: "json", severity: "warn", label: "Missing space between Japanese and Latin text" },
  "text/punct-space": { layer: "json", severity: "warn", label: "Spacing around punctuation" },
  "text/tbd": { layer: "json", severity: "warn", label: "Unresolved item or TBD" },
  "text/confidential": { layer: "json", severity: "warn", label: "Confidentiality notice" },
  "text/desu-masu": { layer: "json", severity: "warn", label: "Polite Japanese verb ending on a slide" },
  "text/open-bracket": { layer: "json", severity: "warn", label: "Full-width opening bracket after a manual line break", cite: "slides-lint-007" },
  "text/halfwidth-paren": { layer: "json", severity: "warn", label: "Half-width parentheses in Japanese text" },
  "text/number-unit": { layer: "json", severity: "warn", label: "Large number without a unit", cite: "slides-lint-006" },
  "structure/head-period": { layer: "json", severity: "error", label: "Period at the end of a heading" },
  "structure/head-polite": { layer: "json", severity: "error", label: "Heading ending with a Japanese request or polite verb" },
  "structure/head-claims": { layer: "json", severity: "warn", label: "Too many declarative headings", cite: "deck-lint-023" },
  "structure/bullet-period": { layer: "json", severity: "warn", label: "Inconsistent periods in bullet lists" },
  "structure/no-cover": { layer: "json", severity: "warn", label: "First page is not a cover", cite: "slides-lint-018" },
  "structure/no-divider": { layer: "json", severity: "warn", label: "Deck exceeds 12 pages without chapter dividers", cite: "slides-lint-003" },
  "structure/short-chapter": { layer: "json", severity: "warn", label: "Chapter contains only one page after its divider", cite: "slides-lint-003" },
  "ref/nonpublic-source": { layer: "json", severity: "error", label: "External deck links to a nonpublic source", cite: "deck-content-033" },
  "ref/unbacked-number": { layer: "json", severity: "warn", label: "Number missing from linked facts", cite: "deck-lint-026" },
  "ref/no-facts": { layer: "json", severity: "warn", label: "Page with numbers has no linked facts" },
  "ref/weak-source": { layer: "json", severity: "warn", label: "Weak evidence for a product claim", cite: "deck-content-064" },
  "ref/unverified-fact": { layer: "json", severity: "warn", label: "Unverified fact", cite: "deck-content-064" },
  "ref/sourceless-fact": { layer: "json", severity: "warn", label: "Fact without a source", cite: "deck-content-064" },
  "ref/stale-source": { layer: "json", severity: "warn", label: "Outdated source", cite: "deck-content-064" },
  "ref/no-citation": { layer: "json", severity: "warn", label: "Number without a citation line" },
  "ref/citation-link": { layer: "json", severity: "warn", label: "Citation line without a link", cite: "slides-lint-015" },
  "ref/feed-link": { layer: "json", severity: "warn", label: "Link does not lead to a human-readable page", cite: "deck-lint-029" },
  "layout/font": { layer: "json", severity: "error", label: `Font differs from ${FONT}` },
  "layout/mono-ja": { layer: "json", severity: "error", label: `Japanese text in monospace font ${MONO_DEFAULT}` },
  "layout/min-size": { layer: "layout", severity: "warn", label: "Text smaller than 11 pt", cite: "slides-lint-001" },
  "layout/copyright-size": { layer: "layout", severity: "error", label: `Copyright footer smaller than ${COPYRIGHT_PT} pt` },
  "layout/contrast": { layer: "layout", severity: "warn" },
  "layout/box-padding": { layer: "layout", severity: "warn", label: "Less than one character of padding in a filled box", cite: "slides-lint-014" },
  "layout/arrow-mid": { layer: "layout", severity: "warn", label: "Horizontal arrow misses the vertical centers of adjacent boxes", cite: "slides-lint-016" },
  "layout/axis-near": { layer: "layout", severity: "warn", label: "Arrow between columns is too close to a box above or below", cite: "slides-lint-034" },
  "layout/text-overlap": { layer: "layout", severity: "warn", label: "Text may overflow its box and overlap text below", cite: "slides-lint-025", estimate: true },
  "layout/body-lines": { layer: "layout", severity: "warn", label: "Body may exceed eight lines", estimate: true },
  "layout/two-lines": { layer: "layout", severity: "warn", label: "Heading or lead may wrap onto a second line", estimate: true },
  "layout/text-overflow": { layer: "layout", severity: "warn", estimate: true },
  "layout/off-page": { layer: "layout", severity: "warn" },
  "layout/render-warning": { layer: "layout", severity: "warn", suppressible: false },
  "layout/font-missing": { layer: "layout", severity: "warn", suppressible: false },
  "layout/width-drift": { layer: "layout", severity: "warn", suppressible: false },
  "layout/wrap-unverified": { layer: "layout", severity: "warn", label: "Line breaks sent to Google have not been verified" },
  "layout/text-on-image": { layer: "layout", severity: "warn" },
  "html/fixed-color": { layer: "layout", severity: "warn", suppressible: false },
  "html/corner-radius": { layer: "layout", severity: "warn", suppressible: false },
  "html/raster": { layer: "layout", severity: "warn", suppressible: false },
  "html/style": { layer: "layout", severity: "warn", suppressible: false },
  "html/off-page": { layer: "layout", severity: "warn", suppressible: false },
  "html/text-overlap": { layer: "layout", severity: "warn", suppressible: false },
  "html/footer-overlap": { layer: "layout", severity: "warn", suppressible: false },
  "html/source-overlap": { layer: "layout", severity: "warn", suppressible: false },
  "html/row-height": { layer: "layout", severity: "warn", suppressible: false },
  "html/row-icon": { layer: "layout", severity: "warn", suppressible: false },
  "html/arrow-mid": { layer: "layout", severity: "warn", suppressible: false },
  "html/arrow-clearance": { layer: "layout", severity: "warn", suppressible: false },
  "build/warning": { layer: "json", severity: "warn" },
  "build/spec-error": { layer: "json", severity: "error" },
  "build/unused-suppress": { layer: "json", severity: "warn", label: "Unused suppression", suppressible: false },
  "google/added-page": { layer: "google", severity: "warn" },
  "google/added-element": { layer: "google", severity: "warn" },
  "google/edited-text": { layer: "google", severity: "warn" },
  "google/placeholder": { layer: "google", severity: "warn" },
  "google/layout": { layer: "google", severity: "warn" },
  "google/theme-mark": { layer: "google", severity: "warn" },
  "layout/body-chars": { layer: "json", severity: "warn", label: "Too much text for an oral presentation" },
  "structure/takeaway-repeat": { layer: "json", severity: "warn", label: "Takeaway repeats the heading or lead", cite: "slides-lint-029" },
  "structure/takeaway-overuse": { layer: "json", severity: "warn", label: "Too many takeaway bands" },
  "structure/kicker-repeat": { layer: "json", severity: "warn", label: "Kicker repeats words from the heading" },
  "text/repeated-label": { layer: "json", severity: "warn", label: "Same sentence appears at least three times on a page" },
  "layout/size-step": { layer: "layout", severity: "warn", label: "Font sizes are too similar (ratio below 1.25)" },
  "layout/line-length": { layer: "layout", severity: "warn", label: "Line too long", estimate: true },
  "layout/large-text-wrap": { layer: "layout", severity: "warn", label: "Large text spans multiple lines", estimate: true },
  "structure/kicker-overuse": { layer: "json", severity: "warn", label: "Kickers on more than half of body pages", cite: "slides-lint-030" },
  "structure/panel-band-overuse": { layer: "layout", severity: "warn", label: "Pale bands on more than half of body pages", cite: "slides-lint-033" },
  "layout/orphan-line": { layer: "layout", severity: "warn", label: "Last line contains only one or two characters", estimate: true },
  "layout/mid-gap": { layer: "layout", severity: "warn", label: "Large gap in the middle of the body" },
  "layout/bottom-gap": { layer: "layout", severity: "warn", label: "Unused space below the body", cite: "slides-lint-004", estimate: true },
  "layout/box-bottom-gap": { layer: "layout", severity: "warn", label: "Unused space at the bottom of a filled box", cite: "slides-lint-004", estimate: true },
  "layout/column-misalign": { layer: "layout", severity: "warn", label: "Misaligned top or bottom edges in adjacent columns", cite: "slides-lint-008" },
  "layout/line-grid": { layer: "layout", severity: "warn", label: "Grid drawn with lines", cite: "slides-lint-017" },
  "layout/accent-overuse": { layer: "layout", severity: "warn", label: "Overuse of accent colors" },
  "layout/monotone-pages": { layer: "layout", severity: "warn", label: "Consecutive pages with the same layout" },
} as const satisfies Record<string, Rule>;

export type RuleId = keyof typeof SLIDES_RULES;
export type HtmlRule = Extract<RuleId, `html/${string}`>;
