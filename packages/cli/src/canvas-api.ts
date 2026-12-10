// Canvas の Node 用入口。書体・画像の埋め込みは既存のスライドと共有する。
import { compileCanvas as compile, type CanvasCompileOptions, type CanvasCompileResult } from "@kumu/canvas-core/compile-canvas";
import { canvasResources, type CanvasScene } from "@kumu/core/canvas";
import { overlayFs } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { fontsCacheDir } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { deckFonts, imageResolver, toCanvasHtml } from "@kumu/slides-render/html";
import { renderCanvasToSvg, type SceneSvgOptions } from "@kumu/slides-render/scene-svg";
import { rasterize, sizeSvg, svgToPng, type FontFile } from "@kumu/slides-render/raster";
export type { CanvasCompileOptions, CanvasCompileResult, CanvasScene };
export function compileCanvas(input: string | Record<string, unknown>, options: CanvasCompileOptions = {}): Promise<CanvasCompileResult> {
  return compile(input, { ...options, fs: options.fs ?? nodeFs() });
}
export async function htmlCanvas(input: string | Record<string, unknown>, options: CanvasCompileOptions & { fontsDir?: string; iconsDir?: string | null } = {}): Promise<string> {
  const fs = overlayFs(options.fs ?? nodeFs(), options.files), result = await compileCanvas(input, { ...options, fs });
  if (!result.canvas) throw new KumuError(result.diagnostics.map((d) => d.message).join("\n"));
  const resources = canvasResources(result.canvas), fonts = await deckFonts(options.fontsDir ?? fontsCacheDir(), resources);
  const resolveImage = await imageResolver(resources, fs, fetch, { iconsDir: options.iconsDir });
  return toCanvasHtml(result.canvas, { fonts, resolveImage });
}
export async function renderCanvasImage(canvas: CanvasScene, options: Omit<SceneSvgOptions, "fonts"> & { fonts: FontFile[]; crop?: string; format?: "webp" | "png" | "svg" }): Promise<{ data: Uint8Array; width: number; height: number; scale: number; warnings: string[] }> {
  const warnings: string[] = [], { fonts, ...svgOptions } = options;
  const svg = renderCanvasToSvg(canvas, { ...svgOptions, warnings });
  const rect = options.crop && [...canvas.nodes, ...canvas.groups].find((n) => n.id === options.crop)?.rect;
  const w = rect ? rect.w + 24 : canvas.width, h = rect ? rect.h + 24 : canvas.height;
  const scale = Math.min(2, 16383 / Math.max(w, h));
  const width = Math.max(1, Math.floor(w * scale)), height = Math.max(1, Math.floor(h * scale));
  const sized = sizeSvg(svg, [width, height]);
  const data = options.format === "svg" ? new TextEncoder().encode(svg) : options.format === "png" ? await svgToPng(sized, fonts, width) : await rasterize(sized, { size: [width, height], fonts });
  return { data, width, height, scale, warnings };
}
