// 入力の参照関係を検証し、各ノードの寸法を確定してからグラフを配置する。
import { KumuError } from "@kumu/core/errors";
import { cloneWithOrigins, attachOrigins, getOrigin, setOrigin, rootOrigin } from "@kumu/core/origin";
import { memoryFs, overlayFs, readJson } from "@kumu/core/fs";
import type { CanvasLayoutControls, CanvasScene, CanvasItem, CanvasEdge } from "@kumu/core/canvas";
import type { SceneDiagnostic } from "@kumu/core/scene";
import { COLOR_VALUE } from "@kumu/elements/palette";
import type { ElementOptions } from "@kumu/elements/options";
import { resolveTheme, createElementTheme, themeSlots, themeSelection, hexOf } from "@kumu/elements/theme";
import { isDict, specCheck } from "@kumu/elements/spec/schema";
import { CANVAS_CORNER_RADIUS, CANVAS_SCHEMA, GROUP_SCHEMA, EDGE_SCHEMA } from "./schema.ts";
import { canvasText } from "./text.ts";
import { createNodeCompiler } from "./compile-node.ts";
import { layoutGraph, type Edge, type Scope } from "./layout-graph.ts";

export { canvasSchema } from "./schema.ts";
export { memoryFs, overlayFs };
export type { CanvasScene, CanvasItem, CanvasEdge };
export type CanvasCompileOptions = ElementOptions & { layoutControls?: boolean };
export type CanvasCompileResult = { canvas: CanvasScene | null; layoutControls?: CanvasLayoutControls; diagnostics: SceneDiagnostic[] };

export async function compileCanvas(input: string | Record<string, unknown>, options: CanvasCompileOptions = {}): Promise<CanvasCompileResult> {
  try { return await compile(input, options); }
  catch (e) {
    const origin = e instanceof KumuError ? e.origin : undefined;
    const root = origin && rootOrigin(origin);
    return { canvas: null, diagnostics: [{ rule: "build/spec-error", layer: "json", severity: "error", page: 0, message: e instanceof Error ? e.message : String(e), ...(origin ? { origin, path: root!.pointer, file: root!.file } : {}) }] };
  }
}

async function compile(input: string | Record<string, unknown>, o: CanvasCompileOptions): Promise<CanvasCompileResult> {
  const fs = overlayFs(o.fs ?? memoryFs(), o.files), file = typeof input === "string" ? fs.resolve(input) : undefined;
  const data = file ? readJson(file, fs) : cloneWithOrigins(input);
  attachOrigins(data, file);
  specCheck(data, CANVAS_SCHEMA, "canvas");
  const diagnostics: SceneDiagnostic[] = [], all = new Map<string, object>();
  const fail = (message: string, value: object = data): never => { throw new KumuError(message, getOrigin(value)); };
  const id = (value: Record<string, unknown>): string => {
    if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.id)) fail("Use 1 to 64 letters (A-Z, a-z), digits, hyphens or underscores for id", value);
    const key = value.id as string;
    if (all.has(key)) fail(`Duplicate id "${key}". IDs must be unique across the canvas`, value);
    all.set(key, value); return key;
  };
  const scopes = new Map<string, Scope>();
  const view = { layout: data.layout ?? "flow", direction: data.direction ?? "right" };
  const root: Scope = { id: "", ...view };
  setOrigin(root, getOrigin(data)!);
  scopes.set("", root);
  const parents = new Map<string, string>(), items = new Map<string, CanvasItem>();
  for (const g of data.groups ?? []) {
    specCheck(g, GROUP_SCHEMA, "canvas.groups"); id(g); scopes.set(g.id, g as Scope); parents.set(g.id, g.group ?? "");
  }
  for (const n of data.nodes) {
    if (!isDict(n)) fail("Set nodes to an array of {id, type, …} objects");
    id(n); parents.set(n.id, n.group ?? "");
  }
  for (const [key, parent] of parents) {
    if (!scopes.has(parent)) fail(`${key}.group: unknown group "${parent}". Use an id from groups`, all.get(key));
    const seen = new Set([key]); let at = parent;
    while (at) { if (seen.has(at)) fail(`${key}.group: circular group nesting. Remove group to break the cycle`, all.get(key)); seen.add(at); at = parents.get(at) ?? ""; }
  }
  const edges: Edge[] = data.edges ?? [];
  for (const e of edges) {
    specCheck(e, EDGE_SCHEMA, "canvas.edges"); id(e);
    for (const key of [e.from, e.to]) if (!parents.has(key)) fail(`${e.id}: unknown endpoint "${key}". Use an id from nodes or groups`, e);
    if (e.from === e.to) fail(`${e.id}: a box cannot connect to itself. Use different ids for from and to`, e);
  }
  const selection = o.theme !== undefined ? { theme: o.theme } : o.themeName !== undefined ? { theme_name: o.themeName } : o.themeFile !== undefined ? { theme_file: o.themeFile } : themeSelection(data);
  if ([o.theme, o.themeName, o.themeFile].filter((v) => v !== undefined).length > 1) fail("Specify only one of theme, themeName and themeFile");
  const { table: themeTable } = resolveTheme(selection, { fs, sourceFile: file, themeDirs: o.themeDirs });
  const baseTheme = createElementTheme(themeTable, { palette: themeSlots(themeTable) });
  const theme = { ...baseTheme, radius: themeTable.cornerRadius ?? CANVAS_CORNER_RADIUS };
  const color = (role: string) => ({ hex: hexOf(COLOR_VALUE[role] ?? role, theme).toUpperCase() });
  const compiler = createNodeCompiler({ theme, fs, base: file ? fs.dirname(file) : fs.cwd(), composer: o.composer, assetsDirs: o.assetsDirs, onReference: o.onReference }, diagnostics);
  for (const node of data.nodes) items.set(node.id, compiler.item(node));
  const nodes = [...items.values()];
  const layout = await layoutGraph({ scopes, parents, edges }, items, compiler.text, color);
  const enriched = diagnostics.map((d) => { if (!d.origin) return d; const origin = rootOrigin(d.origin); return { ...d, path: d.path ?? origin.pointer, file: d.file ?? origin.file }; });
  const canvas: CanvasScene = {
    title: data.name, background: color("BACKGROUND"),
    font: theme.font, mono: theme.mono, nodes, ...layout, diagnostics: enriched,
  };
  const result: CanvasCompileResult = { canvas, diagnostics: enriched };
  if (o.layoutControls) result.layoutControls = {
    ...view,
    async resolve({ layout, direction }) {
      // layoutGraph は箱の rect を置き換える。表示中の図と計算中の図で箱を分ける。
      const next = new Map(nodes.map((node) => [node.id, { ...node }]));
      const nextRoot = { ...root, layout, direction };
      setOrigin(nextRoot, getOrigin(root)!);
      const nextScopes = new Map(scopes).set("", nextRoot);
      const placed = await layoutGraph({ scopes: nextScopes, parents, edges }, next, canvasText(theme, []).text, color);
      return { ...canvas, nodes: nodes.map((node) => next.get(node.id)!), ...placed };
    },
  };
  return result;
}
