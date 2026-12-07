// SceneDeck<"resolved"> → Google Slides batchUpdate Encoder、正規化比較、および Google presentations.get → SceneDeck 変換。
// 座標の pt → EMU（1 pt = 12,700 EMU）変換、角丸合成、物理 ID 発行、wsrv.nl Iconify URL 化、UTF-16 レンジ生成はすべてここに閉じる。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FONT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { canonJson } from "@kumu/core/json";
import { roundHalfEven } from "@kumu/core/py";
import {
  assertSceneFormat, SCENE_FORMAT, shapeTextFrame,
  type GroupNode, type IconNode, type ImageNode, type LineNode, type RectPt,
  type ResolvedColor, type SceneDeck, type SceneNode, type ScenePage, type ShapeNode,
  type TableNode, type TextLink, type TextNode, type TextParagraph, type TextRun,
} from "@kumu/core/scene";
import { COPYRIGHT_PT, SLOTS } from "../consts.ts";
import { fitPng, iconify, newRun } from "../deck.ts";
import { footerFrames, layoutDefs } from "../layouts.ts";
import { deckFont, rgb, scheme as schemeOf, type Dict } from "../theme.ts";

const PT_EMU = 12700;
const emuFromPt = (v: number) => ({ magnitude: roundHalfEven(v * PT_EMU), unit: "EMU" });
const ptDim = (v: number) => ({ magnitude: v, unit: "PT" });
const placePt = (sid: string, x: number, y: number, w: number, h: number, sx = 1, sy = 1): Dict => ({
  pageObjectId: sid,
  size: { width: emuFromPt(w), height: emuFromPt(h) },
  transform: { scaleX: sx, scaleY: sy, translateX: roundHalfEven(x * PT_EMU), translateY: roundHalfEven(y * PT_EMU), unit: "EMU" },
});

function paintColor(c: ResolvedColor): Dict {
  return c.role && (SLOTS as readonly string[]).includes(c.role) ? { themeColor: c.role } : { rgbColor: rgb(c.hex) };
}

export type EncodeOptions = {
  /** Blank レイアウトの Google Object ID（省略時は "@LAYOUT"） */
  readonly layoutId?: string;
  /** 物理 ID の実行接頭辞（省略時は時刻ベースの自動発行） */
  readonly run?: string;
  /** デッキの書体（省略時は scene.font） */
  readonly font?: string;
  /** ページごとのフッター座標（pt。省略時は組み込み既定） */
  readonly footerCopyright?: RectPt;
  /** 確定済み soft 改行位置へ \v を挿入するか（既定 true） */
  readonly insertSoftBreaks?: boolean;
};

export type EncodedDeck = {
  readonly run: string;
  readonly slides: readonly string[];
  readonly requests: Dict[];
  readonly pageRequests: Readonly<Record<string, Dict[]>>;
  readonly pageHashes: Readonly<Record<string, string>>;
  readonly idMap: ReadonlyMap<string, string>;
  readonly images: readonly string[];
  readonly notes: Readonly<Record<string, string>>;
  readonly pageNames: Readonly<Record<string, string>>;
  readonly icons: Readonly<Record<string, ReadonlySet<string>>>;
};

/** テキスト段落群を Google insertText 用の全文（\n 結合、soft 改行位置に \v 挿入）と各 run の UTF-16 レンジにする。 */
function flattenParagraphs(
  paragraphs: readonly TextParagraph[],
  softBreakOffsets: readonly number[],
): { text: string; paraRanges: { start: number; contentEnd: number; end: number; para: TextParagraph }[]; runRanges: { start: number; end: number; run: TextRun }[] } {
  const rawChars: string[] = [];
  const paraRanges: { start: number; contentEnd: number; end: number; para: TextParagraph }[] = [];
  const runRanges: { start: number; end: number; run: TextRun }[] = [];
  const softSet = new Set(softBreakOffsets);

  let rawOffset = 0;
  let outOffset = 0;

  paragraphs.forEach((para, pi) => {
    const pStart = outOffset;
    for (const run of para.runs) {
      const rStart = outOffset;
      for (let i = 0; i < run.text.length; i++) {
        if (softSet.has(rawOffset) && rawOffset > pStart && rawChars[rawChars.length - 1] !== "\v" && rawChars[rawChars.length - 1] !== "\n") {
          rawChars.push("\v");
          outOffset++;
        }
        rawChars.push(run.text[i]!);
        rawOffset++;
        outOffset++;
      }
      runRanges.push({ start: rStart, end: outOffset, run });
    }
    const contentEnd = outOffset;
    if (pi < paragraphs.length - 1) {
      rawChars.push("\n");
      rawOffset++;
      outOffset++;
    }
    paraRanges.push({ start: pStart, contentEnd, end: outOffset, para });
  });

  return { text: rawChars.join(""), paraRanges, runRanges };
}

/** SceneDeck<"resolved"> を Google Slides API の batchUpdate 要求列へエンコードする。 */
export function encodeGoogleSlides(scene: SceneDeck<"resolved">, opts: EncodeOptions = {}): EncodedDeck {
  assertSceneFormat(scene);
  const run = opts.run ?? newRun();
  const layoutId = opts.layoutId ?? "@LAYOUT";
  const deckFontFamily = opts.font ?? scene.font ?? FONT;
  const insertSoftBreaks = opts.insertSoftBreaks ?? true;

  let seq = 0;
  const nextId = (): string => `${run}_${String(++seq).padStart(4, "0")}`;
  const idMap = new Map<string, string>();
  const slides: string[] = [];
  const allReqs: Dict[] = [];
  const pageRequests: Record<string, Dict[]> = {};
  const images: string[] = [];
  const notes: Record<string, string> = {};
  const pageNames: Record<string, string> = {};
  const icons: Record<string, Set<string>> = {};

  // 先に全ページの物理 ID を採番し、ページ間リンクを解決できるようにする
  for (const page of scene.pages) {
    const sid = nextId();
    idMap.set(page.id, sid);
    slides.push(sid);
    if (page.pageName) pageNames[page.pageName] = sid;
    notes[sid] = page.notes;
  }

  const resolveLinkTarget = (link: TextLink): Dict => {
    if ("url" in link) return { url: link.url };
    if ("pageId" in link) {
      const target = idMap.get(link.pageId);
      if (!target) throw new KumuError(`リンク先のページ ID「${link.pageId}」がない`);
      return { pageObjectId: target };
    }
    if ("pageName" in link) {
      const target = pageNames[link.pageName];
      if (!target) throw new KumuError(`リンク先のページ「${link.pageName}」がない`);
      return { pageObjectId: target };
    }
    if (!(1 <= link.pageIndex && link.pageIndex <= slides.length)) throw new KumuError(`リンク先の p.${link.pageIndex} がない（${slides.length} 枚）`);
    return { pageObjectId: slides[link.pageIndex - 1]! };
  };

  scene.pages.forEach((page, pageIdx) => {
    const sid = slides[pageIdx]!;
    const reqs: Dict[] = [];
    const groups: Dict[] = [];
    const pendingLinks: Dict[] = [];
    const backIds: string[] = [];

    const addShape = (
      x: number, y: number, w: number, h: number,
      fill: ResolvedColor | undefined, stroke: ShapeNode["stroke"],
      shapeType = "RECTANGLE", sx = 1, sy = 1,
    ): string => {
      const oid = nextId();
      const fillObj = fill
        ? { solidFill: { color: paintColor(fill), ...(fill.alpha !== undefined && fill.alpha < 1 ? { alpha: fill.alpha } : {}) } }
        : { propertyState: "NOT_RENDERED" };
      const outlineObj = stroke
        ? {
            outlineFill: { solidFill: { color: paintColor(stroke.color), ...(stroke.color.alpha !== undefined && stroke.color.alpha < 1 ? { alpha: stroke.color.alpha } : {}) } },
            weight: ptDim(stroke.width),
            ...(stroke.dash && stroke.dash !== "SOLID" ? { dashStyle: stroke.dash } : {}),
          }
        : { propertyState: "NOT_RENDERED" };
      reqs.push(
        { createShape: { objectId: oid, shapeType, elementProperties: placePt(sid, x, y, w, h, sx, sy) } },
        { updateShapeProperties: { objectId: oid, shapeProperties: { shapeBackgroundFill: fillObj, outline: outlineObj }, fields: "shapeBackgroundFill,outline" } },
      );
      return oid;
    };

    const addLineRaw = (x1: number, y1: number, x2: number, y2: number, color: ResolvedColor, width: number, dash?: string, endArrow = "NONE", category = "STRAIGHT", startConn?: Dict, endConn?: Dict): string => {
      const oid = nextId();
      const props: Dict = {
        lineFill: { solidFill: { color: paintColor(color) } },
        weight: ptDim(width),
        endArrow,
      };
      if (dash && dash !== "SOLID") props.dashStyle = dash;
      if (startConn) props.startConnection = startConn;
      if (endConn) props.endConnection = endConn;
      reqs.push(
        { createLine: { objectId: oid, category, elementProperties: placePt(sid, x1, y1, Math.abs(x2 - x1), Math.abs(y2 - y1), x2 >= x1 ? 1 : -1, y2 >= y1 ? 1 : -1) } },
        { updateLineProperties: { objectId: oid, lineProperties: props, fields: Object.keys(props).join(",") } },
      );
      return oid;
    };

    const encodeShape = (node: ShapeNode): string => {
      const { x, y, w, h } = node.rect;
      const isSynthRound = node.shapeType === "ROUND_RECTANGLE" && node.cornerRadius !== undefined;
      if (!isSynthRound) {
        const oid = addShape(x, y, w, h, node.fill, node.stroke, node.shapeType, node.flipX ? -1 : 1, node.flipY ? -1 : 1);
        if (node.alt || node.title) reqs.push({ updatePageElementAltText: { objectId: oid, title: node.title ?? "", description: node.alt ?? "" } });
        idMap.set(node.id, oid);
        return oid;
      }
      const r = Math.min(node.cornerRadius!, w / 2, h / 2);
      if (r <= 1e-8 || (!node.fill && !node.stroke)) {
        const oid = addShape(x, y, w, h, node.fill, node.stroke, "RECTANGLE");
        idMap.set(node.id, oid);
        return oid;
      }
      const kids: string[] = [];
      const solid = (x0: number, y0: number, w0: number, h0: number, r0: number, color: ResolvedColor): void => {
        if (r0 <= 1e-8) { kids.push(addShape(x0, y0, w0, h0, color, undefined)); return; }
        const seen = new Set<string>();
        for (const [cx, cy] of [[x0 + r0, y0 + r0], [x0 + w0 - r0, y0 + r0], [x0 + r0, y0 + h0 - r0], [x0 + w0 - r0, y0 + h0 - r0]] as [number, number][]) {
          const k = `${cx},${cy}`;
          if (seen.has(k)) continue;
          seen.add(k);
          kids.push(addShape(cx - r0, cy - r0, 2 * r0, 2 * r0, color, undefined, "ELLIPSE"));
        }
        for (const [bx, by, bw, bh] of [[x0 + r0, y0, w0 - 2 * r0, h0], [x0, y0 + r0, w0, h0 - 2 * r0]] as [number, number, number, number][]) {
          if (bw > 1e-8 && bh > 1e-8) kids.push(addShape(bx, by, bw, bh, color, undefined));
        }
      };
      const ring = (st: NonNullable<ShapeNode["stroke"]>): void => {
        const edge = (x1: number, y1: number, x2: number, y2: number) => {
          if (Math.hypot(x2 - x1, y2 - y1) < 1e-8) return;
          kids.push(addLineRaw(x1, y1, x2, y2, st.color, st.width, st.dash));
        };
        for (const p of [[x + r, y, x + w - r, y], [x + r, y + h, x + w - r, y + h], [x, y + r, x, y + h - r], [x + w, y + r, x + w, y + h - r]] as [number, number, number, number][]) edge(...p);
        for (const [cx, cy, sx, sy] of [[x + w - r, y + r, 1, 1], [x + r, y + r, -1, 1], [x + w - r, y + h - r, 1, -1], [x + r, y + h - r, -1, -1]] as [number, number, number, number][]) {
          kids.push(addShape(cx - r * sx, cy - r * sy, 2 * r, 2 * r, undefined, st, "ARC", sx, sy));
        }
      };
      if (node.fill && node.stroke && node.stroke.dash && node.stroke.dash !== "SOLID") {
        solid(x, y, w, h, r, node.fill);
        ring(node.stroke);
      } else if (node.fill) {
        const lw = node.stroke ? node.stroke.width : 0;
        if (node.stroke) solid(x, y, w, h, r, node.stroke.color);
        solid(x + lw, y + lw, w - 2 * lw, h - 2 * lw, Math.max(r - lw, 0), node.fill);
      } else if (node.stroke) {
        ring(node.stroke);
      }
      const gid = nextId();
      groups.push({ groupObjects: { groupObjectId: gid, childrenObjectIds: kids } });
      idMap.set(node.id, gid);
      return gid;
    };

    const encodeText = (node: TextNode<"resolved">): string => {
      const { x, y, w, h } = node.rect;
      const oid = addShape(x, y, w, h, undefined, undefined, node.shapeType ?? "RECTANGLE");
      idMap.set(node.id, oid);
      const softOffsets = insertSoftBreaks ? node.lines.filter((l) => l.soft).map((l) => l.at) : [];
      const { text, paraRanges, runRanges } = flattenParagraphs(node.paragraphs, softOffsets);
      const base = node.baseStyle ?? {
        fontFamily: node.paragraphs[0]?.runs[0]?.fontFamily ?? deckFontFamily,
        fontSize: node.paragraphs[0]?.runs[0]?.fontSize ?? 11,
        bold: node.paragraphs[0]?.runs[0]?.bold ?? false,
        color: node.paragraphs[0]?.runs[0]?.color ?? { hex: "303F47" },
      };
      const firstPara = node.paragraphs[0];
      const baseSpacing = Math.max(100, ...node.paragraphs.map((p) => p.lineSpacing));
      reqs.push(
        { updateShapeProperties: { objectId: oid, shapeProperties: { contentAlignment: node.valign }, fields: "contentAlignment" } },
        { insertText: { objectId: oid, insertionIndex: 0, text } },
        { updateTextStyle: { objectId: oid, textRange: { type: "ALL" }, style: { fontFamily: base.fontFamily === FONT ? deckFontFamily : base.fontFamily, fontSize: ptDim(base.fontSize), bold: !!base.bold, foregroundColor: { opaqueColor: paintColor(base.color) } }, fields: "fontFamily,fontSize,bold,foregroundColor" } },
        { updateParagraphStyle: { objectId: oid, textRange: { type: "ALL" }, style: { alignment: firstPara?.align ?? "START", lineSpacing: baseSpacing, spaceAbove: ptDim(0), spaceBelow: ptDim(0) }, fields: "alignment,lineSpacing,spaceAbove,spaceBelow" } },
      );
      for (const { start, end, run: r } of runRanges) {
        if (end <= start) continue;
        const style: Dict = {}, fields: string[] = [];
        if (r.bold !== undefined && r.bold !== !!base.bold) (style.bold = r.bold), fields.push("bold");
        if (r.fontSize !== base.fontSize) (style.fontSize = ptDim(r.fontSize)), fields.push("fontSize");
        if (r.link) {
          style.link = resolveLinkTarget(r.link);
          style.underline = true;
          fields.push("link", "underline");
        }
        if (r.color.hex !== base.color.hex || r.color.role !== base.color.role || r.link) {
          style.foregroundColor = { opaqueColor: paintColor(r.color) };
          fields.push("foregroundColor");
        }
        if (fields.length) {
          const req = { updateTextStyle: { objectId: oid, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: end }, style, fields: fields.join(",") } };
          if (r.link && !("url" in r.link)) pendingLinks.push(req);
          else reqs.push(req);
        }
      }
      if (base.mono) {
        for (const m of text.matchAll(/[ -~]+/g)) {
          reqs.push({ updateTextStyle: { objectId: oid, textRange: { type: "FIXED_RANGE", startIndex: m.index, endIndex: m.index + m[0].length }, style: { fontFamily: scene.mono }, fields: "fontFamily" } });
        }
      }
      // 基準の 2 倍以上の大きさの段落は行間を 100 にする
      if (baseSpacing > 100) {
        for (const { start, end, para } of paraRanges) {
          const big = Math.max(0, ...para.runs.filter((r) => r.text).map((r) => r.fontSize));
          if (big >= 2 * base.fontSize) {
            reqs.push({ updateParagraphStyle: { objectId: oid, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: end }, style: { lineSpacing: 100 }, fields: "lineSpacing" } });
          }
        }
      }
      const gap = firstPara?.spaceBelow ?? 0;
      if (gap > 0 && text.includes("\n")) {
        reqs.push({ updateParagraphStyle: { objectId: oid, textRange: { type: "FIXED_RANGE", startIndex: 0, endIndex: text.lastIndexOf("\n") + 1 }, style: { spaceBelow: ptDim(gap) }, fields: "spaceBelow" } });
      }
      for (const { start, contentEnd, para } of paraRanges) {
        if (para.spaceAbove && para.spaceAbove > 0) {
          reqs.push({ updateParagraphStyle: { objectId: oid, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: contentEnd }, style: { spaceAbove: ptDim(para.spaceAbove) }, fields: "spaceAbove" } });
        }
      }
      if (firstPara?.bullet) {
        reqs.push(
          { createParagraphBullets: { objectId: oid, textRange: { type: "ALL" }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } },
          { updateParagraphStyle: { objectId: oid, textRange: { type: "ALL" }, style: { indentStart: ptDim(firstPara.indentStart ?? base.fontSize * 1.3), indentFirstLine: ptDim(firstPara.indentFirstLine ?? base.fontSize / 2) }, fields: "indentStart,indentFirstLine" } },
        );
      }
      return oid;
    };

    const encodeLine = (node: LineNode): string => {
      const startConn = node.startConnection ? { connectedObjectId: idMap.get(node.startConnection.nodeId) ?? node.startConnection.nodeId, connectionSiteIndex: node.startConnection.site } : undefined;
      const endConn = node.endConnection ? { connectedObjectId: idMap.get(node.endConnection.nodeId) ?? node.endConnection.nodeId, connectionSiteIndex: node.endConnection.site } : undefined;
      const oid = addLineRaw(node.x1, node.y1, node.x2, node.y2, node.color, node.width, node.dash, node.endArrow ?? "NONE", node.category, startConn, endConn);
      idMap.set(node.id, oid);
      return oid;
    };

    const encodeImage = (node: ImageNode): string => {
      const oid = nextId();
      idMap.set(node.id, oid);
      let url = node.ref;
      if (!url.startsWith("http")) {
        images.push(url);
        url = `@IMG${images.length - 1}`;
      }
      if (node.fit === "cover") {
        images.push(fitPng(node.rect.w / 72, node.rect.h / 72));
        reqs.push(
          { createImage: { objectId: oid, url: `@IMG${images.length - 1}`, elementProperties: placePt(sid, node.rect.x, node.rect.y, node.rect.w, node.rect.h) } },
          { replaceImage: { imageObjectId: oid, url, imageReplaceMethod: "CENTER_CROP" } },
        );
      } else {
        reqs.push({ createImage: { objectId: oid, url, elementProperties: placePt(sid, node.rect.x, node.rect.y, node.rect.w, node.rect.h) } });
      }
      if (node.alt) reqs.push({ updatePageElementAltText: { objectId: oid, title: node.alt, description: node.alt } });
      return oid;
    };

    const encodeIcon = (node: IconNode): string => {
      const oid = nextId();
      idMap.set(node.id, oid);
      if (node.name.includes(":")) (icons[sid] ??= new Set()).add(node.name);
      const url = iconify(node.name, node.color.hex);
      reqs.push({ createImage: { objectId: oid, url, elementProperties: placePt(sid, node.rect.x, node.rect.y, node.rect.w, node.rect.h) } });
      reqs.push({ updatePageElementAltText: { objectId: oid, title: node.alt ?? node.name, description: node.alt ?? node.name } });
      return oid;
    };

    const encodeTable = (node: TableNode<"resolved">): string => {
      const t = nextId();
      idMap.set(node.id, t);
      const nr = node.minRowHeights.length, nc = node.colWidths.length, nh = node.headerRows ?? 1;
      const whole = { location: { rowIndex: 0, columnIndex: 0 }, rowSpan: nr, columnSpan: nc };
      const rng = (r: number, c: number, rs = 1, cs = 1) => ({ location: { rowIndex: r, columnIndex: c }, rowSpan: rs, columnSpan: cs });
      const bColor = node.borderColor ?? { hex: "DCE0E2" };
      const border = (pos: string, alpha: number, at: Dict = whole) => ({
        updateTableBorderProperties: { objectId: t, tableRange: at, borderPosition: pos, tableBorderProperties: { tableBorderFill: { solidFill: { color: paintColor(bColor), alpha } }, weight: ptDim(0.75) }, fields: "tableBorderFill,weight" },
      });
      const cellProps = (at: Dict, props: Dict, fields: string) => ({ updateTableCellProperties: { objectId: t, tableRange: at, tableCellProperties: props, fields } });
      const fillReq = (at: Dict, color: ResolvedColor) => cellProps(at, { tableCellBackgroundFill: { solidFill: { color: paintColor(color) } } }, "tableCellBackgroundFill");
      const mode = node.borderMode ?? "rows";
      const lines = mode === "rows" ? [border("ALL", 0), border("INNER_HORIZONTAL", 1), border("BOTTOM", 1)] : mode === "grid" ? [border("ALL", 1)] : [border("ALL", 0)];
      const totalW = node.colWidths.reduce((a, b) => a + b, 0);
      const totalMinH = node.minRowHeights.reduce((a, b) => a + b, 0);
      const uniqHs: number[] = [];
      for (const h of node.minRowHeights) if (!uniqHs.includes(h)) uniqHs.push(h);
      reqs.push(
        { createTable: { objectId: t, rows: nr, columns: nc, elementProperties: placePt(sid, node.rect.x, node.rect.y, totalW, totalMinH) } },
        ...lines,
        ...(node.vlines ? ["LEFT", "INNER_VERTICAL", "RIGHT"].map((pos) => border(pos, 1, rng(nh, node.vlines![0], nr - nh, node.vlines![1]))) : []),
        cellProps(whole, { contentAlignment: node.tableValign ?? "MIDDLE" }, "contentAlignment"),
        ...uniqHs.map((h) => ({ updateTableRowProperties: { objectId: t, rowIndices: node.minRowHeights.flatMap((v, r) => (v === h ? [r] : [])), tableRowProperties: { minRowHeight: emuFromPt(h) }, fields: "minRowHeight" } })),
        ...node.colWidths.map((w, j) => ({ updateTableColumnProperties: { objectId: t, columnIndices: [j], tableColumnProperties: { columnWidth: emuFromPt(w) }, fields: "columnWidth" } })),
      );
      if (node.rowFills) {
        for (let r = 0; r < nr; r++) reqs.push(fillReq(rng(r, 0, 1, nc), node.rowFills[r]!));
      }
      if (node.rangeFills) {
        for (const f of node.rangeFills) reqs.push(fillReq(rng(f.row ?? 0, f.col ?? 0, f.row === null ? nr : 1, f.col === null ? nc : 1), f.color));
      }
      const sameColor = (a: ResolvedColor | undefined, b: ResolvedColor | undefined): boolean =>
        !!a && !!b && a.hex === b.hex && a.role === b.role && (a.alpha ?? 1) === (b.alpha ?? 1);
      const baseFillOf = (r: number, c: number): ResolvedColor | undefined => {
        let res = node.rowFills?.[r];
        for (const f of node.rangeFills ?? []) if ((f.row === null || f.row === r) && (f.col === null || f.col === c)) res = f.color;
        return res;
      };
      for (const cell of node.cells) if (cell.fill && !sameColor(cell.fill, baseFillOf(cell.row, cell.col))) reqs.push(fillReq(rng(cell.row, cell.col, cell.rowSpan, cell.colSpan), cell.fill));
      for (const cell of node.cells) if (cell.valign !== (node.tableValign ?? "MIDDLE")) reqs.push(cellProps(rng(cell.row, cell.col, cell.rowSpan, cell.colSpan), { contentAlignment: cell.valign }, "contentAlignment"));
      for (const cell of node.cells) if (cell.rowSpan > 1 || cell.colSpan > 1) reqs.push({ mergeTableCells: { objectId: t, tableRange: rng(cell.row, cell.col, cell.rowSpan, cell.colSpan) } });
      for (const cell of node.cells) {
        const softOffsets = insertSoftBreaks ? cell.lines.filter((l) => l.soft).map((l) => l.at) : [];
        const { text, paraRanges, runRanges } = flattenParagraphs(cell.paragraphs, softOffsets);
        if (!text) continue;
        const loc = { rowIndex: cell.row, columnIndex: cell.col };
        const base = cell.baseStyle ?? { fontFamily: deckFontFamily, fontSize: 11, bold: false, color: { hex: "303F47" } };
        const firstPara = cell.paragraphs[0];
        const baseSpacing = Math.max(100, ...cell.paragraphs.map((p) => p.lineSpacing));
        reqs.push(
          { insertText: { objectId: t, cellLocation: loc, insertionIndex: 0, text } },
          { updateTextStyle: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, style: { fontFamily: base.fontFamily === FONT ? deckFontFamily : base.fontFamily, fontSize: ptDim(base.fontSize), bold: !!base.bold, foregroundColor: { opaqueColor: paintColor(base.color) } }, fields: "fontFamily,fontSize,bold,foregroundColor" } },
          { updateParagraphStyle: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, style: { lineSpacing: baseSpacing, spaceAbove: ptDim(0), spaceBelow: ptDim(0), alignment: firstPara?.align ?? "START" }, fields: "lineSpacing,spaceAbove,spaceBelow,alignment" } },
        );
        for (const { start, end, run: r } of runRanges) {
          if (end <= start) continue;
          const style: Dict = {}, fields: string[] = [];
          if (r.bold !== undefined && r.bold !== !!base.bold) (style.bold = r.bold), fields.push("bold");
          if (r.fontSize !== base.fontSize) (style.fontSize = ptDim(r.fontSize)), fields.push("fontSize");
          if (r.link) {
            style.link = resolveLinkTarget(r.link);
            style.underline = true;
            fields.push("link", "underline");
          }
          if (r.color.hex !== base.color.hex || r.color.role !== base.color.role || r.link) {
            style.foregroundColor = { opaqueColor: paintColor(r.color) };
            fields.push("foregroundColor");
          }
          if (fields.length) {
            const req = { updateTextStyle: { objectId: t, cellLocation: loc, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: end }, style, fields: fields.join(",") } };
            if (r.link && !("url" in r.link)) pendingLinks.push(req);
            else reqs.push(req);
          }
        }
        if (baseSpacing > 100) {
          for (const { start, end, para } of paraRanges) {
            const big = Math.max(0, ...para.runs.filter((r) => r.text).map((r) => r.fontSize));
            if (big >= 2 * base.fontSize) {
              reqs.push({ updateParagraphStyle: { objectId: t, cellLocation: loc, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: end }, style: { lineSpacing: 100 }, fields: "lineSpacing" } });
            }
          }
        }
        if (base.mono) {
          for (const m of text.matchAll(/[ -~]+/g)) {
            reqs.push({ updateTextStyle: { objectId: t, cellLocation: loc, textRange: { type: "FIXED_RANGE", startIndex: m.index, endIndex: m.index + m[0].length }, style: { fontFamily: scene.mono }, fields: "fontFamily" } });
          }
        }
        if (firstPara?.bullet) {
          reqs.push(
            { createParagraphBullets: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } },
            { updateParagraphStyle: { objectId: t, cellLocation: loc, textRange: { type: "ALL" }, style: { indentStart: ptDim(firstPara.indentStart ?? base.fontSize * 1.3), indentFirstLine: ptDim(firstPara.indentFirstLine ?? base.fontSize / 2) }, fields: "indentStart,indentFirstLine" } },
          );
        }
      }
      return t;
    };

    const encodeNode = (node: SceneNode<"resolved">): string => {
      if (node.kind === "shape") return encodeShape(node);
      if (node.kind === "text") return encodeText(node);
      if (node.kind === "line") return encodeLine(node);
      if (node.kind === "image") return encodeImage(node);
      if (node.kind === "icon") return encodeIcon(node);
      if (node.kind === "table") return encodeTable(node);
      if (node.kind === "group") {
        const kids = node.children.map((c) => encodeNode(c));
        if (kids.length < 2) {
          const single = kids[0] ?? nextId();
          idMap.set(node.id, single);
          return single;
        }
        const gid = node.role === "badge" && node.badgeIndex !== undefined ? `${sid}_b${node.badgeIndex}` : nextId();
        groups.push({ groupObjects: { groupObjectId: gid, childrenObjectIds: kids } });
        idMap.set(node.id, gid);
        return gid;
      }
      throw new KumuError(`Encoder 未対応のノード種別: ${(node as { kind: string }).kind}`);
    };

    // 1. スライド作成＋背景色
    reqs.push({
      createSlide: {
        objectId: sid,
        slideLayoutReference: { layoutId },
        placeholderIdMappings: [{ layoutPlaceholder: { type: "SLIDE_NUMBER" }, objectId: `${sid}_n` }],
      },
    });
    if (page.background) {
      reqs.push({ updatePageProperties: { objectId: sid, pageProperties: { pageBackgroundFill: { solidFill: { color: paintColor(page.background) } } }, fields: "pageBackgroundFill" } });
    }
    if (page.backgroundNodes?.length) {
      for (const bn of page.backgroundNodes) backIds.push(encodeNode(bn));
    }

    // 2. 本文ノード
    for (const n of page.nodes) encodeNode(n);

    // 3. フッター（著作権表示＋ページ番号のスタイル）
    if (page.footer === false) {
      if (pageIdx > 0) reqs.push({ deleteObject: { objectId: `${sid}_n` } });
    } else {
      const footCol = page.footColor ?? (page.dark ? { hex: "DCE0E2" } : { role: "ACCENT5", hex: "5A6F77" });
      const [crx, cry, crw, crh] = footerFrames(layoutDefs({}).footer).copyright.map((v) => v * 72) as [number, number, number, number];
      const fRect = opts.footerCopyright ?? scene.footerCopyright ?? { x: crx, y: cry, w: crw, h: crh };
      if (scene.copyright) {
        encodeText({
          kind: "text",
          id: `${page.id}_copyright`,
          rect: fRect,
          valign: "TOP",
          paragraphs: [{ runs: [{ text: scene.copyright, fontFamily: deckFontFamily, fontSize: COPYRIGHT_PT, color: footCol }], align: "START", lineSpacing: 100 }],
          lines: [],
          baseStyle: { fontFamily: deckFontFamily, fontSize: COPYRIGHT_PT, bold: false, color: footCol },
          footer: true,
        });
      }
      if (pageIdx > 0) {
        reqs.push(
          { updateTextStyle: { objectId: `${sid}_n`, textRange: { type: "ALL" }, style: { fontSize: ptDim(COPYRIGHT_PT), foregroundColor: { opaqueColor: paintColor(footCol) } }, fields: "fontSize,foregroundColor" } },
          { updateParagraphStyle: { objectId: `${sid}_n`, textRange: { type: "ALL" }, style: { lineSpacing: 100, spaceAbove: ptDim(0), spaceBelow: ptDim(0) }, fields: "lineSpacing,spaceAbove,spaceBelow" } },
        );
      }
    }

    // 4. spotlight の覆いと文字（フッターのあとに描く）
    if (page.overlayNodes?.length) {
      for (const ov of page.overlayNodes) encodeNode(ov);
    }

    // 5. ページ間リンク・グループ化・領域および背景の最背面化・先頭スライドのページ番号削除
    reqs.push(...pendingLinks, ...groups);
    for (const lg of page.lowerGroups ?? []) {
      const phys = lg.map((id) => idMap.get(id)).filter((x): x is string => !!x);
      if (phys.length) reqs.push({ updatePageElementsZOrder: { pageElementObjectIds: phys, operation: "SEND_TO_BACK" } });
    }
    if (backIds.length) reqs.push({ updatePageElementsZOrder: { pageElementObjectIds: backIds, operation: "SEND_TO_BACK" } });
    if (pageIdx === 0) reqs.push({ deleteObject: { objectId: `${sid}_n` } });

    pageRequests[sid] = reqs;
    allReqs.push(...reqs);
  });

  // 5. 契約 2: エンコード後のページ単位 batchUpdate 要求から正規化ハッシュを算出
  const pageHashes = computePageHashes(slides, pageRequests, images, pageNames);

  return { run, slides, requests: allReqs, pageRequests, pageHashes, idMap, images, notes, pageNames, icons };
}

const sha256 = (b: string | Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** pagesOf と同じ正規化（ページ内出現順 #0, #1, … ID・画像 SHA-256・リンク正規化・配列順保持の canonJson）を行う。 */
export function normalizeRequestsByPage(
  slides: readonly string[],
  pageRequests: Readonly<Record<string, readonly Dict[]>>,
  images: readonly string[],
  pageNames: Readonly<Record<string, string>>,
): { readonly canonical: Readonly<Record<string, string>>; readonly hashes: Readonly<Record<string, string>> } {
  const names: Record<string, string> = {};
  for (const [n, sid] of Object.entries(pageNames)) names[sid] = n;
  const imgSha: Record<string, string> = {};
  const hashImg = (u: string): string => {
    const m = /^@IMG(\d+)$/.exec(u);
    if (!m) return u;
    const f = images[Number(m[1])]!;
    return (imgSha[f] ??= `@IMG:${sha256(readFileSync(f))}`);
  };

  const links: Record<string, Set<string>> = Object.fromEntries(slides.map((s) => [s, new Set<string>()]));
  const rawCanonical: Record<string, string> = {};
  const rawHash: Record<string, string> = {};

  for (const s of slides) {
    const seen = new Map<string, string>();
    const norm = (x: unknown): unknown => {
      if (Array.isArray(x)) return x.map(norm);
      if (x && typeof x === "object") {
        const o = x as Dict;
        const out: Dict = {};
        for (const [k, v] of Object.entries(o)) {
          if (k === "pageObjectId" && Object.hasOwn(o, "pageObjectId") && Object.keys(o).length === 1 && typeof v === "string") {
            links[s]!.add(v);
            out[k] = `@LINK:${v}`;
          } else if (typeof v === "string" && (k === "objectId" || k.endsWith("ObjectId"))) {
            const base = v.endsWith("_n") ? v.slice(0, -2) : v;
            const suf = v.endsWith("_n") ? "_n" : "";
            if (!seen.has(base)) seen.set(base, `#${seen.size}`);
            out[k] = `${seen.get(base)}${suf}`;
          } else if ((k === "url" || k === "sourceUrl") && typeof v === "string") {
            out[k] = hashImg(v);
          } else if (k === "childrenObjectIds" || k === "pageElementObjectIds") {
            out[k] = (v as string[]).map((id) => {
              if (!seen.has(id)) seen.set(id, `#${seen.size}`);
              return seen.get(id);
            });
          } else {
            out[k] = norm(v);
          }
        }
        return out;
      }
      return x;
    };
    const canon = canonJson(norm(pageRequests[s] ?? []));
    rawCanonical[s] = canon;
    rawHash[s] = sha256(canon).slice(0, 16);
  }

  const canonical: Record<string, string> = {};
  const hashes: Record<string, string> = {};
  for (const s of slides) {
    const resolved = rawCanonical[s]!.replace(/"@LINK:([^"]+)"/g, (_, t: string) =>
      JSON.stringify(`@LINK:${rawHash[t] ?? t}${t in names ? `:${names[t]}` : ""}`));
    canonical[s] = resolved;
    hashes[s] = sha256(resolved).slice(0, 16);
  }
  return { canonical, hashes };
}

function computePageHashes(
  slides: readonly string[],
  pageRequests: Readonly<Record<string, readonly Dict[]>>,
  images: readonly string[],
  pageNames: Readonly<Record<string, string>>,
): Record<string, string> {
  return { ...normalizeRequestsByPage(slides, pageRequests, images, pageNames).hashes };
}

// ---- Google presentations.get → SceneDeck アダプタ（compare / inspect 用） ----

const ptOf = (d: Dict | undefined): number => (d?.magnitude ? (d.unit === "PT" ? d.magnitude : d.magnitude / PT_EMU) : 0);
const hex2 = (v: number | undefined): string => Math.round(Math.max(0, Math.min(1, v ?? 0)) * 255).toString(16).toUpperCase().padStart(2, "0");
const COLOR_ALIAS: Record<string, string> = { TEXT1: "DARK1", BACKGROUND1: "LIGHT1", TEXT2: "DARK2", BACKGROUND2: "LIGHT2" };

function resolveGoogleColor(c: Dict | undefined, scheme: Record<string, string>, alpha?: number): ResolvedColor | undefined {
  if (!c) return undefined;
  if (c.rgbColor) {
    const hex = `${hex2(c.rgbColor.red)}${hex2(c.rgbColor.green)}${hex2(c.rgbColor.blue)}`;
    return { hex, ...(alpha !== undefined && alpha < 1 ? { alpha } : {}) };
  }
  if (c.themeColor) {
    const role = COLOR_ALIAS[c.themeColor] ?? c.themeColor;
    const hex = scheme[role] ?? "000000";
    return { role, hex, ...(alpha !== undefined && alpha < 1 ? { alpha } : {}) };
  }
  return undefined;
}

/** 既存の Google Slides presentations.get JSON を SceneDeck<"estimated">（または resolveTextLayout で resolved）へ変換する。 */
export function fromGooglePresentation(p: Dict): SceneDeck<"estimated"> {
  const sch = schemeOf(p);
  const font = deckFont(p);
  const pw = ptOf(p.pageSize?.width) || 960;
  const ph = ptOf(p.pageSize?.height) || 540;

  type Mat = [number, number, number, number, number, number];
  const ID: Mat = [1, 0, 0, 1, 0, 0];
  const mat = (t: Dict | undefined): Mat => {
    if (!t) return ID;
    const k = t.unit === "PT" ? 1 : 1 / PT_EMU;
    return [t.scaleX ?? 0, t.shearY ?? 0, t.shearX ?? 0, t.scaleY ?? 0, (t.translateX ?? 0) * k, (t.translateY ?? 0) * k];
  };
  const mul = (a: Mat, b: Mat): Mat => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const ap = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const bbox = (m: Mat, w: number, h: number): RectPt => {
    const ps = [ap(m, 0, 0), ap(m, w, 0), ap(m, 0, h), ap(m, w, h)];
    const xs = ps.map((q) => q[0]), ys = ps.map((q) => q[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };

  const toParagraphs = (text: Dict | undefined): TextParagraph[] => {
    const out: TextParagraph[] = [];
    for (const te of text?.textElements ?? []) {
      if (te.paragraphMarker) {
        const ps = te.paragraphMarker.style ?? {};
        out.push({
          runs: [],
          align: ps.alignment ?? "START",
          lineSpacing: ps.lineSpacing ?? 100,
          ...(ps.spaceAbove ? { spaceAbove: ptOf(ps.spaceAbove) } : {}),
          ...(ps.spaceBelow ? { spaceBelow: ptOf(ps.spaceBelow) } : {}),
          ...(te.paragraphMarker.bullet ? { bullet: true } : {}),
          ...(ps.indentStart ? { indentStart: ptOf(ps.indentStart) } : {}),
          ...(ps.indentFirstLine ? { indentFirstLine: ptOf(ps.indentFirstLine) } : {}),
        });
      } else if (te.textRun || te.autoText) {
        if (!out.length) out.push({ runs: [], align: "START", lineSpacing: 100 });
        const tr = te.textRun ?? te.autoText;
        const st = tr.style ?? {};
        const col = resolveGoogleColor(st.foregroundColor?.opaqueColor, sch) ?? { hex: sch.DARK1 ?? "000000" };
        const link: TextLink | undefined = st.link?.url ? { url: st.link.url } : st.link?.pageObjectId ? { pageId: st.link.pageObjectId } : typeof st.link?.slideIndex === "number" ? { pageIndex: st.link.slideIndex } : undefined;
        (out.at(-1)!.runs as TextRun[]).push({
          text: String(tr.content ?? ""),
          fontFamily: st.weightedFontFamily?.fontFamily ?? st.fontFamily ?? font,
          fontSize: ptOf(st.fontSize) || 14,
          ...(st.bold || (st.weightedFontFamily?.weight ?? 400) >= 600 ? { bold: true } : {}),
          ...(st.italic ? { italic: true } : {}),
          ...(st.underline ? { underline: true } : {}),
          ...(st.strikethrough ? { strikethrough: true } : {}),
          ...(st.baselineOffset === "SUPERSCRIPT" || st.baselineOffset === "SUBSCRIPT" ? { baselineOffset: st.baselineOffset } : {}),
          color: col,
          ...(link ? { link } : {}),
        });
      }
    }
    for (const para of out) {
      const last = para.runs.at(-1);
      if (last && last.text.endsWith("\n")) {
        (para.runs as TextRun[])[para.runs.length - 1] = { ...last, text: last.text.slice(0, -1) };
      }
    }
    return out;
  };

  const toNodes = (els: Dict[], parent: Mat): SceneNode<"estimated">[] => {
    const out: SceneNode<"estimated">[] = [];
    for (const e of els) {
      const m = mul(parent, mat(e.transform));
      const id = String(e.objectId ?? "");
      if (e.elementGroup) {
        const children = toNodes(e.elementGroup.children ?? [], m);
        out.push({ kind: "group", id, children });
        continue;
      }
      const w = ptOf(e.size?.width), h = ptOf(e.size?.height);
      const rect = bbox(m, w, h);
      if (e.shape) {
        const props = e.shape.shapeProperties ?? {};
        const sf = props.shapeBackgroundFill?.propertyState === "NOT_RENDERED" ? undefined : props.shapeBackgroundFill?.solidFill;
        const fill = sf ? resolveGoogleColor(sf.color, sch, sf.alpha) : undefined;
        const ol = props.outline?.propertyState === "NOT_RENDERED" ? undefined : props.outline;
        const olCol = ol?.outlineFill?.solidFill ? resolveGoogleColor(ol.outlineFill.solidFill.color, sch, ol.outlineFill.solidFill.alpha) : undefined;
        const stroke = olCol ? { color: olCol, width: ptOf(ol?.weight) || 1, dash: ol?.dashStyle } : undefined;
        const shapeType = e.shape.shapeType ?? "RECTANGLE";
        if (fill || stroke) {
          out.push({ kind: "shape", id: e.shape.text ? `${id}_bg` : id, rect, shapeType, fill, stroke, ...(m[0] < 0 ? { flipX: true } : {}), ...(m[3] < 0 ? { flipY: true } : {}) });
        }
        if (e.shape.text) {
          out.push({
            kind: "text",
            id,
            rect,
            valign: props.contentAlignment ?? "TOP",
            shapeType,
            paragraphs: toParagraphs(e.shape.text),
            lines: undefined,
            ...(e.shape.placeholder?.type === "SLIDE_NUMBER" ? { placeholder: "SLIDE_NUMBER" as const } : {}),
          });
        }
      } else if (e.line) {
        const lp = e.line.lineProperties ?? {};
        const col = lp.lineFill?.solidFill ? resolveGoogleColor(lp.lineFill.solidFill.color, sch, lp.lineFill.solidFill.alpha) : { hex: "000000" };
        if (col) {
          const [x1, y1] = ap(m, 0, 0), [x2, y2] = ap(m, w, h);
          out.push({
            kind: "line", id, x1, y1, x2, y2,
            category: e.line.lineCategory === "BENT" ? "BENT" : e.line.lineCategory === "CURVED" ? "CURVED" : "STRAIGHT",
            lineType: e.line.lineType,
            color: col, width: ptOf(lp.weight) || 1, dash: lp.dashStyle,
            startArrow: lp.startArrow, endArrow: lp.endArrow,
            ...(lp.startConnection ? { startConnection: { nodeId: lp.startConnection.connectedObjectId, site: lp.startConnection.connectionSiteIndex } } : {}),
            ...(lp.endConnection ? { endConnection: { nodeId: lp.endConnection.connectedObjectId, site: lp.endConnection.connectionSiteIndex } } : {}),
          });
        }
      } else if (e.image) {
        const ref = e.image.contentUrl ?? e.image.sourceUrl ?? "";
        out.push({ kind: "image", id, rect, ref, alt: e.description || e.title });
      }
    }
    return out;
  };

  const pages: ScenePage<"estimated">[] = (p.slides ?? []).map((s: Dict, idx: number) => {
    const bgFill = s.pageProperties?.pageBackgroundFill?.solidFill;
    const background = bgFill ? resolveGoogleColor(bgFill.color, sch, bgFill.alpha) : undefined;
    return {
      id: String(s.objectId ?? `p${idx + 1}`),
      pageLayout: "page",
      background,
      notes: "",
      nodes: toNodes(s.pageElements ?? [], ID),
    };
  });

  return {
    format: SCENE_FORMAT,
    title: String(p.title ?? ""),
    pageSize: { w: pw, h: ph },
    themeName: "google",
    font,
    mono: "Cascadia Mono",
    cornerRadius: 7.2,
    copyright: "",
    composer: "default",
    textLayout: "estimated",
    pages,
    diagnostics: [],
  };
}
