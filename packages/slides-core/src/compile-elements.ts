// ページの残り領域に依存せず、独立した部品を組む。
import { KumuError } from "@kumu/core/errors";
import { cloneWithOrigins, getOrigin } from "@kumu/core/origin";
import { memoryFs, type VirtualFS } from "@kumu/core/fs";
import type { SceneNode, SceneDiagnostic } from "@kumu/core/scene";
import { composerCardShape, expandBody, resolveComposer, type Composer } from "./composer.ts";
import { SceneBuilder } from "./layout/scene-builder.ts";
import { createSpecEnv, SpecPage } from "./spec/page.ts";
import { placeItems } from "./spec/elements/container.ts";
import { connectArrows } from "./spec/elements/arrow.ts";
import { draw } from "./spec/draw.ts";
import { isDict } from "./spec/schema.ts";
import { DEFAULT_THEME_CONTEXT, type ThemeContext } from "./theme.ts";
import { BACKGROUND } from "./consts.ts";

export function compileElements(elements: unknown[], o: { width: number; theme?: ThemeContext; fs?: VirtualFS; base?: string; assetsDirs?: string[]; composer?: string | Composer }): { nodes: SceneNode<"estimated">[]; height: number; diagnostics: SceneDiagnostic[] } {
  const theme = o.theme ?? DEFAULT_THEME_CONTEXT, fs = o.fs ?? memoryFs(), composer = resolveComposer(o.composer);
  const { body, origins } = expandBody({ body: cloneWithOrigins(elements) }, "canvas", false, composer, null, theme);
  const check = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(check); return; }
    if (!isDict(value)) return;
    if (value.type === "row" && value.valign === "middle") throw new KumuError('Canvas の row.valign: middle は使えない。valign を外す（Canvas にページの残り領域はない）', getOrigin(value));
    if (value.type === "spotlight") throw new KumuError("Canvas に spotlight は使えない。強調する部品をノードに書く", getOrigin(value));
    if (["row", "stack", "grid", "frame"].includes(value.type)) check(value.items);
  };
  check(body.body);
  const env = createSpecEnv({ theme, fs, badgeShape: () => composerCardShape(composer, theme), asset: (p) => {
    for (const dir of o.assetsDirs ?? []) {
      const file = fs.isAbsolute(dir) ? fs.join(dir, p) : fs.join(o.base ?? fs.cwd(), dir, p);
      if (fs.exists(file)) return file;
    }
    throw new KumuError(`assets にない: ${p}（assetsDirs に素材のフォルダを渡す）`);
  } });
  const sp = new SpecPage(o.base ?? fs.cwd(), BACKGROUND, env);
  sp.origins = [origins];
  sp.quiet = new Set(composer.quiet);
  body.body.forEach((e: unknown, i: number) => sp.check(e, `canvas.body[${i}]`, false));
  const width = Math.max(o.width, ...body.body.map((e: import("./spec/page.ts").SpecElement) => sp.fixedW(e) ?? 0));
  const height = placeItems(sp, body.body, 0, 0, width, 0.18, "canvas.body");
  connectArrows(sp);
  const builder = new SceneBuilder("canvas", { theme, fs, logWarnings: false });
  const sid = builder.slide({ foot: false });
  for (const call of sp.out) { builder.currentOrigin = getOrigin(call); builder.at = call.loc; draw(builder, sid, call); }
  const scene = builder.build("canvas");
  const nodes = [...scene.pages[0]!.nodes];
  const links = (n: SceneNode): void => {
    if (n.kind === "group") n.children.forEach(links);
    const ps = n.kind === "text" ? n.paragraphs : n.kind === "table" ? n.cells.flatMap((c) => c.paragraphs) : [];
    if ((n.kind === "shape" && n.link && !("url" in n.link)) || ps.some((p) => [...p.runs, ...(p.end ? [p.end] : [])].some((r) => r.link && !("url" in r.link))))
      throw new KumuError("Canvas のリンクは http・https の URL にする（ページへのリンクは使えない）", n.origin);
  };
  nodes.forEach(links);
  const diagnostics: SceneDiagnostic[] = [...sp.warns, ...origins.warns].map((w) => ({ rule: "build/warning", layer: "json", severity: "warn", page: 0, ...w }));
  return { nodes, height, diagnostics: [...scene.diagnostics, ...diagnostics] };
}
