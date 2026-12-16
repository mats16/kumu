// SceneDeck IR → SVG レンダラー（DOM もファイルもネットも使わない。Node でもブラウザーでも同一に動く）。
// 既に textLayout === "resolved" なら確定済みの lines をそのまま描き、estimated なら resolveTextLayout で行を確定してから描く。
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import type { Metrics } from "@kumu/core/font";
import { rootOrigin } from "@kumu/core/origin";
import { assertSceneFormat, Faces, pageLinkIndex, resolveTextLayout, type Glyphs, type RectPt, type ResolvedColor, type SceneDeck, type TextNode } from "@kumu/core/scene";

import { drawNode, fillAttr, type NodeSvgOptions } from "./node-svg.ts";
import { esc, num } from "./svg.ts";

const COPYRIGHT_PT = 9;
// 組み込み FOOTER の座標（in → pt）: copyright [0.5, 7.08, 10.93, 0.28], pageNumber [11.73, 7.18, 1.0, 0.28]
const DEFAULT_COPYRIGHT_RECT: RectPt = { x: 36, y: 509.76, w: 786.96, h: 20.16 };
const DEFAULT_PAGE_NUM_RECT: RectPt = { x: 844.56, y: 516.96, w: 72, h: 20.16 };

export type PageSvgOptions = Omit<NodeSvgOptions, "pageHref"> & { metrics?: Metrics[]; glyphs?: Glyphs };

/** SceneDeck の pageIndex（0 始まり）のページを SVG 文字列にする。 */
export function renderScenePageToSvg(deck: SceneDeck, pageIndex: number, opts: PageSvgOptions = {}): string {
  assertSceneFormat(deck);
  const glyphs = opts.glyphs ?? new Faces(opts.metrics ?? [], (m) => opts.warnings?.push(m));
  const source = deck.pages[pageIndex];
  if (!source) return "";
  const page = deck.textLayout === "resolved"
    ? (deck as SceneDeck<"resolved">).pages[pageIndex]!
    : resolveTextLayout({ ...deck, pages: [source] }, glyphs).pages[0]!;
  const { w, h } = deck.pageSize;
  const pageOrig = page.origin ? rootOrigin(page.origin) : undefined;
  const pageFile = pageOrig?.file;
  const rootAttrs = ` data-kumu-id="${esc(page.id)}"`
    + (pageOrig?.pointer !== undefined ? ` data-kumu-path="${esc(pageOrig.pointer)}"` : "")
    + (pageFile !== undefined ? ` data-kumu-file="${esc(pageFile)}"` : "");
  const bg = page.background ? `<rect x="0" y="0" width="${num(w)}" height="${num(h)}"${fillAttr(page.background)}/>` : `<rect x="0" y="0" width="${num(w)}" height="${num(h)}" fill="#ffffff"/>`;
  const drawing: NodeSvgOptions = { ...opts, pageHref(link) {
    // Google の状態の抜粋はリンク先を含まないことがある。
    try { return "#p" + (pageLinkIndex(link, deck.pages) + 1); }
    catch (e) { if (e instanceof KumuError) return null; throw e; }
  } };
  const bgNodes = (page.backgroundNodes ?? []).map((n) => drawNode(n, drawing, pageFile)).join("");

  // lowerGroups（表紙・扉の領域など）は本文ノードの背面に回す（SEND_TO_BACK 相当）
  let orderedNodes = [...page.nodes];
  for (const lg of page.lowerGroups ?? []) {
    const set = new Set(lg);
    orderedNodes = [...orderedNodes.filter((n) => set.has(n.id)), ...orderedNodes.filter((n) => !set.has(n.id))];
  }
  const nodes = orderedNodes.map((n) => drawNode(n, drawing, pageFile)).join("");

  // フッター（著作権表示＋ページ番号）
  let footerSvg = "";
  if (page.footer !== false) {
    const footCol: ResolvedColor = page.footColor ?? (page.dark ? { hex: "DCE0E2" } : { role: "ACCENT5", hex: "5A6F77" });
    const footNodes: TextNode<"estimated">[] = [];
    if (deck.copyright) {
      footNodes.push({
        kind: "text",
        id: `${page.id}_copyright`,
        rect: deck.footerCopyright ?? DEFAULT_COPYRIGHT_RECT,
        valign: "TOP",
        paragraphs: [{ runs: [{ text: deck.copyright, fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, color: footCol }], align: "START", lineSpacing: 100 }],
        lines: undefined,
        baseStyle: { fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, bold: false, color: footCol },
        footer: true,
      });
    }
    if (pageIndex > 0 && deck.pageNumbers !== false) {
      footNodes.push({
        kind: "text",
        id: `${page.id}_n`,
        rect: deck.footerPageNumber ?? DEFAULT_PAGE_NUM_RECT,
        insetX: 0,
        insetY: 0,
        valign: "TOP",
        paragraphs: [{ runs: [{ text: String(pageIndex + 1), fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, color: footCol }], align: "END", lineSpacing: 100 }],
        lines: undefined,
        baseStyle: { fontFamily: deck.font || FONT, fontSize: COPYRIGHT_PT, bold: false, color: footCol },
        footer: true,
      });
    }
    if (footNodes.length) {
      const footResolved = resolveTextLayout({ ...deck, textLayout: "estimated", pages: [{ ...page, nodes: footNodes, backgroundNodes: undefined, overlayNodes: undefined }] } as unknown as SceneDeck<"estimated">, glyphs);
      footerSvg = footResolved.pages[0]!.nodes.map((n) => drawNode(n, drawing, pageFile)).join("");
    }
  }

  const overlays = (page.overlayNodes ?? []).map((n) => drawNode(n, drawing, pageFile)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(w)} ${num(h)}" width="${num(w)}" height="${num(h)}"${rootAttrs}>${bg}${bgNodes}${nodes}${footerSvg}${overlays}</svg>`;
}
