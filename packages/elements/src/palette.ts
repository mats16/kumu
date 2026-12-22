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
  TEXT: "Body text",
  BACKGROUND: "Background of body pages",
  INVERSE: "Dark backgrounds for covers, dividers, takeaways, table headers and code blocks",
  PANEL: "Panels and alternating table rows",
  ACCENT: "Accent fills, numbers, thick lines and type at least 18 pt",
  ACCENT_TEXT: "Emphasized text below 18 pt, including kickers",
  INVERSE_BLOCK: "Blocks on dividers",
  MUTED: "Secondary text and footers",
  STAGE_GA: "GA badge fill",
  STAGE_PREVIEW: "Beta and Private Preview badge fill",
  STAGE_OSS: "OSS badge fill",
  STAGE_PUBLIC_PREVIEW: "Public Preview badge fill",
  ON_STAGE: "Badge text except OSS, which uses ON_INVERSE",
  INVERSE_ACCENT: "Emphasis on dark backgrounds, divider headings and subtitles",
  ACCENT_SOFT: "Light accent background",
  ON_ACCENT: "Text on ACCENT",
  HEADING: "Body page and card headings, label text and first table column",
  CARD: "Card and table cell backgrounds",
  RULE: "Rules and card borders",
  ON_INVERSE_MUTED: "Secondary text on dark backgrounds and footers on covers and dividers",
  ON_INVERSE: "Text on dark backgrounds",
  DECORATION: "Decorative chapter numbers",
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
export const ON_FILL: Record<string, [RoleColor, RoleColor]> = { INVERSE: ["ON_INVERSE", "INVERSE_ACCENT"], INVERSE_BLOCK: ["ON_INVERSE", "INVERSE_ACCENT"], ACCENT: ["ON_ACCENT", "ON_ACCENT"], STAGE_OSS: ["ON_INVERSE", "ON_INVERSE"] };
// 淡い札の地。濃い地（ON_FILL）と違い、カードの見出しや stat の色は替えない
const ON_STAGE_FILL: Record<string, [RoleColor, RoleColor]> = { STAGE_GA: ["ON_STAGE", "ON_STAGE"], STAGE_PREVIEW: ["ON_STAGE", "ON_STAGE"], STAGE_PUBLIC_PREVIEW: ["ON_STAGE", "ON_STAGE"] };
/** 地 g の上の文字の色と強調の色（内部の名前）。 */
export const onGround = (g: string | null | undefined): [RoleColor, RoleColor] => (g && (Object.hasOwn(ON_FILL, g) ? ON_FILL[g] : Object.hasOwn(ON_STAGE_FILL, g) ? ON_STAGE_FILL[g] : null)) || ["TEXT", "ACCENT_TEXT"];
export const B_SERIES: [string, string][] = [["INVERSE", "ON_INVERSE"], ["STAGE_OSS", "ON_INVERSE"], ["STAGE_GA", "ON_STAGE"], ["MUTED", "ON_INVERSE"]];
export const GANTT_STATUS: Record<string, string> = { plan: "INVERSE", tbd: "CARD", done: "PANEL", critical: "ACCENT_SOFT" };
