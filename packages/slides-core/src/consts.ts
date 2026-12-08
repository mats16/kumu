// 版面・色の役割・部品の定数。
import { RULE, TEXT, WHITE } from "@kumu/core/brand";
import navy from "../themes/navy.json" with { type: "json" };

export const BLANK = "Content E - Blank";
export const COPYRIGHT_PT = 9;
export const EMU = 914400;
export const INSET = 0.1;
export const PAD = 0.08;
export const CORNER_RADIUS = 0.1;
export const TERM_BAR = 0.3, TERM_GAP = 6;
export const TERM_LIGHTS = ["FF5F57", "FEBC2E", "28C840"] as const;
export const X = 0.6, W = 12.13; // 版面のほかの位置は layouts.ts（テーマの pageLayouts・footer で変わる）
export const BAND_PAD_X = 0.25, BAND_PAD_Y = 0.2;
const NUM_VALUES = { xsmall: [0.22, 9], small: [0.3, 11], medium: [0.36, 14], large: [0.48, 18] } satisfies Record<string, [number, number]>;
export const NUM: Record<string, [number, number]> = NUM_VALUES;
export const NUM_KEYS = Object.keys(NUM_VALUES) as (keyof typeof NUM_VALUES)[];
export const NUM_SHAPES = ["ellipse", "round_rectangle"] as const;
export const CORNERS = ["round", "square", "pill"] as const;
/** カードの帯（edge）を置ける辺と、帯の太さ（in）。 */
export const CARD_EDGES = ["left", "top"] as const;
export const CARD_EDGE_W = 0.06;
/** card・tag の JSON の shape の値。pill は短い辺の半分の丸み。 */
export const BOX_SHAPES = ["rectangle", "round-rectangle", "pill"] as const;
/** takeaway・code・stat・gantt の JSON の shape の値。 */
export const RECT_SHAPES = ["rectangle", "round-rectangle"] as const;
export const PILL_MAX = 1.2;
export const EMPH_PT = 2;

// ---- 色の役割。テーマの色の枠の名前 ----
export const INVERSE = "DARK1", BACKGROUND = "LIGHT1", INVERSE_ACCENT = "DARK2", PANEL = "LIGHT2";
export const INVERSE_BLOCK = "ACCENT1", STAGE_GA = "ACCENT2", ACCENT_TEXT = "ACCENT3", STAGE_PREVIEW = "ACCENT4";
export const MUTED = "ACCENT5", STAGE_OSS = "ACCENT6", ACCENT = "HYPERLINK";
export const ACCENT_SOFT = "FFECE8", ON_STAGE = "0B2026", DECORATION = "6B8089";
export { RULE, TEXT, WHITE };
export const FIXED: Record<string, string> = { TEXT, RULE, ACCENT_SOFT, ON_STAGE, DECORATION };
export const NAMED: Record<string, string> = { HEADING: INVERSE, CARD: WHITE, ON_INVERSE_MUTED: RULE, ON_ACCENT: WHITE };
export const HEADING = "HEADING", CARD = "CARD", ON_INVERSE_MUTED = "ON_INVERSE_MUTED", ON_ACCENT = "ON_ACCENT";
export const BAR_MARK = "kumu bar";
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

// ---- JSON のページの形（slides/v1） ----
export const API_VERSION = "slides/v1";
export const KINDS = ["deck", "page", "element", "theme"] as const;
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
const ALIGN_VALUES = { left: "START", center: "CENTER", right: "END" } as const, VALIGN_VALUES = { top: "TOP", middle: "MIDDLE", bottom: "BOTTOM" } as const;
export const ALIGN: Record<string, (typeof ALIGN_VALUES)[keyof typeof ALIGN_VALUES]> = ALIGN_VALUES;
export const VALIGN: Record<string, (typeof VALIGN_VALUES)[keyof typeof VALIGN_VALUES]> = VALIGN_VALUES;
export const ALIGN_KEYS = Object.keys(ALIGN_VALUES) as (keyof typeof ALIGN_VALUES)[];
export const VALIGN_KEYS = Object.keys(VALIGN_VALUES) as (keyof typeof VALIGN_VALUES)[];
const SHAPE_NAMES = ["RECTANGLE", "ROUND_RECTANGLE", "ELLIPSE", "CHEVRON", "HOME_PLATE", "FOLDED_CORNER", "CAN"] as const;
export const SHAPES: Record<string, string> = Object.fromEntries(SHAPE_NAMES.map((k) => [k.toLowerCase(), k]));
export const SHAPE_KEYS = Object.keys(SHAPES) as Lowercase<(typeof SHAPE_NAMES)[number]>[];
/** JSON の shape の値（kebab-case）を、Deck の引数（Python から写した snake_case）にする。 */
export const deckShape = (s: string): string => s.replaceAll("-", "_");
type Kebab<S extends string> = S extends `${infer A}_${infer B}` ? `${A}-${Kebab<B>}` : S;
export const kebab = <S extends string>(s: S): Kebab<S> => s.replaceAll("_", "-") as Kebab<S>;
export const GAP_BODY = 0.3, GAP = 0.24, GAP_ARROW = 0.6, ARROW_PAD = 0.08;
export const BOX_IN = 0.08;
export const EDGED = ["card", "box", "tag", "code", "stat", "table"] as const;
export const MARK_CLEAR = 0.03, U_GAP = 0.25, NUM_END = 0.15, HEAD_IN = 0.09, LABEL_GAP = 0.04;
export const MARK = 0.36, MARK_IMG = 0.5, MARK_IN = 0.18, MARK_GAP = 0.14;
export const STAT_PAD = 0.2, HEAD_GAP = 0.06;
export const LIST_GAP = 0.16;
export const MARK_TOP = 0.29, MARK_END = 0.22;
export const G_HEAD = 2.2, G_NOTE = 2.4, G_COL = 1.0, G_COL_MIN = 0.4, G_BAR = 0.42, G_LANE = 0.06, G_PAD = 0.1, G_INSET = 0.04, G_GROW = 0.4;
export const G_MARK = 0.2, G_MARK_GAP = 0.06;
export const B_H = 2.6, B_LABEL = 0.3, B_FILL = 0.6, B_MAX = 1.2, B_ROW = 0.42, B_BAR = 0.28, B_LINE = 0.8, B_LINE_GAP = 0.1, B_DOT = 0.1;
export const B_GROUP = 0.8, B_GAP = 0.04, B_SEG = 0.02, B_KEY = 0.14, B_KEY_GAP = 0.24;
export const B_VMAX = 1e15, B_DRAW = 1e-4;
export const B_SERIES: [string, string][] = [["INVERSE", "ON_INVERSE"], ["STAGE_OSS", "ON_INVERSE"], ["STAGE_GA", "ON_STAGE"], ["MUTED", "ON_INVERSE"]];
export const TABLE_BORDERS = ["rows", "grid", "none"] as const;
export const SITE: Record<string, number> = { top: 0, left: 1, bottom: 2, right: 3 };
export const CONNECT = ["text", "tag", "card", "stat", "code", "box"] as const;
export const OUTLINE = ["text", "box"] as const;
export const NO_SIZE = ["icon", "num", "arrow"] as const;
export const VALIGN_LAST = '"valign": "middle" は、ページの本文の最後の row だけに書ける（余った高さの真ん中に置く）';
export const CONTAINERS = ["row", "stack", "grid", "frame", "flow"] as const;
export const NO_H = ["row", "stack", "grid", "gantt", "list", "flow"] as const;
export const STRETCH = ["card", "stat", "box", "tag", "code", "frame", "stack"] as const;
export const GANTT_STATUS: Record<string, string> = { plan: "INVERSE", tbd: "CARD", done: "PANEL", critical: "ACCENT_SOFT" };
export const HEAD_PT = 11;
export const CARD_DOWN = 0.09, CARD_END = 0.13;
