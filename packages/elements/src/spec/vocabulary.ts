// 部品とテーマに書ける値。寸法と配置は出力先で決める。
export const ALIGN_KEYS = ["left", "center", "right"] as const;
export const VALIGN_KEYS = ["top", "middle", "bottom"] as const;
export const SHAPE_KEYS = ["rectangle", "round-rectangle", "ellipse", "chevron", "home-plate", "folded-corner", "can"] as const;
export const NUM_KEYS = ["xsmall", "small", "medium", "large"] as const;
export const NUM_SHAPES = ["ellipse", "round-rectangle"] as const;
/** card・tag の JSON の shape の値。pill は短い辺の半分の丸み。 */
export const BOX_SHAPES = ["rectangle", "round-rectangle", "pill"] as const;
/** takeaway・code・stat・gantt の JSON の shape の値。 */
export const RECT_SHAPES = ["rectangle", "round-rectangle"] as const;
export const API_VERSION = "slides/v1";
export const B_VMAX = 1e15;
export const TABLE_BORDERS = ["rows", "grid", "none"] as const;
export const NO_SIZE = ["icon", "num", "arrow"] as const;
export const NO_H = ["row", "stack", "grid", "gantt", "list", "flow"] as const;
