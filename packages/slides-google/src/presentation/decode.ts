// Google presentations.get の形を、行決定と描画に渡す SceneDeck に変換する。
import { FONT } from "@kumu/core/brand";
import { CORNER_RADIUS } from "@kumu/slides-core/layout/constants";
import {
  SCENE_FORMAT, type RectPt, type ResolvedColor, type SceneDeck, type SceneNode, type ScenePage,
  type SceneTransform, type TableBorder, type TableCellNode, type TextLink, type TextParagraph, type TextRun,
} from "@kumu/core/scene";
import { deckFont, scheme as schemeOf } from "@kumu/slides-core/theme";
import { type Dict } from "@kumu/elements/theme";
import { ap, mat, mul, pt, type M } from "./geometry.ts";

export type Presentation = { slides?: Dict[]; masters?: Dict[]; layouts?: Dict[]; pageSize?: Dict; [k: string]: unknown };

export function toTextParagraphs(text: Dict | undefined, opts: { defaultFont?: string; scheme?: Record<string, string> } = {}): TextParagraph[] {
  const { defaultFont = FONT, scheme: sch = {} } = opts;
  const out: TextParagraph[] = [];
  for (const te of text?.textElements ?? []) {
    if (te.paragraphMarker) {
      const ps = te.paragraphMarker.style ?? {};
      out.push({
        runs: [],
        align: ps.alignment ?? "START",
        lineSpacing: ps.lineSpacing ?? 100,
        ...(ps.spaceAbove ? { spaceAbove: pt(ps.spaceAbove) } : {}),
        ...(ps.spaceBelow ? { spaceBelow: pt(ps.spaceBelow) } : {}),
        ...(te.paragraphMarker.bullet ? { bullet: true } : {}),
        ...(ps.indentStart ? { indentStart: pt(ps.indentStart) } : {}),
        ...(ps.indentFirstLine ? { indentFirstLine: pt(ps.indentFirstLine) } : {}),
      });
    } else if (te.textRun || te.autoText) {
      if (!out.length) out.push({ runs: [], align: "START", lineSpacing: 100 });
      const tr = te.textRun ?? te.autoText;
      const st = tr.style ?? {};
      const col = resolveGoogleColor(st.foregroundColor?.opaqueColor, sch) ?? { hex: sch.DARK1 ?? "000000" };
      const link: TextLink | undefined = st.link?.url ? { url: st.link.url } : st.link?.pageObjectId ? { pageId: st.link.pageObjectId } : typeof st.link?.slideIndex === "number" ? { pageIndex: st.link.slideIndex } : undefined;
      (out.at(-1)!.runs as TextRun[]).push({
        text: String(tr.content ?? ""),
        fontFamily: (st.weightedFontFamily?.fontFamily ?? st.fontFamily ?? defaultFont).replace(/[\u0000-\u001f'"\\;]/g, ""),
        fontSize: pt(st.fontSize) || 14,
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
}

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
  const pw = pt(p.pageSize?.width) || 960;
  const ph = pt(p.pageSize?.height) || 540;

  const ID: M = [1, 0, 0, 1, 0, 0];
  const bbox = (m: M, w: number, h: number): RectPt => {
    const ps = [ap(m, 0, 0), ap(m, w, 0), ap(m, 0, h), ap(m, w, h)];
    const xs = ps.map((q) => q[0]), ys = ps.map((q) => q[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };

  const toNodes = (els: Dict[], parent: M, sch: Record<string, string>, prefix = ""): SceneNode<"estimated">[] => {
    const out: SceneNode<"estimated">[] = [];
    for (const e of els) {
      if (e.shape?.placeholder && !e.transform) continue;
      const m = mul(parent, mat(e.transform));
      const id = prefix + String(e.objectId ?? "");
      if (e.elementGroup) {
        const children = toNodes(e.elementGroup.children ?? [], m, sch, prefix);
        out.push({ kind: "group", id, children });
        continue;
      }
      const w = pt(e.size?.width), h = pt(e.size?.height);
      const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
      // 水平・垂直の線では一方の縮尺が 0 でも、線幅をつぶさない直交軸を残す。
      const a = sx ? m[0] / sx : sy ? m[3] / sy : 1, b = sx ? m[1] / sx : sy ? -m[2] / sy : 0;
      // 文字の大きさは物理 pt のまま、回転・反転・せん断だけを別に保持する。
      const transform: SceneTransform | undefined = m[1] || m[2] || m[0] < 0 || m[3] < 0
        ? [a, b, sy ? m[2] / sy : -b, sy ? m[3] / sy : a, m[4], m[5]] : undefined;
      const rect = transform ? { x: 0, y: 0, w: w * sx, h: h * sy } : bbox(m, w, h);
      const geometry = transform ? { transform } : {};
      if (e.shape) {
        const props = e.shape.shapeProperties ?? {};
        const sf = props.shapeBackgroundFill?.propertyState === "NOT_RENDERED" ? undefined : props.shapeBackgroundFill?.solidFill;
        const fill = sf ? resolveGoogleColor(sf.color, sch, sf.alpha) : undefined;
        const ol = props.outline?.propertyState === "NOT_RENDERED" ? undefined : props.outline;
        const olCol = ol?.outlineFill?.solidFill ? resolveGoogleColor(ol.outlineFill.solidFill.color, sch, ol.outlineFill.solidFill.alpha) : undefined;
        const stroke = olCol ? { color: olCol, width: pt(ol?.weight) || 1, dash: ol?.dashStyle } : undefined;
        const shapeType = e.shape.shapeType ?? "RECTANGLE";
        if (fill || stroke) {
          out.push({ kind: "shape", id: e.shape.text ? `${id}_bg` : id, rect, shapeType, fill, stroke, ...geometry });
        }
        if (e.shape.text) {
          out.push({
            kind: "text",
            ...geometry,
            id,
            rect,
            valign: props.contentAlignment ?? "TOP",
            shapeType,
            paragraphs: toTextParagraphs(e.shape.text, { defaultFont: font, scheme: sch }),
            lines: undefined,
            ...(e.shape.placeholder?.type === "SLIDE_NUMBER" ? { placeholder: "SLIDE_NUMBER" as const } : {}),
          });
        }
      } else if (e.line) {
        const lp = e.line.lineProperties ?? {};
        const col = lp.lineFill?.solidFill ? resolveGoogleColor(lp.lineFill.solidFill.color, sch, lp.lineFill.solidFill.alpha) : { hex: "000000" };
        if (col) {
          const [x1, y1] = transform ? [0, 0] : ap(m, 0, 0), [x2, y2] = transform ? [rect.w, rect.h] : ap(m, w, h);
          out.push({
            kind: "line", id, x1, y1, x2, y2, ...geometry,
            category: e.line.lineCategory === "BENT" ? "BENT" : e.line.lineCategory === "CURVED" ? "CURVED" : "STRAIGHT",
            lineType: e.line.lineType,
            color: col, width: pt(lp.weight) || 1, dash: lp.dashStyle,
            startArrow: lp.startArrow, endArrow: lp.endArrow,
            ...(lp.startConnection ? { startConnection: { nodeId: prefix + lp.startConnection.connectedObjectId, site: lp.startConnection.connectionSiteIndex } } : {}),
            ...(lp.endConnection ? { endConnection: { nodeId: prefix + lp.endConnection.connectedObjectId, site: lp.endConnection.connectionSiteIndex } } : {}),
          });
        }
      } else if (e.image) {
        const ref = e.image.contentUrl ?? e.image.sourceUrl ?? "";
        const crop = e.image.imageProperties?.cropProperties;
        out.push({ kind: "image", id, rect, ref, ...geometry, alt: e.description || e.title,
          ...(e.image.imageReplaceMethod === "CENTER_CROP" ? { fit: "cover" as const } : {}),
          ...(crop ? { crop: { left: crop.leftOffset, right: crop.rightOffset, top: crop.topOffset, bottom: crop.bottomOffset } } : {}),
        });
      } else if (e.table) {
        const t = e.table;
        const colWidths: number[] = (t.tableColumns ?? []).map((c: Dict) => pt(c.columnWidth));
        const rowHeights: number[] = (t.tableRows ?? []).map((r: Dict) => pt(r.rowHeight) || pt(r.tableRowProperties?.minRowHeight));
        const cells: TableCellNode<"estimated">[] = [];
        (t.tableRows ?? []).forEach((r: Dict, ri: number) => (r.tableCells ?? []).forEach((c: Dict, ci: number) => {
          const loc = c.location ?? { rowIndex: ri, columnIndex: ci };
          if ((c.rowSpan ?? 1) < 1 || (c.columnSpan ?? 1) < 1) return; // 結合で隠れたセル
          const sf = c.tableCellProperties?.tableCellBackgroundFill?.solidFill;
          cells.push({
            row: loc.rowIndex ?? ri, col: loc.columnIndex ?? ci, rowSpan: c.rowSpan ?? 1, colSpan: c.columnSpan ?? 1,
            ...(sf ? { fill: resolveGoogleColor(sf.color, sch, sf.alpha) } : {}),
            valign: c.tableCellProperties?.contentAlignment ?? "TOP",
            paragraphs: toTextParagraphs(c.text, { defaultFont: font, scheme: sch }), lines: undefined,
          });
        }));
        const border = (b: Dict | undefined): TableBorder | null => {
          const p0 = b?.tableBorderProperties, f = p0?.tableBorderFill?.solidFill;
          if (!f || (f.alpha ?? 1) === 0) return null;
          return { color: resolveGoogleColor(f.color, sch, f.alpha) ?? { hex: "000000" }, width: pt(p0.weight) || 1, ...(p0.dashStyle ? { dash: p0.dashStyle } : {}) };
        };
        const rows = (rs: Dict[] | undefined) => rs?.map((r: Dict) => (r.tableBorderCells ?? []).map((c: Dict) => border(c)));
        out.push({
          kind: "table", id, ...geometry, rect: { ...rect, w: colWidths.reduce((a, b) => a + b, 0), h: rowHeights.reduce((a, b) => a + b, 0) },
          colWidths, rowHeights, minRowHeights: rowHeights, cells,
          ...(t.horizontalBorderRows ? { horizontalBorders: rows(t.horizontalBorderRows) } : {}),
          ...(t.verticalBorderRows ? { verticalBorders: rows(t.verticalBorderRows) } : {}),
        });
      }
    }
    return out;
  };

  const pages: ScenePage<"estimated">[] = (p.slides ?? []).map((s: Dict, idx: number) => {
    const id = String(s.objectId ?? `p${idx + 1}`);
    const props = s.slideProperties ?? {};
    const layout = (p.layouts ?? []).find((l: Dict) => l.objectId === props.layoutObjectId);
    const master = (p.masters ?? []).find((m: Dict) => m.objectId === (props.masterObjectId ?? layout?.layoutProperties?.masterObjectId)) ?? p.masters?.[0];
    const colors = { ...sch };
    for (const pg of [master, layout, s]) if (pg) Object.assign(colors, schemeOf({ masters: [pg] }));
    let background: ResolvedColor | undefined;
    const backgroundNodes: SceneNode<"estimated">[] = [];
    for (const pg of [s, layout, master]) {
      const fill = pg?.pageProperties?.pageBackgroundFill;
      if (!fill || fill.propertyState === "INHERIT") continue;
      if (fill.propertyState !== "NOT_RENDERED" && fill.solidFill)
        background = resolveGoogleColor(fill.solidFill.color, colors, fill.solidFill.alpha);
      const ref = fill.propertyState !== "NOT_RENDERED" && fill.stretchedPictureFill?.contentUrl;
      if (ref) backgroundNodes.push({ kind: "image", id: `${id}@background`, rect: { x: 0, y: 0, w: pw, h: ph }, ref, crop: {} });
      break;
    }
    const under = [master, layout].flatMap((pg) => (pg?.pageElements ?? []).filter((e: Dict) => !e.shape?.placeholder));
    const notesId = s.slideProperties?.notesPage?.notesProperties?.speakerNotesObjectId;
    const notesEl = (s.slideProperties?.notesPage?.pageElements ?? []).find((e: Dict) => e.objectId === notesId);
    const notes = (notesEl?.shape?.text?.textElements ?? []).map((te: Dict) => te.textRun?.content ?? "").join("").replace(/\n$/, "");
    // Google のデッキはフッターを要素として持つので、描く側で足さない
    return {
      id,
      pageLayout: "page",
      background,
      footer: false,
      notes,
      backgroundNodes: [...backgroundNodes, ...toNodes(under, ID, colors, `${id}@`)],
      nodes: toNodes(s.pageElements ?? [], ID, colors),
    };
  });

  return {
    format: SCENE_FORMAT,
    title: String(p.title ?? ""),
    pageSize: { w: pw, h: ph },
    themeName: "google",
    font,
    mono: "Cascadia Mono",
    cornerRadius: CORNER_RADIUS * 72,
    copyright: "",
    composer: "default",
    textLayout: "estimated",
    pages,
    diagnostics: [],
  };
}
