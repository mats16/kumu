// box 要素 → SceneNode<"estimated">[]（公開語彙・厳密型・SourceOrigin 付き）。
import type { SourceOrigin } from "@kumu/core/origin";
import type { GroupNode, RectPt, SceneNode, ShapeNode } from "@kumu/core/scene";
import { deckShape, SHAPES, type RoleColor } from "../../consts.ts";
import { IN_PT, type PageLayoutContext } from "../context.ts";

export type BoxElementSpec = {
  readonly type: "box";
  readonly id?: string;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly backgroundColor?: RoleColor;
  readonly borderColor?: RoleColor;
  readonly dash?: boolean;
  readonly borderWidth?: number;
  readonly shape?: string;
};

/** box 要素を SceneNode へ変換する（座標は pt、角丸はテーマ cornerRadius をそのまま保持）。 */
export function layoutBoxElement(el: BoxElementSpec, rectIn: RectPt, ctx: PageLayoutContext, origin?: SourceOrigin): SceneNode<"estimated">[] {
  const rect: RectPt = { x: rectIn.x * IN_PT, y: rectIn.y * IN_PT, w: rectIn.w * IN_PT, h: rectIn.h * IN_PT };
  const fill = el.backgroundColor ? ctx.resolveColor(el.backgroundColor) : undefined;
  const strokeColor = el.borderColor ? ctx.resolveColor(el.borderColor) : undefined;
  const stroke = strokeColor
    ? { color: strokeColor, width: ctx.strokeWidth(el.borderColor, el.borderWidth), ...(el.dash ? { dash: "DASH" as const } : {}) }
    : undefined;

  const isPill = el.shape === "pill";
  const shapeType = isPill ? "ROUND_RECTANGLE" : el.shape ? SHAPES[deckShape(el.shape)]! : fill ? "ROUND_RECTANGLE" : "RECTANGLE";
  const cornerRadius = shapeType === "ROUND_RECTANGLE"
    ? (isPill ? Math.min(rect.w, rect.h) / 2 : ctx.theme.radius * IN_PT)
    : undefined;

  const bg: ShapeNode = {
    kind: "shape",
    id: ctx.nextId(),
    rect,
    shapeType,
    ...(cornerRadius !== undefined ? { cornerRadius } : {}),
    ...(fill ? { fill } : {}),
    ...(stroke ? { stroke } : {}),
    ...(origin ? { origin } : {}),
  };

  if (shapeType !== "ROUND_RECTANGLE" || cornerRadius === undefined || cornerRadius <= 0 || (!fill && !stroke)) {
    return [bg];
  }
  // 合成角丸の接続アンカー用透明矩形とグループ化（Google Encoder と 1 対 1 対応）
  const anchor: ShapeNode = {
    kind: "shape",
    id: ctx.nextId(),
    rect,
    shapeType: "RECTANGLE",
    anchor: true,
    ...(origin ? { origin } : {}),
  };
  const group: GroupNode<"estimated"> = {
    kind: "group",
    id: ctx.nextId(),
    role: "box",
    children: [bg, anchor],
    ...(origin ? { origin } : {}),
  };
  return [group];
}
