// Canvas は行と寸法を確定してから配置する。描画側は再改行しない。
import type { RectPt, ResolvedColor, SceneDeck, SceneDiagnostic, SceneNode } from "./scene.ts";
import { SCENE_FORMAT } from "./scene.ts";
export const CANVAS_FORMAT = "kumu-canvas/1" as const;
export type CanvasItem = { id: string; group?: string; rect: RectPt; nodes: SceneNode<"resolved">[] };
export type CanvasEdge = {
  id: string; from: string; to: string; points: { x: number; y: number }[]; curved: boolean;
  color: ResolvedColor; width: number; dash: boolean; arrowhead: boolean; label: SceneNode<"resolved">[];
};
export type CanvasScene = {
  format: typeof CANVAS_FORMAT; textLayout: "resolved"; title: string;
  width: number; height: number; background: ResolvedColor; font: string; mono: string;
  nodes: CanvasItem[]; groups: CanvasItem[]; edges: CanvasEdge[]; diagnostics: SceneDiagnostic[];
};
/** 書体と画像の収集にだけ使う。Canvas の配置や矢印をページへ変換するものではない。 */
export function canvasResources(canvas: CanvasScene): SceneDeck<"resolved"> {
  return {
    format: SCENE_FORMAT, textLayout: "resolved", title: canvas.title,
    pageSize: { w: canvas.width, h: canvas.height }, font: canvas.font, mono: canvas.mono,
    copyright: "", themeName: "canvas", cornerRadius: 0, composer: "default", pages: [{ id: "canvas", pageLayout: "page", notes: "", footer: false, nodes: [...canvas.groups, ...canvas.nodes].flatMap((n) => n.nodes).concat(canvas.edges.flatMap((e) => e.label)) }],
    diagnostics: canvas.diagnostics,
  };
}
