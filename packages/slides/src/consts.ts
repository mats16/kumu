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
export const NAVY = "DARK1", BG = "LIGHT1", RED_ON_NAVY = "DARK2", PANEL = "LIGHT2";
export const NAVY_BLOCK = "ACCENT1", GA = "ACCENT2", RED_TEXT = "ACCENT3", PREVIEW = "ACCENT4";
export const SUB = "ACCENT5", OSS = "ACCENT6", RED = "HYPERLINK";
export const RED_SOFT = "FFECE8", STAGE_TEXT = "0B2026", DECOR = "6B8089";
export { RULE, TEXT, WHITE };
export const FIXED: Record<string, string> = { TEXT, RULE, RED_SOFT, STAGE_TEXT, DECOR };
export const NAMED: Record<string, string> = { HEAD: NAVY, CARD: WHITE, SUB_ON_NAVY: RULE, ON_RED: WHITE };
export const HEAD = "HEAD", CARD = "CARD", SUB_ON_NAVY = "SUB_ON_NAVY", ON_RED = "ON_RED";
export const BAR_MARK = "ai-deck-factory bar";
export const TONES: Record<string, [string, string, string, string]> = {
  dark: [WHITE, RED_ON_NAVY, DECOR, SUB_ON_NAVY],
  accent: [WHITE, NAVY, NAVY, NAVY],
  light: [HEAD, RED_TEXT, DECOR, SUB],
};
export const PUBLIC_PREVIEW = "99DDC7";
export const STAGE_FILL: Record<string, string> = { GA, "Public Preview": PUBLIC_PREVIEW, Beta: PREVIEW, "Private Preview": PREVIEW, OSS };
export const SLOTS = ["DARK1", "LIGHT1", "DARK2", "LIGHT2", "ACCENT1", "ACCENT2", "ACCENT3", "ACCENT4", "ACCENT5", "ACCENT6", "HYPERLINK", "FOLLOWED_HYPERLINK"] as const;
export const ROLE: Record<string, string> = { NAVY, BG, RED_ON_NAVY, PANEL, NAVY_BLOCK, GA, RED_TEXT, PREVIEW, SUB, OSS, RED };
export const FOLLOWED = "954F72";
/** 役割の名前 → [内部の名前, 何に使うか]。encoder が入れる Google の枠は 内部の名前のまま（consts.ts の ROLE）。 */
const ROLE_COLOR_VALUES = {
  TEXT: ["TEXT", "本文の文字"],
  BACKGROUND: ["BG", "本文のページの地"],
  INVERSE: ["NAVY", "濃い地（表紙と扉の地、結論のバンド、表の見出しの行、コードの箱）"],
  PANEL: ["PANEL", "パネル、表の 1 行おきの地"],
  ACCENT: ["RED", "アクセント（塗り、番号、太い線、18pt 以上の文字）"],
  ACCENT_TEXT: ["RED_TEXT", "18pt 未満の強調の文字（キッカー、強調）"],
  INVERSE_BLOCK: ["NAVY_BLOCK", "扉の中のブロック"],
  MUTED: ["SUB", "補助の文字とフッター"],
  STAGE_GA: ["GA", "GA の札の塗り"],
  STAGE_PREVIEW: ["PREVIEW", "Beta・Private Preview の札の塗り"],
  STAGE_OSS: ["OSS", "OSS の札の塗り"],
  STAGE_PUBLIC_PREVIEW: ["PUBLIC_PREVIEW", "Public Preview の札の塗り"],
  ON_STAGE: ["STAGE_TEXT", "札の文字（OSS の札だけは ON_INVERSE）"],
  INVERSE_ACCENT: ["RED_ON_NAVY", "濃い地の上の強調、扉の小見出しと副題"],
  ACCENT_SOFT: ["RED_SOFT", "淡い強調の地"],
  ON_ACCENT: ["ON_RED", "ACCENT の塗りの上の文字"],
  HEADING: ["HEAD", "本文のページの見出し、カードの見出し、label の文字、表の 1 列目"],
  CARD: ["CARD", "カードと表のセルの地"],
  RULE: ["RULE", "罫線とカードの枠"],
  ON_INVERSE_MUTED: ["SUB_ON_NAVY", "濃い地の上の補足、表紙と扉のフッター"],
  ON_INVERSE: ["WHITE", "濃い地の上の文字"],
  DECORATION: ["DECOR", "章番号（飾り）"],
} satisfies Record<string, [string, string]>;
export const ROLE_COLORS: Record<string, [string, string]> = ROLE_COLOR_VALUES;
export type RoleColor = keyof typeof ROLE_COLOR_VALUES;
export const ROLE_COLOR_NAMES = Object.keys(ROLE_COLOR_VALUES);
const INTERNAL_TO_ROLE: Record<string, string> = Object.fromEntries(Object.entries(ROLE_COLORS).map(([k, [internal]]) => [internal, k]));
/** 組み込みの navy の 12 の枠。テーマが書かない役割はこの色。 */
export const VISUAL: Record<string, string> = {
  ...Object.fromEntries(Object.entries(ROLE).map(([r, s]) => [s, (navy.colors as Record<string, string>)[INTERNAL_TO_ROLE[r]!]!])),
  FOLLOWED_HYPERLINK: FOLLOWED,
};

// ---- JSON のページの形（slides/v1） ----
export const API_VERSION = "slides/v1";
export const KINDS = ["deck", "page", "element", "theme"] as const;
export const COLOR_NAMES = ["NAVY", "BG", "RED_ON_NAVY", "PANEL", "NAVY_BLOCK", "GA", "RED_TEXT", "PREVIEW", "SUB", "OSS", "RED", "WHITE", "PUBLIC_PREVIEW",
  "TEXT", "RULE", "RED_SOFT", "STAGE_TEXT", "DECOR", "HEAD", "CARD", "SUB_ON_NAVY", "ON_RED"] as const;
/** 色の名前 → 値（spec_color）。 */
export const COLOR_VALUE: Record<string, string> = {
  NAVY, BG, RED_ON_NAVY, PANEL, NAVY_BLOCK, GA, RED_TEXT, PREVIEW, SUB, OSS, RED, WHITE, PUBLIC_PREVIEW,
  TEXT, RULE, RED_SOFT, STAGE_TEXT, DECOR, HEAD, CARD, SUB_ON_NAVY, ON_RED,
};
export const ON_FILL: Record<string, [string, string]> = { NAVY: ["WHITE", "RED_ON_NAVY"], NAVY_BLOCK: ["WHITE", "RED_ON_NAVY"], RED: ["ON_RED", "ON_RED"], OSS: ["WHITE", "WHITE"] };
// 淡い札の地。濃い地（ON_FILL）と違い、カードの見出しや stat の色は替えない
const ON_STAGE: Record<string, [string, string]> = { GA: ["STAGE_TEXT", "STAGE_TEXT"], PREVIEW: ["STAGE_TEXT", "STAGE_TEXT"], PUBLIC_PREVIEW: ["STAGE_TEXT", "STAGE_TEXT"] };
/** 地 g の上の文字の色と強調の色（内部の名前）。 */
export const onGround = (g: string | null | undefined): [string, string] => (g && (Object.hasOwn(ON_FILL, g) ? ON_FILL[g] : Object.hasOwn(ON_STAGE, g) ? ON_STAGE[g] : null)) || ["TEXT", "RED_TEXT"];
const ALIGN_VALUES = { left: "START", center: "CENTER", right: "END" }, VALIGN_VALUES = { top: "TOP", middle: "MIDDLE", bottom: "BOTTOM" };
export const ALIGN: Record<string, string> = ALIGN_VALUES;
export const VALIGN: Record<string, string> = VALIGN_VALUES;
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
export const B_SERIES: [string, string][] = [["NAVY", "WHITE"], ["OSS", "WHITE"], ["GA", "STAGE_TEXT"], ["SUB", "WHITE"]];
export const TABLE_BORDERS = ["rows", "grid", "none"] as const;
export const SITE: Record<string, number> = { top: 0, left: 1, bottom: 2, right: 3 };
export const CONNECT = ["text", "tag", "card", "stat", "code", "box"] as const;
export const OUTLINE = ["text", "box"] as const;
export const NO_SIZE = ["icon", "num", "arrow"] as const;
export const VALIGN_LAST = '"valign": "middle" は、ページの本文の最後の row だけに書ける（余った高さの真ん中に置く）';
export const CONTAINERS = ["row", "stack", "grid", "frame", "flow"] as const;
export const NO_ESC = [...CONTAINERS, "list"] as const;
export const NO_H = ["row", "stack", "grid", "gantt", "list", "flow"] as const;
export const STRETCH = ["card", "stat", "box", "tag", "code", "frame", "stack"] as const;
export const GANTT_STATUS: Record<string, string> = { plan: "NAVY", tbd: "CARD", done: "PANEL", critical: "RED_SOFT" };
export const HEAD_PT = 11;
export const CARD_DOWN = 0.09, CARD_END = 0.13;
