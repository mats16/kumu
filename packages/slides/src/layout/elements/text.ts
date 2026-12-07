// text 要素 → SceneNode<"estimated">[]（公開語彙・厳密型・SourceOrigin 付き）。
// 行数見積もり・文節 \v 挿入は既存 @kumu/core/text を使い、環境非依存の SceneDeck<"estimated"> を生成する（契約 1）。
import { FONT } from "@kumu/core/brand";
import type { SourceOrigin } from "@kumu/core/origin";
import type { GroupNode, RectPt, SceneNode, ShapeNode, TextNode } from "@kumu/core/scene";
import { ALIGN, deckShape, INSET, onGround, ROLE_COLORS, SHAPES, VALIGN, type RoleColor } from "../../consts.ts";
import { specTextH, textFrame } from "../../measure.ts";
import { specBullets, specColor, specMd, specPlain } from "../../spec/md.ts";
import { IN_PT, type PageLayoutContext } from "../context.ts";

export type TextElementSpec = {
  readonly type: "text";
  readonly id?: string;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly text: string;
  readonly fontSize?: number;
  readonly color?: RoleColor;
  readonly bold?: boolean;
  readonly align?: "left" | "center" | "right";
  readonly valign?: "top" | "middle" | "bottom";
  readonly mono?: boolean;
  readonly padding?: number;
  readonly lineSpacing?: number;
  readonly paragraphSpacing?: number;
  readonly backgroundColor?: RoleColor;
  readonly borderColor?: RoleColor;
  readonly dash?: boolean;
  readonly borderWidth?: number;
  readonly shape?: string;
};

/** text 要素の自動高さを in 単位で見積もる（SpecPage.measure と同一式）。 */
export function measureTextHeightIn(el: TextElementSpec, wIn: number, ctx: PageLayoutContext, loc: string): number {
  if (el.h !== undefined) return el.h;
  const size = el.fontSize ?? 11;
  const [s, bul] = specBullets(el.text, `${loc}（text）`);
  const boxed = Boolean(el.backgroundColor || el.borderColor);
  const center = (el.align ?? "left") === "center";
  const inner = boxed && !center && el.shape !== "ellipse" ? Math.max((el.padding ?? size / 72) - INSET, 0) : 0;
  const avail = (boxed ? wIn - 2 * INSET - 2 * inner : wIn) - (bul ? (size * 1.3) / 72 : 0);
  const body = specTextH(specMd(s, undefined, loc), avail, size, el.lineSpacing ?? null, el.paragraphSpacing ?? 0, el.mono ?? false, el.bold ?? false, false, ctx.theme.metrics);
  return body + (boxed ? (2 * size) / 72 + 0.1 : 0.02);
}

/** text 要素を SceneNode<"estimated">[] へ変換する。 */
export function layoutTextElement(
  el: TextElementSpec,
  rectIn: RectPt,
  pageBgInternal: string | null,
  ctx: PageLayoutContext,
  loc: string,
  origin?: SourceOrigin,
): SceneNode<"estimated">[] {
  const boxed = Boolean(el.backgroundColor || el.borderColor);
  const groundInternal = el.backgroundColor ? ROLE_COLORS[el.backgroundColor]![0] : pageBgInternal;
  const [onInternal, emphInternal] = onGround(groundInternal);
  const [s, bul] = specBullets(el.text, `${loc}（text）`);
  const parts = specMd(s, specColor(emphInternal), loc);
  const fontSize = el.fontSize ?? 11;
  const align = ALIGN[el.align ?? "left"] as "START" | "CENTER" | "END";
  const valign = VALIGN[el.valign ?? (boxed ? "middle" : "top")] as "TOP" | "MIDDLE" | "BOTTOM";
  const fill = el.backgroundColor ? ctx.resolveColor(el.backgroundColor) : undefined;
  const strokeColor = el.borderColor ? ctx.resolveColor(el.borderColor) : undefined;
  const stroke = strokeColor
    ? { color: strokeColor, width: ctx.strokeWidth(el.borderColor, el.borderWidth), ...(el.dash ? { dash: "DASH" as const } : {}) }
    : undefined;
  const textColor = el.color ? ctx.resolveColor(el.color) : ctx.resolveColor(onInternal);
  const isPill = el.shape === "pill";
  const shapeType = isPill ? "ROUND_RECTANGLE" : el.shape ? SHAPES[deckShape(el.shape)]! : fill ? "ROUND_RECTANGLE" : "RECTANGLE";

  const frame = textFrame(
    {
      x: rectIn.x, y: rectIn.y, w: rectIn.w, h: rectIn.h,
      parts, size: fontSize, spacing: el.lineSpacing ?? null, align,
      fill: fill ? fill.hex : null, line: stroke ? stroke.color.hex : null,
      kind: el.shape ? shapeType : null, edge: !boxed, pad: el.padding ?? null, bullets: bul,
    },
    ctx.theme.metrics,
  );

  if (!specPlain(parts)) {
    if (!fill && !stroke) return [];
    const bgRect: RectPt = { x: frame.x * IN_PT, y: frame.y * IN_PT, w: frame.w * IN_PT, h: frame.h * IN_PT };
    const cornerRadius = shapeType === "ROUND_RECTANGLE" ? (isPill ? Math.min(bgRect.w, bgRect.h) / 2 : ctx.theme.radius * IN_PT) : undefined;
    return [{ kind: "shape", id: ctx.nextId(), rect: bgRect, shapeType, ...(cornerRadius !== undefined ? { cornerRadius } : {}), ...(fill ? { fill } : {}), ...(stroke ? { stroke } : {}), ...(origin ? { origin } : {}) }];
  }

  const { paragraphs } = ctx.buildParagraphs(parts, {
    availIn: frame.avail,
    fontSize,
    bold: el.bold ?? false,
    color: textColor,
    align,
    lineSpacing: frame.spacing,
    paragraphSpacing: el.paragraphSpacing,
    mono: el.mono,
    bullets: bul,
    origin,
  });

  const fi = frame.ring ? 0 : frame.inner;
  const textRect: RectPt = { x: (frame.x + fi) * IN_PT, y: frame.y * IN_PT, w: (frame.w - 2 * fi) * IN_PT, h: frame.h * IN_PT };
  const textNode: TextNode<"estimated"> = {
    kind: "text",
    id: ctx.nextId(),
    rect: textRect,
    valign,
    paragraphs,
    lines: undefined,
    baseStyle: { fontFamily: FONT, fontSize, bold: el.bold ?? false, color: textColor, ...(el.mono ? { mono: true } : {}) },
    ...(origin ? { origin } : {}),
  };

  if (!fill && !stroke) return [textNode];

  const [bx, by, bw, bh] = frame.ring ?? [frame.x, frame.y, frame.w, frame.h];
  const bgRect: RectPt = { x: bx * IN_PT, y: by * IN_PT, w: bw * IN_PT, h: bh * IN_PT };
  const cornerRadius = shapeType === "ROUND_RECTANGLE" ? (isPill ? Math.min(bgRect.w, bgRect.h) / 2 : ctx.theme.radius * IN_PT) : undefined;
  const bgShape: ShapeNode = {
    kind: "shape",
    id: ctx.nextId(),
    rect: bgRect,
    shapeType,
    ...(cornerRadius !== undefined ? { cornerRadius } : {}),
    ...(fill ? { fill } : {}),
    ...(stroke ? { stroke } : {}),
    ...(origin ? { origin } : {}),
  };

  const children: SceneNode<"estimated">[] = [bgShape];
  if (shapeType === "ROUND_RECTANGLE" && cornerRadius !== undefined && cornerRadius > 0 && !frame.ring && frame.inner > 0) {
    children.push({ kind: "shape", id: ctx.nextId(), rect: bgRect, shapeType: "RECTANGLE", anchor: true, ...(origin ? { origin } : {}) });
  }
  children.push(textNode);

  const group: GroupNode<"estimated"> = {
    kind: "group",
    id: ctx.nextId(),
    children,
    ...(origin ? { origin } : {}),
  };
  return [group];
}
