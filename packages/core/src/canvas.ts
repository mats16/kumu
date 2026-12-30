// Canvas は箱の中身を計測してから箱と線を配置する。ビューアーでは行を組み直さない。
import type { AccentBar } from "./accent-bar.ts";
import type { ResolvedColor, SceneDiagnostic } from "./scene.ts";

export type RectPt = { x: number; y: number; w: number; h: number };
export type CanvasPiece = { text: string; fontSize: number; color: string; bold?: boolean; href?: string };
export type CanvasLine = { pieces: CanvasPiece[]; w: number; baseline: number };
export type CanvasText = {
  kind: "text"; rect: RectPt; lines: CanvasLine[]; font: string; align?: "left" | "center" | "right";
};
export type CanvasGraphic =
  | CanvasText
  | { kind: "shape"; rect: RectPt; fill?: string; stroke?: string; strokeWidth?: number; cornerRadius?: number; accentBar?: AccentBar; dashed?: boolean }
  | { kind: "image"; rect: RectPt; ref: string; alt?: string; fit?: "cover" | "contain" }
  | { kind: "icon"; rect: RectPt; name: string; color: ResolvedColor }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean }
  | { kind: "table"; rect: RectPt; rowHeights: number[]; children: CanvasGraphic[] }
  | { kind: "group"; transform: [number, number, number, number, number, number]; children: CanvasGraphic[] };

export type CanvasItem = { id: string; group?: string; rect: RectPt; nodes: CanvasGraphic[] };
export type CanvasEdge = {
  id: string; from: string; to: string; points: { x: number; y: number }[]; curved: boolean;
  color: ResolvedColor; width: number; dash: boolean; arrowhead: boolean; label: CanvasGraphic[];
};
export type CanvasLayout = { layout: "flow" | "mindmap"; direction: "right" | "down" };
export type CanvasLayoutControls = CanvasLayout & { resolve(view: CanvasLayout): Promise<CanvasScene> };
export type CanvasScene = {
  title: string;
  width: number; height: number; background: ResolvedColor; font: string; mono: string;
  nodes: CanvasItem[]; groups: CanvasItem[]; edges: CanvasEdge[]; diagnostics: SceneDiagnostic[];
};

export function* canvasGraphics(canvas: CanvasScene): Iterable<CanvasGraphic> {
  function* walk(nodes: CanvasGraphic[]): Iterable<CanvasGraphic> {
    for (const node of nodes) {
      if ("children" in node) yield* walk(node.children);
      else yield node;
    }
  }
  for (const group of canvas.groups) yield* walk(group.nodes);
  for (const item of canvas.nodes) yield* walk(item.nodes);
  for (const edge of canvas.edges) yield* walk(edge.label);
}
