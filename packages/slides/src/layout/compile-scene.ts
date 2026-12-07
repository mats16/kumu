// Phase 4 最小縦切り: page + text + box を旧 Deck / SpecPage / localJson を通らずに SceneDeck<"estimated"> へ直接コンパイルする。
// 未移行要素を含む入力は一時ブリッジ（legacy-bridge）へ委譲し、Phase 5 で 1 グループずつここへ移行する。
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { roundHalfEven } from "@kumu/core/py";
import { SCENE_FORMAT, type RectPt, type SceneDeck, type SceneDiagnostic, type SceneNode, type ScenePage, type TextNode } from "@kumu/core/scene";
import { emWidth, estLines } from "@kumu/core/text";
import { resolveComposer } from "../composer.ts";
import { BG, GAP_BODY, HEAD, INSET, RED_TEXT, SUB, TEXT } from "../consts.ts";
import type { DeckInput, LoadOpts } from "../engine.ts";
import { BUILTIN, LEAD_AT, LEAD_GAP, pageLayoutOf, snap, TITLE_GAP } from "../layouts.ts";
import { memoryFs, overlayFs, readJson } from "../read.ts";
import { prepareSpec } from "../spec/files.ts";
import { createSpecEnv } from "../spec/page.ts";
import { SPEC_EL, SPEC_PAGE, specCheck, type Obj } from "../spec/schema.ts";
import { deckContext, type ThemeContext } from "../theme.ts";
import { IN_PT, PageLayoutContext } from "./context.ts";
import { layoutBoxElement, type BoxElementSpec } from "./elements/box.ts";
import { layoutTextElement, measureTextHeightIn, type TextElementSpec } from "./elements/text.ts";
import { SceneBuilder } from "./scene-builder.ts";

const PAGE_W_PT = (12192000 / 914400) * IN_PT; // 960 pt
const PAGE_H_PT = (6858000 / 914400) * IN_PT; // 540 pt

/** 最小縦切り（page + text + box）で直接 SceneDeck へコンパイルできる単一ページか判定する。 */
export function isMinimalScenePage(p: unknown): p is Obj {
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  const o = p as Obj;
  const kind = o.type ?? "page";
  if (kind !== "page") return false;
  // Phase 4 で直接扱うページ装飾のみ（badges / takeaway / source / areas / background は Phase 5）
  for (const k of ["badges", "badgePlacement", "takeaway", "source", "areas", "background"]) {
    if (k in o && o[k] !== undefined) return false;
  }
  if (o.kicker !== undefined && typeof o.kicker !== "string") return false;
  const body = o.body ?? [];
  if (!Array.isArray(body)) return false;
  return body.every((el) => el && typeof el === "object" && (el.type === "text" || el.type === "box"));
}

/** 最小縦切りページ（page + text + box）を直接 ScenePage<"estimated"> へコンパイルする。 */
export function compileMinimalPage(
  p: Obj,
  pageIndex: number,
  themeCtx: ThemeContext,
  fs = memoryFs(),
  pageName?: string,
  loc = "spec",
): { page: ScenePage<"estimated">; diagnostics: SceneDiagnostic[] } {
  const origin = getOrigin(p);
  const pageId = `p${pageIndex + 1}`;
  const ctx = new PageLayoutContext(themeCtx, fs, pageId, pageIndex + 1);
  const layName = typeof p.pageLayout === "string" ? p.pageLayout : "page";
  const lay = pageLayoutOf(themeCtx.layouts, p.pageLayout, loc);
  const t = lay.title, tw = t.w!;
  const bodyArea = lay.body ?? BUILTIN.page!.body!;
  const nodes: SceneNode<"estimated">[] = [];

  const addHeaderText = (
    field: string,
    text: string,
    rectIn: RectPt,
    fontSize: number,
    colorRole: string,
    bold: boolean,
  ): void => {
    const fieldOrigin = origin ? childOrigin(origin, field) : undefined;
    const color = ctx.resolveColor(colorRole);
    const { paragraphs } = ctx.buildParagraphs(text, {
      availIn: rectIn.w - 2 * INSET,
      fontSize,
      bold,
      color,
      align: "START",
      origin: fieldOrigin,
    });
    const node: TextNode<"estimated"> = {
      kind: "text",
      id: ctx.nextId(),
      rect: { x: rectIn.x * IN_PT, y: rectIn.y * IN_PT, w: rectIn.w * IN_PT, h: rectIn.h * IN_PT },
      valign: "TOP",
      paragraphs,
      lines: undefined,
      baseStyle: { fontFamily: FONT, fontSize, bold, color },
      ...(fieldOrigin ? { origin: fieldOrigin } : {}),
    };
    nodes.push(node);
  };

  if (typeof p.kicker === "string" && p.kicker) {
    addHeaderText("kicker", p.kicker, { x: t.x - INSET, y: t.y, w: Math.max(tw + 2 * INSET, 2 * INSET + 0.1), h: 0.26 }, 11, RED_TEXT, true);
  }
  let sz = 24;
  while ((emWidth(p.title, false, true, undefined, themeCtx.metrics) * sz) / 72 > tw && sz > 18) sz -= 0.5;
  if (sz < 24) ctx.warn(`見出しを ${sz}pt に縮めた「${p.title}」`, origin ? childOrigin(origin, "title") : undefined);
  addHeaderText("title", p.title, { x: t.x - INSET, y: snap(t.y + TITLE_GAP), w: tw + 2 * INSET, h: 0.5 }, sz, HEAD, true);
  if (typeof p.lead === "string" && p.lead) {
    if (estLines(p.lead, tw, 12, false, false, themeCtx.metrics) > 1) ctx.warn(`リードが 2 行の見込み「${p.lead}」`, origin ? childOrigin(origin, "lead") : undefined);
    addHeaderText("lead", p.lead, { x: t.x - INSET, y: snap(t.y + LEAD_AT), w: tw + 2 * INSET, h: 0.34 }, 12, TEXT, false);
  }

  let y = p.lead ? snap(bodyArea.y + LEAD_GAP) : bodyArea.y;
  const items = (p.body ?? []) as (TextElementSpec | BoxElementSpec)[];
  items.forEach((el, idx) => {
    const elLoc = `${loc}.body[${idx}]`;
    const elOrigin = getOrigin(el) ?? (origin ? childOrigin(childOrigin(origin, "body"), idx) : undefined);
    specCheck(el, SPEC_EL[el.type]!, `${elLoc}（${el.type}）`, { id: "string", w: "positiveNumber", h: "positiveNumber" }, elOrigin, true);
    const w = Math.min(el.w ?? bodyArea.w, bodyArea.w);
    if (el.type === "box") {
      if (!el.h || el.h <= 0) throw new KumuError(`${elLoc}（box）: h がない`, elOrigin);
      nodes.push(...layoutBoxElement(el, { x: roundHalfEven(bodyArea.x, 4), y: roundHalfEven(y, 4), w: roundHalfEven(w, 4), h: roundHalfEven(el.h, 4) }, ctx, elOrigin));
      y += el.h + GAP_BODY;
    } else {
      const h = measureTextHeightIn(el, w, ctx, elLoc);
      nodes.push(...layoutTextElement(el, { x: roundHalfEven(bodyArea.x, 4), y: roundHalfEven(y, 4), w: roundHalfEven(w, 4), h: roundHalfEven(h, 4) }, BG, ctx, elLoc, elOrigin));
      y += h + GAP_BODY;
    }
  });

  const page: ScenePage<"estimated"> = {
    id: pageId,
    ...(pageName ? { pageName } : {}),
    pageLayout: layName,
    background: ctx.resolveColor(BG),
    footer: true,
    dark: false,
    footColor: ctx.resolveColor(SUB),
    notes: typeof p.speakerNotes === "string" ? p.speakerNotes : "",
    ...(origin ? { origin } : {}),
    nodes,
  };
  return { page, diagnostics: ctx.diagnostics };
}

/** デッキ入力を SceneDeck<"estimated"> とテーマコンテキスト等へ直接コンパイルする。 */
export function compileToSceneDetailed<B extends SceneBuilder = SceneBuilder>(
  input: DeckInput,
  o: LoadOpts,
  attempted?: Set<string>,
  makeBuilder: (name: string, bo: ConstructorParameters<typeof SceneBuilder>[1]) => B = (name, bo) => new SceneBuilder(name, bo) as B,
): { scene: SceneDeck<"estimated">; builder: B; pages: Obj; theme: string; themeCtx: ThemeContext } {
  const fs = overlayFs(o.fs ?? memoryFs(), o.files, attempted);
  const file = typeof input === "string" ? fs.resolve(input) : null;
  const data = file ? readJson(file, fs) : input;
  const name: string = data?.kind === "deck" && typeof data.name === "string" ? data.name : "dry";
  const theme = o.theme ?? (data?.kind === "deck" && typeof data.theme === "string" ? data.theme : "navy");
  const [, , pages, themeCtx] = deckContext(theme, {
    themeFiles: o.themeFiles,
    themeFromDeck: o.themeFromDeck,
    copyright: o.copyright,
    company: o.company ?? "",
    fs,
  });
  const env = createSpecEnv({
    theme: themeCtx,
    fs,
    asset: (p: string) => {
      for (const d of o.assetsDirs ?? []) {
        const f = fs.isAbsolute(d) ? fs.join(d, p) : fs.join(file ? fs.dirname(file) : fs.cwd(), d, p);
        if (fs.exists(f)) return f;
      }
      throw new KumuError(`assets にない: ${p}（${(o.assetsDirs ?? []).join("、") || "assetsDirs を渡していない"} を見た）`);
    },
  });
  const composer = resolveComposer(o.composer);
  const make = prepareSpec(file ?? data, composer, env);
  const builder = makeBuilder(name, { theme: themeCtx, fs, radius: themeCtx.radius, logWarnings: o.logWarnings });
  builder.composer = composer.name;
  make(builder);
  const scene = builder.build(theme);
  return { scene, builder, pages, theme, themeCtx };
}

/** デッキ入力を SceneDeck<"estimated"> へ直接コンパイルする（旧 Deck / localJson は通らない）。 */
export async function compileToScene(input: DeckInput, o: LoadOpts): Promise<SceneDeck<"estimated">> {
  return compileToSceneDetailed(input, o).scene;
}
