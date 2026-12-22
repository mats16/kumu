import type { ALIGN_KEYS, NUM_KEYS, SHAPE_KEYS, VALIGN_KEYS } from "@kumu/elements/spec/vocabulary";

// スライドの寸法（in、文字は pt）とプレゼンテーションの値。
export const BLANK = "Content E - Blank";
export const COPYRIGHT_PT = 9;
export const EMU = 914400;
export const INSET = 0.1;
export const PAD = 0.08;
export const TERM_BAR = 0.3, TERM_GAP = 6;
export const TERM_LIGHTS = ["FF5F57", "FEBC2E", "28C840"] as const;
export const X = 0.6, W = 12.13; // 版面のほかの位置は layouts.ts（テーマの pageLayouts・footer で変わる）
export const BAND_PAD_X = 0.25, BAND_PAD_Y = 0.2;
const NUM_VALUES = { xsmall: [0.22, 9], small: [0.3, 11], medium: [0.36, 14], large: [0.48, 18] } satisfies Record<(typeof NUM_KEYS)[number], [number, number]>;
export const NUM: Record<string, [number, number]> = NUM_VALUES;
export const CORNERS = ["round", "square", "pill"] as const;
/** カードの帯（edge）を置ける辺と、帯の太さ（in）。 */
export const CARD_EDGES = ["left", "top"] as const;
export const CARD_EDGE_W = 0.06;
export const PILL_MAX = 1.2;
export const EMPH_PT = 2;
export const BAR_MARK = "kumu bar";
export const KINDS = ["deck", "page", "element", "theme"] as const;
const ALIGN_VALUES = { left: "START", center: "CENTER", right: "END" } as const satisfies Record<(typeof ALIGN_KEYS)[number], string>;
const VALIGN_VALUES = { top: "TOP", middle: "MIDDLE", bottom: "BOTTOM" } as const satisfies Record<(typeof VALIGN_KEYS)[number], string>;
export const ALIGN: Record<string, (typeof ALIGN_VALUES)[keyof typeof ALIGN_VALUES]> = ALIGN_VALUES;
export const VALIGN: Record<string, (typeof VALIGN_VALUES)[keyof typeof VALIGN_VALUES]> = VALIGN_VALUES;
const SHAPE_VALUES = { rectangle: "RECTANGLE", "round-rectangle": "ROUND_RECTANGLE", ellipse: "ELLIPSE", chevron: "CHEVRON", "home-plate": "HOME_PLATE", "folded-corner": "FOLDED_CORNER", can: "CAN" } as const satisfies Record<(typeof SHAPE_KEYS)[number], string>;
export const SHAPES: Record<string, string> = SHAPE_VALUES;
export const GAP_BODY = 0.3, GAP = 0.24, GAP_ARROW = 0.6, ARROW_PAD = 0.08;
export const BOX_IN = 0.08;
export const EDGED = ["card", "box", "tag", "code", "stat", "table"] as const;
export const MARK_CLEAR = 0.03, U_GAP = 0.25, NUM_END = 0.15, HEAD_IN = 0.09, LABEL_GAP = 0.04;
// SVG の矢じりは最小 4 pt。軸にも矢じりと同じ長さを残す。
export const minArrowSpan = (weight = 1.25): number => 2 * Math.max(HEAD_IN * weight, 4 / 72);
export const MARK = 0.36, MARK_IMG = 0.5, MARK_IN = 0.18, MARK_GAP = 0.14;
export const STAT_PAD = 0.2, HEAD_GAP = 0.06;
export const LIST_GAP = 0.16;
export const MARK_TOP = 0.29, MARK_END = 0.22;
export const G_HEAD = 2.2, G_NOTE = 2.4, G_COL = 1.0, G_COL_MIN = 0.4, G_BAR = 0.42, G_LANE = 0.06, G_PAD = 0.1, G_INSET = 0.04;
export const G_MARK = 0.2, G_MARK_GAP = 0.06;
export const B_H = 2.6, B_LABEL = 0.3, B_FILL = 0.6, B_MAX = 1.2, B_ROW = 0.42, B_BAR = 0.28, B_LINE = 0.8, B_LINE_GAP = 0.1, B_DOT = 0.1;
export const B_GROUP = 0.8, B_GAP = 0.04, B_SEG = 0.02, B_KEY = 0.14, B_KEY_GAP = 0.24;
export const B_DRAW = 1e-4;
export const SITE: Record<string, number> = { top: 0, left: 1, bottom: 2, right: 3 };
export const CONNECT = ["text", "tag", "card", "stat", "code", "box"] as const;
export const OUTLINE = ["text", "box"] as const;
export const VALIGN_LAST = 'Only the last row in the page body supports "valign": "middle" to center it in the remaining space';
export const CONTAINERS = ["row", "stack", "grid", "frame", "group", "flow"] as const;
export const STRETCH = ["card", "stat", "box", "tag", "code", "frame", "stack"] as const;
export const HEAD_PT = 11;
export const CARD_DOWN = 0.09, CARD_END = 0.13;
export const CORNER_RADIUS = 0.1;
