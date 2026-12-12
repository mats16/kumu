import { RULE, TEXT, WHITE } from "@kumu/core/brand";
import navy from "../themes/navy.json" with { type: "json" };

// ---- 色の役割。テーマの色の枠の名前 ----
export const INVERSE = "DARK1", BACKGROUND = "LIGHT1", INVERSE_ACCENT = "DARK2", PANEL = "LIGHT2";
export const INVERSE_BLOCK = "ACCENT1", STAGE_GA = "ACCENT2", ACCENT_TEXT = "ACCENT3", STAGE_PREVIEW = "ACCENT4";
export const MUTED = "ACCENT5", STAGE_OSS = "ACCENT6", ACCENT = "HYPERLINK";
export const ACCENT_SOFT = "FFECE8", ON_STAGE = "0B2026", DECORATION = "6B8089";
export { RULE, TEXT, WHITE };
export const FIXED: Record<string, string> = { TEXT, RULE, ACCENT_SOFT, ON_STAGE, DECORATION };
export const NAMED: Record<string, string> = { HEADING: INVERSE, CARD: WHITE, ON_INVERSE_MUTED: RULE, ON_ACCENT: WHITE };
export const HEADING = "HEADING", CARD = "CARD", ON_INVERSE_MUTED = "ON_INVERSE_MUTED", ON_ACCENT = "ON_ACCENT";
export const TONES: Record<string, [string, string, string, string]> = {
  dark: [WHITE, INVERSE_ACCENT, DECORATION, ON_INVERSE_MUTED],
  accent: [WHITE, INVERSE, INVERSE, INVERSE],
  light: [HEADING, ACCENT_TEXT, DECORATION, MUTED],
};
export const STAGE_PUBLIC_PREVIEW = "99DDC7";
export const STAGE_FILL: Record<string, string> = { GA: STAGE_GA, "Public Preview": STAGE_PUBLIC_PREVIEW, Beta: STAGE_PREVIEW, "Private Preview": STAGE_PREVIEW, OSS: STAGE_OSS };
export const SLOTS = ["DARK1", "LIGHT1", "DARK2", "LIGHT2", "ACCENT1", "ACCENT2", "ACCENT3", "ACCENT4", "ACCENT5", "ACCENT6", "HYPERLINK", "FOLLOWED_HYPERLINK"] as const;
export const ROLE: Record<string, string> = { INVERSE, BACKGROUND, INVERSE_ACCENT, PANEL, INVERSE_BLOCK, STAGE_GA, ACCENT_TEXT, STAGE_PREVIEW, MUTED, STAGE_OSS, ACCENT };
export const FOLLOWED = "954F72";
/** 色の役割の名前（JSON に書く名前）→ 何に使うか。テーマの 12 の枠に入る役割は ROLE。 */
const ROLE_COLOR_VALUES = {
  TEXT: "本文の文字",
  BACKGROUND: "本文のページの地",
  INVERSE: "濃い地（表紙と扉の地、結論のバンド、表の見出しの行、コードの箱）",
  PANEL: "パネル、表の 1 行おきの地",
  ACCENT: "アクセント（塗り、番号、太い線、18pt 以上の文字）",
  ACCENT_TEXT: "18pt 未満の強調の文字（キッカー、強調）",
  INVERSE_BLOCK: "扉の中のブロック",
  MUTED: "補助の文字とフッター",
  STAGE_GA: "GA の札の塗り",
  STAGE_PREVIEW: "Beta・Private Preview の札の塗り",
  STAGE_OSS: "OSS の札の塗り",
  STAGE_PUBLIC_PREVIEW: "Public Preview の札の塗り",
  ON_STAGE: "札の文字（OSS の札だけは ON_INVERSE）",
  INVERSE_ACCENT: "濃い地の上の強調、扉の小見出しと副題",
  ACCENT_SOFT: "淡い強調の地",
  ON_ACCENT: "ACCENT の塗りの上の文字",
  HEADING: "本文のページの見出し、カードの見出し、label の文字、表の 1 列目",
  CARD: "カードと表のセルの地",
  RULE: "罫線とカードの枠",
  ON_INVERSE_MUTED: "濃い地の上の補足、表紙と扉のフッター",
  ON_INVERSE: "濃い地の上の文字",
  DECORATION: "章番号（飾り）",
} satisfies Record<string, string>;
export const ROLE_COLORS: Record<string, string> = ROLE_COLOR_VALUES;
export type RoleColor = keyof typeof ROLE_COLOR_VALUES;
export const ROLE_COLOR_NAMES = Object.keys(ROLE_COLOR_VALUES);
/** 組み込みの navy の 12 の枠。テーマが書かない役割はこの色。 */
export const VISUAL: Record<string, string> = {
  ...Object.fromEntries(Object.entries(ROLE).map(([r, s]) => [s, (navy.colors as Record<string, string>)[r]!])),
  FOLLOWED_HYPERLINK: FOLLOWED,
};

/** 色の名前 → 値（spec_color）。 */
export const COLOR_VALUE: Record<string, string> = {
  INVERSE, BACKGROUND, INVERSE_ACCENT, PANEL, INVERSE_BLOCK, STAGE_GA, ACCENT_TEXT, STAGE_PREVIEW, MUTED, STAGE_OSS, ACCENT, ON_INVERSE: WHITE, STAGE_PUBLIC_PREVIEW,
  TEXT, RULE, ACCENT_SOFT, ON_STAGE, DECORATION, HEADING, CARD, ON_INVERSE_MUTED, ON_ACCENT,
};
export const ON_FILL: Record<string, [string, string]> = { INVERSE: ["ON_INVERSE", "INVERSE_ACCENT"], INVERSE_BLOCK: ["ON_INVERSE", "INVERSE_ACCENT"], ACCENT: ["ON_ACCENT", "ON_ACCENT"], STAGE_OSS: ["ON_INVERSE", "ON_INVERSE"] };
// 淡い札の地。濃い地（ON_FILL）と違い、カードの見出しや stat の色は替えない
const ON_STAGE_FILL: Record<string, [string, string]> = { STAGE_GA: ["ON_STAGE", "ON_STAGE"], STAGE_PREVIEW: ["ON_STAGE", "ON_STAGE"], STAGE_PUBLIC_PREVIEW: ["ON_STAGE", "ON_STAGE"] };
/** 地 g の上の文字の色と強調の色（内部の名前）。 */
export const onGround = (g: string | null | undefined): [string, string] => (g && (Object.hasOwn(ON_FILL, g) ? ON_FILL[g] : Object.hasOwn(ON_STAGE_FILL, g) ? ON_STAGE_FILL[g] : null)) || ["TEXT", "ACCENT_TEXT"];
export const B_SERIES: [string, string][] = [["INVERSE", "ON_INVERSE"], ["STAGE_OSS", "ON_INVERSE"], ["STAGE_GA", "ON_STAGE"], ["MUTED", "ON_INVERSE"]];
export const GANTT_STATUS: Record<string, string> = { plan: "INVERSE", tbd: "CARD", done: "PANEL", critical: "ACCENT_SOFT" };
