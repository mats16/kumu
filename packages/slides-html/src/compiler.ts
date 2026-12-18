import { lum } from "@kumu/core/color";
import { KumuError } from "@kumu/core/errors";
import type { VirtualFS } from "@kumu/core/fs";
import { fontsCacheDir } from "@kumu/core/home";
import { formatOrigin } from "@kumu/core/origin";
import { CELL_X, TEXT_X, Faces, footerTextStyles, resolveTextLayout, shapeTextFrame, type SceneNode } from "@kumu/core/scene";
import { footerFrames } from "@kumu/elements/layouts";
import { rectCross, type Rect } from "@kumu/slides-core/spec/geometry";
import { ROLE, FIXED, NAMED, INVERSE, BACKGROUND } from "@kumu/elements/palette";
import { type Dict } from "@kumu/elements/theme";
import { fetchFonts, fontMetrics } from "@kumu/render/raster";
import { inputThemeSelection, type LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { SceneBuilder, sceneMeta } from "@kumu/slides-core/layout/scene-builder";
import { checkSlideSpec, SPEC_DECK } from "@kumu/slides-core/spec/schema";
import { cssTheme } from "./theme.ts";
import { layout } from "./layout.ts";
import type { HtmlPage } from "@kumu/render/viewer-input";
import { readHtml } from "./source.ts";

type Source = ReturnType<typeof readHtml>["pages"][number];
type Measurement = Awaited<ReturnType<typeof layout>>;

class HtmlBuilder extends SceneBuilder {
  colors() {
    return Object.fromEntries(
      Object.entries({ ...ROLE, ...NAMED, ...FIXED, ON_INVERSE: "FFFFFF" }).map(([key, value]) => [
        key,
        this.resolveColor(key in NAMED ? key : value),
      ]),
    );
  }

  add(page: Source, m: Measurement) {
    const source = page.origins[0]!;
    this.currentOrigin = source;
    const sid = this.slide({ bg: m.background && lum(m.background.hex) < 0.18 ? INVERSE : BACKGROUND });
    this.pageNames[page.id] = sid;
    this.pageFiles[sid] = source.file;
    this.pageReads[sid] = this.readFiles;
    this.resolved.push({ type: "page", loc: formatOrigin(source), title: page.title ?? "", els: [] });
    this.note(sid, page.notes);
    const draft = this.draft(sid);
    if (m.background) draft.background = m.background;
    if (m.footerStyles) {
      const { copyright, pageNumber } = m.footerStyles;
      draft.footerStyles = {
        copyright: { fontSize: copyright.fontSize, color: copyright.color ?? draft.footColor! },
        pageNumber: { fontSize: pageNumber.fontSize, color: pageNumber.color ?? draft.footColor! },
      };
    }
    for (const [rule, msg, i] of m.warnings) this.warn(msg, formatOrigin(page.origins[i]!), this.slides.length, page.origins[i], rule);
    const frames = footerFrames(this.layoutDefs.footer);
    const visible = [...(this.theme.copyright ? [frames.copyright] : []), ...(this.slides.length > 1 ? [frames.pageNumber] : [])];
    const foot = visible.map(([x, y, w, h]): Rect => [x * 96, y * 96, w * 96, h * 96]);
    const textBoxes: Rect[] = [];
    const attach = (n: SceneNode<"estimated">): SceneNode<"estimated"> => {
      const [, target] = JSON.parse(n.id);
      const origin = page.origins[typeof target === "string" ? page.named.get(target)! : target]!;
      this.nodeLocs.set(n.id, formatOrigin(origin));
      if (n.kind === "group") return { ...n, origin, children: n.children.map(attach) };
      if (n.kind === "text" || n.kind === "table" || n.kind === "image" || n.kind === "icon") {
        const { x, y, w, h } = n.rect;
        const boxes: Rect[] = n.kind === "text" ? (m.textBounds[n.id] ?? []) : [[x / 0.75, y / 0.75, w / 0.75, h / 0.75]];
        if (boxes.some(box => foot.some(f => rectCross(f, box))))
          this.warn(
            "Content overlaps the theme footer. Move the content or adjust the footer in the theme CSS.",
            formatOrigin(origin),
            this.slides.length,
            origin,
            "html/footer-overlap",
          );
        if (n.kind === "text") {
          if (boxes.some(box => textBoxes.some(b => rectCross(b, box))))
            this.warn(
              "Text areas overlap. Separate the visible lines.",
              formatOrigin(origin),
              this.slides.length,
              origin,
              "html/text-overlap",
            );
          textBoxes.push(...boxes);
        }
      }
      if (n.kind === "text") this.textSources.set(n.id, { text: n.paragraphs });
      if (n.kind === "table") this.textSources.set(n.id, { cells: n.cells });
      return { ...n, origin };
    };
    draft.nodes.push(...m.nodes.map(attach));
  }
}

export async function compileHtml(file: string, manifest: Dict | undefined, o: LoadOptions & { fs: VirtualFS; fontsDir?: string }, scale = 2) {
  if (o.composer !== undefined) throw new KumuError("HTML slides cannot use a composer. Remove --composer and KUMU_COMPOSER.");
  const fs = o.fs;
  if (manifest) {
    const { apiVersion, kind, $schema, ...body } = manifest;
    if (apiVersion !== "slides/v1" || kind !== "deck" || body.refs || body.suppress)
      throw new KumuError("Use a slides/v1 deck with one HTML path in pages. Mixed decks, refs and suppress are unsupported.");
    checkSlideSpec(body, SPEC_DECK, file, { pages: "strings" });
  }
  const source = manifest ? fs.resolve(fs.dirname(file), manifest.pages[0]) : file;
  const doc = readHtml(source, fs);
  if (manifest && (doc.data.remote || doc.data.theme_name || doc.data.theme_file))
    throw new KumuError("Use the HTML file directly or move its kumu- metadata to the outer deck.json.");
  const data: Dict = manifest ?? doc.data;
  if (!(scale > 0 && scale <= 4)) throw new KumuError("Use a decoration scale between 0 and 4.");
  const result = cssTheme(inputThemeSelection(o, data), doc, { ...o, deckFile: file, themeFromDeck: undefined });
  const { name: theme, pages, ctx: themeCtx, styles } = result;
  const builder = new HtmlBuilder(data.name, { theme: themeCtx, fs, radius: themeCtx.radius, logWarnings: o.logWarnings });
  builder.readFiles = [...new Set([file, ...doc.inputs])];
  const fonts = await fetchFonts(o.fontsDir ?? fontsCacheDir(), [themeCtx.font, themeCtx.mono]);
  const faces = new Faces(
    fontMetrics(fonts),
    message => {
      throw new KumuError(message + ". Use a glyph supported by the theme font.");
    },
    themeCtx.metrics,
  );
  const htmlPages: HtmlPage[] = [];
  const names = doc.pages.map(p => p.id);
  const colors = builder.colors();
  for (const [i, page] of doc.pages.entries()) {
    try {
      const m = await layout(styles.document.body.children[i]!, result, colors, faces, names, scale, page.origins);
      builder.add(page, m);
      htmlPages.push({ root: m.view, lang: doc.attrs[1]?.lang ?? doc.attrs[0]?.lang ?? "en" });
    } catch (e) {
      const origin = page.origins[0]!;
      throw new KumuError(formatOrigin(origin) + ": " + (e as Error).message, origin);
    }
  }
  const scene = builder.build(theme);
  scene.pages.forEach((page, i) => {
    if (page.footer === false) return;
    const add = (text: string, frame: typeof scene.footerCopyright, number: boolean) => {
      if (!frame || !text) return;
      const style = footerTextStyles(page)[number ? "pageNumber" : "copyright"];
      const dx = number ? 0 : TEXT_X,
        dy = number ? 0 : 7.2;
      htmlPages[i]!.root.children.push({
        tag: "footer",
        style: {
          position: "absolute",
          left: (frame.x + dx) / 0.75 + "px",
          top: (frame.y + dy) / 0.75 + "px",
          width: (frame.w - 2 * dx) / 0.75 + "px",
          ...((number ? result.pageNumber : result.copyright).box.h !== undefined && { height: (frame.h - 2 * dy) / 0.75 + "px" }),
          "font-size": style.fontSize / 0.75 + "px",
          "font-family": scene.font,
          "line-height": "1.2",
          "text-align": number ? "right" : "left",
          color: "#" + style.color.hex,
        },
        children: [text],
      });
    };
    add(scene.copyright, scene.footerCopyright, false);
    if (i && scene.pageNumbers !== false) add(String(i + 1), scene.footerPageNumber, true);
  });
  const resolved = resolveTextLayout(scene, faces);
  const verify = (node: SceneNode<"resolved">) => {
    if (node.kind === "group") node.children.forEach(verify);
    if (node.kind === "text") {
      const frame = shapeTextFrame(node.shapeType, node.rect);
      if (node.lines.some(l => l.w + l.indent > frame.w + 0.75) || node.textHeight! > frame.h + 0.75)
        throw new KumuError(
          `${formatOrigin(node.origin!)}: Measured text (${Math.max(...node.lines.map(l => l.w)).toFixed(2)} × ${node.textHeight?.toFixed(2)} pt) does not fit the Slides frame (${frame.w.toFixed(2)} × ${frame.h.toFixed(2)} pt). Increase the text area or reduce the font size.`,
          node.origin,
        );
    }
    if (node.kind === "table")
      for (const cell of node.cells) {
        if (cell.lines.some(line => line.w > node.colWidths[cell.col]! - 2 * CELL_X + 0.75))
          throw new KumuError(
            `${formatOrigin(node.origin!)}: Increase the width of column ${cell.col + 1} to fit Slides text.`,
            node.origin,
          );
      }
    if (node.kind === "table" && node.rowHeights.some((h, i) => h > node.minRowHeights[i]! + 0.75))
      throw new KumuError(`${formatOrigin(node.origin!)}: Increase the table row height to fit Slides text.`, node.origin);
  };
  resolved.pages.forEach(page => page.nodes.forEach(verify));
  const referenceMeta = Object.fromEntries(doc.pages.flatMap((page, i) => page.reference ? [[scene.pages[i]!.id, page.reference]] : []));
  return { scene, meta: { ...sceneMeta(builder), referenceMeta, description: data.description }, pages, theme, themeCtx, run: o.run, htmlPages };
}
