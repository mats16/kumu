import { lum } from "@kumu/core/color";
import { CELL_X, TEXT_X, resolveNode, type TableNode, type Faces, type ResolvedColor, type SceneNode, type TableCellNode } from "@kumu/core/scene";
import type { HtmlOrigin } from "@kumu/core/origin";
import { roundHalfEven } from "@kumu/core/py";
import type { HtmlPart } from "@kumu/render/viewer-input";
import type { HtmlRule } from "@kumu/slides-core/lint-rules";
import type { Rect } from "@kumu/slides-core/spec/geometry";
import { tokens, type cssTheme } from "./theme.ts";
import { fail, hex, px, resolve, type Styles } from "./css.ts";
import { collapsible, inline, paragraph, typography, type Style } from "./text.ts";
import { asset, decoration, gradient } from "./decoration.ts";

const pt = (x: number) => roundHalfEven(x * 0.75, 4);
const box = (x: number, y: number, w: number, h: number) => ({ x: pt(x), y: pt(y), w: pt(w), h: pt(h) });
const index = (e: Element) => Number(e.getAttribute("data-kumu-index"));
const id = (e: Element, role: string) => JSON.stringify([e.closest("section[data-slide]")!.id, e.id || index(e), role]);
const part = (tag: string, style: Styles = {}): HtmlPart => ({ tag, style, children: [] });

export async function layout(
  root: Element,
  theme: ReturnType<typeof cssTheme>,
  colors: Record<string, ResolvedColor>,
  faces: Faces,
  pages: string[],
  scale: number,
  origins: readonly HtmlOrigin[],
) {
  const { ctx, styles } = theme;
  function source(e: Element) {
    const { line, range } = origins[index(e)]!;
    return { tag: e.localName, line, range, id: e.id || undefined };
  }
  const nodes: SceneNode<"estimated">[] = [],
    warnings: [HtmlRule, string, number][] = [];
  const textBounds: Record<string, Rect[]> = {};
  const itemHeights = new Map<string, number>();
  const literals = new Set<string>();
  let first: number | undefined;
  function paint(e: Element, value: string, vars: Styles): ResolvedColor {
    const code = hex(resolve(value, vars));
    const seen = new Set<string>();
    for (let v: string | undefined = value; v;) {
      const key: string | undefined = /^var\(\s*--([\w-]+)\s*\)$/.exec(v)?.[1];
      if (!key || seen.has(key)) break;
      seen.add(key);
      const name = Object.keys(colors).find(k => k === key || tokens[k] === key);
      if (name && colors[name]!.hex === code) return colors[name]!;
      v = vars["--" + key];
    }
    first ??= index(e);
    literals.add("#" + code);
    return { hex: code };
  }
  function childStyle(e: Element, p: Style, omitDefaults?: string[]): Style {
    const s = styles.style(e, p.vars, omitDefaults);
    if (inline(e) && Object.keys(s.values).some(k => !/^(font-.+|color|text-decoration|white-space)$/.test(k)))
      fail("Position the paragraph and set line-height there. Use individual font properties on inline text.");
    const whiteSpace = s.values["white-space"] ?? (e.localName === "pre" ? "pre-wrap" : p.whiteSpace);
    if (!["normal", "pre-wrap"].includes(whiteSpace)) fail("Use white-space: normal or pre-wrap.");
    const lineHeight = s.values["line-height"] ?? p.lineHeight;
    const height = lineHeight.endsWith("px") ? px(lineHeight) : Number(lineHeight);
    if (!Number.isFinite(height) || height <= 0) fail("Use a positive line-height.");
    const alignment = s.values["text-align"];
    if (alignment && !/^(left|right|center|start|end)$/.test(alignment)) fail("Use left, right or center text alignment.");
    const align = !alignment ? p.align : alignment === "center" ? "CENTER" : /^(right|end)$/.test(alignment) ? "END" : "START";
    const raw = s.raw.color ?? (e.localName === "a" ? "var(--accent-text)" : undefined);
    const ink = typography(e, s.values, p.ink, raw ? paint(e, raw, s.vars) : p.ink.color, ctx.font, ctx.mono);
    return { ...s, ink, align, whiteSpace, lineHeight };
  }
  const base = { ...styles.root, ink: { fontFamily: ctx.font, fontSize: 18, color: colors.TEXT! }, lineHeight: "1.2", whiteSpace: "normal", align: "START" as const };
  const html = childStyle(styles.document.documentElement, base);
  const body = childStyle(styles.document.body, html);
  for (const s of [html, body])
    if (Object.keys(s.values).some(k => !/^(font-.+|color|line-height|white-space|text-align)$/.test(k)))
      fail("Put layout and decoration on the slide or its parts, not html or body.");
  const text = (e: Element, s: Style, w: number) => paragraph(e, s, childStyle, faces, ctx.metrics, pt(w), pages);
  function typeset(view: HtmlPart, s: Style, result: ReturnType<typeof text>) {
    // 親の既定の行高が小さい文字だけの行を押し広げないようにする。
    const size = result.lines.reduce((min, line) => Math.min(min, line.big), s.ink.fontSize);
    Object.assign(view.style, {
      "white-space": "pre",
      "font-family": s.ink.fontFamily,
      "font-size": size / 0.75 + "px",
      "line-height": s.lineHeight,
      "text-align": s.align.toLowerCase(),
    });
  }
  function mergeList(list: Element, at: number) {
    const items = nodes.slice(at);
    const first = items[0];
    if (first?.kind !== "text" || items.length !== list.children.length) return;
    const ref = first.paragraphs[0]!;
    const paragraphs = [];
    let bottom = first.rect.y, last = first;
    for (const item of items) {
      if (item.kind !== "text" || item.baseStyle || item.rect.x !== first.rect.x || item.rect.w !== first.rect.w) return;
      const p = item.paragraphs[0]!;
      if (!p.bullet || p.align !== ref.align || p.indentStart !== ref.indentStart || p.indentFirstLine !== ref.indentFirstLine) return;
      // 固定高や相殺済みのマージンも、前の最終行からの距離で段落間隔に換算する。
      const gap = roundHalfEven(item.rect.y - bottom, 4);
      if (gap < -0.001) return;
      paragraphs.push(gap > 0.001 ? { ...p, spaceAbove: gap } : p);
      bottom = item.rect.y + itemHeights.get(item.id)!;
      last = item;
    }
    const key = id(list, "text");
    textBounds[key] = items.flatMap(item => textBounds[item.id]!);
    nodes.splice(at, items.length, {
      ...first,
      id: key,
      paragraphs,
      rect: { ...first.rect, h: last.rect.y + last.rect.h - first.rect.y },
    });
  }
  let background = colors.BACKGROUND!;
  async function walk(e: Element, parent: Style, x0: number, y0: number, available: number, depth: number, previousBottom = 0) {
    const tag = e.localName,
      s = childStyle(e, parent),
      v = s.values;
    const warn = (rule: HtmlRule, msg: string) => warnings.push([rule, msg, index(e)]);
    const len = (k: string) => px(v[k] ?? "0");
    if (depth > 1 && ((v.position && v.position !== "static") || v.left || v.top)) fail("Use vertical flow inside each slide part.");
    if (
      depth === 1 &&
      (v.position !== "absolute" || v.left === undefined || v.top === undefined || !v.width || (!v.height && !v["min-height"]))
    )
      warn(
        "html/style",
        "Set position:absolute, left, top, width and height or min-height on each direct slide part. Missing dimensions use content flow.",
      );
    if (v.display === "inline" || (v.position && !["relative", "static", "absolute"].includes(v.position)))
      fail("Use absolute slide parts and block flow inside.");
    if (tag !== "svg" && ["stroke", "fill", "stroke-width", "stroke-dasharray", "rx", "ry"].some(k => v[k]))
      fail("Use stroke and fill only on SVG geometry.");
    if (
      !depth &&
      (v.border ||
        v["border-radius"] ||
        v.top ||
        v.left ||
        (v.width && len("width") !== 1280) ||
        (v.height && len("height") !== 720) ||
        Object.keys(v).some(k => k.startsWith("margin-")))
    )
      fail("Keep the slide at 1280 × 720. Put the border or radius on a full-size child.");
    if (!depth && (v.position === "absolute" || v["min-height"])) fail("Keep the slide at 1280 × 720 without offsets.");
    if (depth === 1 && v.position && v.position !== "absolute") fail("Use position:absolute for direct slide parts.");
    const ml = len("margin-left"),
      mt = len("margin-top"),
      mr = len("margin-right"),
      mb = len("margin-bottom");
    // 隣り合う兄弟の上下マージンはブラウザが相殺する。前の下余白は加算済み。
    const overlap = Math.min(Math.max(previousBottom, 0), Math.max(mt, 0)) + Math.max(Math.min(previousBottom, 0), Math.min(mt, 0));
    const x = x0 + ml + len("left"),
      y = (depth === 1 && (v.position === "absolute" || v.top !== undefined) ? 0 : y0) + mt - overlap + len("top");
    const border = v.border && v.border !== "none" ? /^([\d.]+px) solid (.+)$/.exec(v.border) : undefined;
    if (border === null) fail("Use border: 2px solid var(--rule).");
    const bw = border ? px(border[1]!) : 0;
    const l = len("padding-left") + bw,
      r = len("padding-right") + bw,
      t = len("padding-top") + bw,
      b = len("padding-bottom") + bw;
    const media = tag === "img" || tag === "svg";
    const w = !depth
      ? 1280
      : v.width
        ? px(v.width, available)
        : media && e.hasAttribute("width")
          ? Number(e.getAttribute("width"))
          : available - ml - mr;
    const fixed = !depth ? 720 : v.height ? len("height") : media ? Number(e.getAttribute("height")) : undefined;
    const inner = w - l - r;
    if (!(inner > 0) || !Number.isFinite(w) || w > 16384 || (fixed !== undefined && (!Number.isFinite(fixed) || fixed < 0)))
      fail("Use positive, finite part dimensions.");
    const view = part(media ? "img" : tag, {
      display: media ? "block" : "flow-root",
      width: w + "px",
      "box-sizing": "border-box",
      margin: "0",
      padding: "0",
      border: "none",
    });
    view.source = source(e);
    if (!depth) Object.assign(view.style, { position: "relative", overflow: "hidden" });
    if (depth === 1) Object.assign(view.style, { position: "absolute", left: x + "px", top: y + "px" });
    if (depth > 1) Object.assign(view.style, { "margin-left": ml + "px", "margin-top": mt + "px", "margin-bottom": mb + "px" });
    for (const k of ["top", "right", "bottom", "left"]) {
      const pad = len("padding-" + k);
      if (pad < 0) fail("Padding cannot be negative.");
      view.style["padding-" + k] = pad + "px";
    }
    if (tag === "li" && Array.from(e.children).some(c => !inline(c))) fail("Use only text and inline formatting inside li.");
    if (tag === "ol") fail("Use unordered lists or write explicit numbers in paragraphs.");
    const at = nodes.length;
    let content = 0;
    if (media) {
      if (v["border-radius"]) fail("Use an image with baked-in rounded corners.");
      if (!fixed || l + r + t + b || v.background)
        fail("Give images and SVG a height and put padding, borders and backgrounds on a wrapper.");
    } else if (tag === "table") {
      const tableStyle = (el: Element, parent: Style, omitDefaults?: string[]) => {
        const style = childStyle(el, parent, omitDefaults);
        for (const key of Object.keys(style.values)) {
          if (/^(font-.+|color|background|text-decoration|text-align|white-space|line-height)$/.test(key)) continue;
          if ((key === "height" || key === "min-height") && /^(tr|td|th)$/.test(el.localName)) continue;
          fail("Unsupported " + key + " on " + el.localName + ". Use solid fills and fixed cell insets.");
        }
        return style;
      };
      const rows = Array.from(e.children).flatMap(group => {
        if (group.localName === "tr") return [{ row: group, parent: s }];
        const parent = tableStyle(group, s);
        return Array.from(group.children, row => ({ row, parent }));
      });
      const n = rows[0]?.row.children.length ?? 0;
      if (!n || rows.some(({ row }) => row.localName !== "tr" || row.children.length !== n)) fail("Use a rectangular table without merged cells.");
      const cells: TableCellNode<"estimated">[] = [],
        heights: number[] = [];
      const cw = inner / n;
      view.style.display = "table";
      view.style["border-spacing"] = "0";
      view.style["table-layout"] = "fixed";
      for (const [i, { row, parent }] of rows.entries()) {
        const rs = tableStyle(row, parent),
          tr = part("tr");
        // セルの既定色で表・行グループ・行の指定を隠さない。
        const omitDefaults = ["background", "color"].filter(key => key in rs.values || key in parent.values || key in s.values);
        let rh = Math.max(px(rs.values.height ?? "0"), px(rs.values["min-height"] ?? "0"));
        for (const [j, cell] of Array.from(row.children).entries()) {
          if (cell.hasAttribute("rowspan") || cell.hasAttribute("colspan")) fail("Use unmerged cells.");
          const cs = tableStyle(cell, rs, omitDefaults),
            td = part(cell.localName);
          td.source = source(cell);
          const result = text(cell, cs, cw - (2 * CELL_X) / 0.75);
          const layer = [cs, rs, parent].find(layer => layer !== s && layer.values.background && layer.values.background !== "transparent");
          const fill = layer ? paint(cell, layer.raw.background!, layer.vars) : undefined;
          rh = Math.max(rh, px(cs.values.height ?? "0"), px(cs.values["min-height"] ?? "0"), result.height / 0.75 + 19.2);
          cells.push({
            row: i,
            col: j,
            rowSpan: 1,
            colSpan: 1,
            fill,
            valign: "MIDDLE",
            paragraphs: [result.p],
            lines: undefined,
            baseStyle: result.baseStyle ?? result.p.runs[0],
          });
          typeset(td, cs, result);
          Object.assign(td.style, {
            padding: "9.6px " + CELL_X / 0.75 + "px",
            background: fill ? "#" + fill.hex : "transparent",
            "vertical-align": "middle",
          });
          td.children = result.children;
          tr.children.push(td);
        }
        heights.push(pt(rh));
        view.children.push(tr);
        content += rh;
      }
      const table: TableNode<"estimated"> = {
        kind: "table",
        id: id(e, "table"),
        rect: box(x + l, y + t, inner, content),
        cells,
        rowHeights: heights,
        minRowHeights: heights,
        colWidths: Array(n).fill(pt(cw)),
        borderMode: "none",
      };
      // 空セルや最終行に適用される Slides の最小高を含めてから余白を配る。
      const resolved = resolveNode(table, faces);
      if (resolved.kind !== "table") fail("Expected a table.");
      const minimum = resolved.rowHeights.reduce((sum, h) => sum + h, 0) / 0.75;
      const extra = Math.max(0, Math.max(fixed ?? 0, len("min-height")) - t - b - minimum) / rows.length;
      content = minimum + extra * rows.length;
      const rowHeights = resolved.rowHeights.map((h, i) => {
        (view.children[i] as HtmlPart).style.height = h / 0.75 + extra + "px";
        return pt(h / 0.75 + extra);
      });
      nodes.push({ ...table, rect: box(x + l, y + t, inner, content), rowHeights, minRowHeights: rowHeights });
    } else if (Array.from(e.children).some(inline) || Array.from(e.childNodes).some(n =>
      n.nodeType === 3 && (s.whiteSpace === "pre-wrap" && !e.children.length ? n.textContent : n.textContent?.replace(collapsible, "")))) {
      if (!depth) fail("Wrap slide text in a paragraph.");
      const result = text(e, s, inner);
      content = result.hasLine ? result.height / 0.75 : 0;
      const key = id(e, "text"), line = result.lines[0]!, para = result.p;
      const gutter = (para.indentStart ?? 0) / 0.75;
      const textWidth = inner - gutter;
      const rect = box(x + l, y + t, inner, Math.max(content, (fixed ?? 0) - t - b));
      if (para.runs.some(run => run.text)) nodes.push({
        kind: "text",
        id: key,
        rect: { x: rect.x - TEXT_X, y: rect.y - 7.2, w: rect.w + 2 * TEXT_X, h: rect.h + 14.4 },
        valign: "TOP",
        paragraphs: [para],
        ...(result.baseStyle && { baseStyle: result.baseStyle }),
        lines: undefined,
      });
      textBounds[key] = result.lines.map(line => [
        x + l + gutter + (textWidth - line.w / 0.75) * (para.align === "CENTER" ? 0.5 : para.align === "END" ? 1 : 0),
        y + t + line.top / 0.75,
        line.w / 0.75,
        line.height / 0.75,
      ]);
      typeset(view, s, result);
      view.children = result.children;
      // CSS は行間を上下に等分する。Slides は基準線を固定し、余白を行の下に置く。
      let offset: number | undefined;
      if (line && s.ink.fontFamily === "Noto Sans JP" && result.p.runs.every(r => r.fontFamily === s.ink.fontFamily && r.fontSize === s.ink.fontSize)) {
        const [asc, desc] = faces.vertical(s.ink.fontFamily, s.ink.bold ? 700 : 400);
        // Noto Sans JP のブラウザ描画では +0.03em で Google の large 画像との差が最小（docs/rendering.md）。
        const cssBase = (line.height + line.big * (asc - desc)) / 2;
        offset = (line.base + line.big * 0.03 - cssBase) / 0.75;
      }
      // マーカーも本文と同じ基準線補正を受け、li の背景と枠は動かさない。
      if (para.bullet) {
        view.style.color = "#" + para.runs[0]!.color.hex;
        const item = part("div", { "padding-left": gutter + "px", position: "relative" });
        const diameter = 0.44 * line.big / 0.75;
        // Chrome で 22〜36px の和文の字面は行の中心より約 1px 下にある。
        const center = line.height / 0.75 / 2 + (s.ink.fontFamily === "Noto Sans JP" ? 1 : 0);
        const left = (para.indentFirstLine! - 0.54 * line.big) / 0.75;
        const top = center - diameter / 2;
        // 丸は重なり判定に含めるが、項目間隔の計算に使う本文の高さには加えない。
        itemHeights.set(key, roundHalfEven(result.height, 4));
        textBounds[key]!.push([x + l + left, y + t + top + (offset ?? 0), diameter, diameter]);
        const marker = part("span", {
          position: "absolute", left: left + "px", top: top + "px",
          width: diameter + "px", height: diameter + "px", "border-radius": "50%", background: "currentColor",
        });
        item.children = [marker, ...result.children];
        view.children = [item];
      }
      if (offset !== undefined) {
        for (const run of view.children) if (typeof run !== "string") Object.assign(run.style, { position: "relative", top: offset + "px" });
      }
    } else {
      let bottom = 0;
      for (const c of Array.from(e.children)) {
        const child = await walk(c, s, x + l, y + t + content, inner, depth + 1, bottom);
        if (depth) bottom = child.bottom;
        view.children.push(child.view);
        if (depth || !child.placed) content += child.advance;
      }
      if (tag === "ul" && e.children.length > 1 && Array.from(e.children).every(c => c.localName === "li"))
        mergeList(e, at);
    }
    const h = Math.max(fixed ?? content + t + b, len("min-height"));
    if (h > 16384 || (media && w * h * scale * scale > 32000000)) fail("Reduce the image dimensions.");
    if (content + t + b > h + 0.5) fail("Content exceeds its height. Increase height or use min-height.");
    view.style.height = h + "px";
    if (x < 0 || y < 0 || x + w > 1280.1 || y + h > 720.1)
      warn("html/off-page", "Content extends outside the slide. Check the part bounds.");
    const raw = s.raw.background,
      bg = v.background?.replace(/currentcolor/gi, "#" + s.ink.color.hex);
    const radius = len("border-radius");
    if (radius < 0) fail("Use a non-negative border-radius.");
    if (radius && Math.abs(radius - ctx.radius * 96) > 0.01)
      warn("html/corner-radius", "Custom corner radius differs from --corner-radius.");
    const name = e.getAttribute("data-icon");
    if (name) {
      const color = s.ink.color;
      view.icon = { name, color: color.hex };
      view.alt = e.getAttribute("alt") ?? name;
      nodes.push({ kind: "icon", id: id(e, "icon"), name, color, rect: box(x, y, w, h), alt: view.alt });
    } else if (!depth) {
      if (raw) background = paint(e, raw, s.vars);
      view.style.background = "#" + background.hex;
    } else if (media || bg?.startsWith("linear-gradient(")) {
      if (bw || !h || w * h * scale * scale > 32000000) fail("Use an image without a border, up to 32 megapixels.");
      const data =
        tag === "img" ? e.getAttribute("src")! : tag === "svg" ? decoration(e, w, h, s.vars, styles.style, s.ink.color.hex) : gradient(bg!, w, h, radius);
      const ref = await asset(data, w, scale);
      if (media) {
        view.src = tag === "svg" ? "data:image/svg+xml;base64," + Buffer.from(data).toString("base64") : data;
        view.alt = e.getAttribute("alt") ?? "";
      } else {
        view.style.background = bg!;
        view.style["border-radius"] = radius + "px";
      }
      nodes.splice(at, 0, { kind: "image", id: id(e, "image"), ref, rect: box(x, y, w, h), alt: view.alt });
      if (tag !== "img") warn("html/raster", "Decoration exported as PNG. Text outside it stays editable.");
    } else if ((raw || border) && h) {
      const fill = raw && bg !== "transparent" ? paint(e, raw, s.vars) : undefined;
      let frame = s.raw.border;
      // 展開済みの幅と色を使い、枠線全体が変数の場合も色の役割を残す。
      while (frame && /^var\(\s*--[\w-]+\s*\)$/.test(frame)) frame = s.vars[frame.slice(4, -1).trim()];
      const ink = frame?.match(/\s+solid\s+(.+)$/)?.[1];
      const stroke = border ? { width: pt(bw), color: paint(e, ink ?? border[2]!, s.vars) } : undefined;
      if (fill) view.style.background = "#" + fill.hex;
      if (stroke) view.style.border = bw + "px solid #" + stroke.color.hex;
      view.style["border-radius"] = radius + "px";
      if (fill || stroke)
        nodes.splice(at, 0, {
          kind: "shape",
          id: id(e, "box"),
          rect: box(x + bw / 2, y + bw / 2, w - bw, h - bw),
          shapeType: radius ? "ROUND_RECTANGLE" : "RECTANGLE",
          cornerRadius: pt(radius),
          fill,
          stroke,
        });
    }
    return { view, advance: h + mt + mb - overlap, bottom: mb, placed: v.position === "absolute" || v.top !== undefined };
  }
  const { view } = await walk(root, body, 0, 0, 1280, 0);
  if (first !== undefined)
    warnings.push([
      "html/fixed-color",
      "Fixed colors on this page (" + [...literals].join(", ") + ") will not follow theme changes. Use theme CSS variables.",
      first,
    ]);
  const footerColor = (key: string) => {
    const vars = styles.root.vars;
    const name = "--" + key + "-color";
    const dark = "--" + key + "-dark-color";
    const raw = lum(background.hex) < 0.18 && vars[dark] ? vars[dark] : vars[name];
    return raw ? paint(root, raw, vars) : undefined;
  };
  const footerStyles = {
    copyright: { fontSize: theme.copyright.fontSize, color: footerColor("copyright") },
    pageNumber: { fontSize: theme.pageNumber.fontSize, color: footerColor("page-number") },
  };
  return { view, nodes, warnings, textBounds, background, footerStyles };
}
