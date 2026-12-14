import { lum } from "@kumu/core/color";
import { codePoints, strip } from "@kumu/core/py";
import { BAR_MARK, EMU } from "@kumu/slides-core/layout/constants";
import { cells, colorHex, solid, readParagraphs, paragraphText } from "../presentation/elements.ts";
import { pt } from "../presentation/geometry.ts";
import { runWeight } from "@kumu/core/scene";
import { toTextParagraphs } from "../presentation/decode.ts";
import type { Dict } from "@kumu/elements/theme";
import { cut, f2, size, shapeText, hasText, isMono, centerIn, SOURCE_HEAD, THIN, MIN_PT, COL_TOL, type Box } from "./shapes.ts";
import { tableCells } from "./text-layout.ts";
import type { DeckContext, PageContext } from "./page.ts";
import type { ElementFindings } from "./elements.ts";

const BODY_CHARS_MAX = 300, MID_GAP_MAX = 1.5 * EMU, ACCENT_MAX = 3;
const GAP_BELOW = 1.0 * EMU, GAP_BOX = 0.6 * EMU, COL_MAX = 1.0 * EMU, NEST = 0.25 * EMU;
// 大きさの段: 隣の段とは 1.25 倍以上離す。1 行の長さ（全角の字数）。大きな文字（本文の約 1.8 倍）は 1 行に収める。同じ文の繰り返し
export const STEP_MIN = 1.25, LINE_EM_MAX = 40, LARGE_PT = 20, REPEAT_MIN = 3;
// shortcut: stat の caption（12pt の太字）とリード（12pt）は既定で本文（11pt）やカードの見出しの 14pt の隣に来るので、小さいほうが 12pt 以下の組は見ない。部品の既定を段にそろえたら外す
export const STEP_FROM = 12;
/** 記号と空白を除いた文字 2-gram の Jaccard 係数（結論バンドが見出しの言い直しかを見る） */
function textSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const cs = codePoints(s.replace(/[\s、。，．・！？!?（）()「」『』\[\]【】\-—―:：/／]/gu, "").toLowerCase());
    const set = new Set<string>();
    for (let i = 0; i + 1 < cs.length; i++) set.add(cs[i]! + cs[i + 1]!);
    return { len: cs.length, set };
  };
  const A = grams(a), B = grams(b);
  if (A.len < 6 || B.len < 6 || !A.set.size || !B.set.size) return 0;
  let inter = 0;
  for (const x of A.set) if (B.set.has(x)) inter++;
  return inter / (A.set.size + B.set.size - inter);
}

/** 垂直区間 [y0, y1] を統合し、隣接する区間どうしの最大の空き [gap, y1, y2] を返す */
function maxMidGap(intervals: [number, number][]): [number, number, number] | null {
  if (intervals.length < 2) return null;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [sorted[0]!];
  for (const [a, b] of sorted.slice(1)) {
    const last = merged.at(-1)!;
    if (a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  let best: [number, number, number] | null = null;
  for (let i = 1; i < merged.length; i++) {
    const gap = merged[i]![0] - merged[i - 1]![1];
    if (!best || gap > best[0]) best = [gap, merged[i - 1]![1], merged[i]![0]];
  }
  return best;
}

/** 本文の描画構造が一致するページを比べる。内容は除き、全要素の位置と大きさを保つ */
function pageSignature(
  els: [Dict, Box][],
  parts: Set<string>,
  scheme: Record<string, string>,
  bodyBox: [number, number, number, number],
  takeawayBox: Box | null,
  pageElements: Dict[],
): string | null {
  const unsupported = (es: Dict[]): boolean => es.some((e) => {
    const t = e.transform;
    return t && (t.shearX || t.shearY || t.scaleX < 0 || t.scaleY < 0)
      || e.elementGroup && unsupported(e.elementGroup.children ?? []);
  });
  if (unsupported(pageElements)) return null;
  const [bx0, by0, bx1, by1] = bodyBox;
  const structure: string[] = [];
  let largeBox = false;
  for (const [e, b] of els) {
    if (parts.has(e.objectId) || b[0]! + b[2]! <= bx0 || b[0]! >= bx1 || b[1]! < by0 - 0.1 * EMU || b[1]! >= by1
      || takeawayBox && centerIn(b, takeawayBox)) continue;
    if (!b.every(Number.isFinite)) return null;
    const text = shapeText(e);
    if (text && SOURCE_HEAD.test(text)) continue;
    let kind: unknown;
    if (e.table) kind = ["table", e.table.columns, e.table.tableRows?.length];
    else if (e.image) kind = "image";
    else if (e.line) kind = ["line", e.line.lineProperties?.startArrow, e.line.lineProperties?.endArrow];
    else if (e.shape) {
      const fill = solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme);
      const outline = colorHex(e.shape.shapeProperties?.outline?.outlineFill?.solidFill?.color, scheme);
      if (!text && !fill && !outline) continue;
      const ps = readParagraphs(e.shape.text);
      kind = [e.shape.shapeType, !!text, !!fill, !!outline,
        (e.shape.text?.textElements ?? []).filter((t: Dict) => t.paragraphMarker?.bullet).length,
        [...new Set(ps.flatMap((p) => p[1].filter(([c]) => strip(c)).map(([, st]) => size(st))))].sort()];
      if ((fill || outline) && b[2]! >= 1.5 * EMU && b[3]! >= 0.6 * EMU) largeBox = true;
    } else return null;
    structure.push(JSON.stringify([kind, b]));
  }
  return structure.length ? `${largeBox ? "cards:" : "body:"}${JSON.stringify(structure.sort())}` : null;
}
/** 中心のそろう重なった塗りの図形（角丸を組む縦横の四角・同じ箱の枠線の色の四角）を 1 つの箱にまとめる。
 * 中心のずれる図形（カードの縁に掛けた札）と、縦横とも NEST より大きい箱の中にあるもの（入れ子）はまとめない */
function mergeShapes(items: [Dict, Box][]): [Dict[], Box][] {
  const nested = (a: Box, c: Box) => a[2]! > c[2]! + NEST && a[3]! > c[3]! + NEST && centerIn(c, a);
  const mid = (a: Box) => [a[0]! + a[2]! / 2, a[1]! + a[3]! / 2];
  const concentric = (a: Box, c: Box) => mid(a).every((v, j) => Math.abs(v - mid(c)[j]!) <= 0.2 * EMU);
  const out: [Dict[], Box][] = [];
  for (const [e, c] of items) {
    const m = out.find(([, m]) => concentric(m, c) && !nested(m, c) && !nested(c, m));
    if (!m) { out.push([[e], [...c]]); continue; }
    const b = m[1], x0 = Math.min(b[0]!, c[0]!), y0 = Math.min(b[1]!, c[1]!);
    b.splice(0, 4, x0, y0, Math.max(b[0]! + b[2]!, c[0]! + c[2]!) - x0, Math.max(b[1]! + b[3]!, c[1]! + c[3]!) - y0);
    m[0].push(e);
  }
  return out;
}

/** 塗りの箱（入れ子でないもの）を左端で列に分け、隣り合う列（横に重ならず、縦に重なる）の上端・下端のずれを返す */
function columnMisalign(cards: Box[], filled: Box[]): string[] {
  const merged: Box[] = []; // 重なる箱（角丸を組む四角・枠線の色の四角）は 1 枚の箱にまとめる
  for (const c of [...cards].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)) {
    const m = merged.find((m) => c[0]! < m[0]! + m[2]! && m[0]! < c[0]! + c[2]! && c[1]! < m[1]! + m[3]! && m[1]! < c[1]! + c[3]!);
    if (!m) { merged.push([...c]); continue; }
    const x0 = Math.min(m[0]!, c[0]!), y0 = Math.min(m[1]!, c[1]!);
    m.splice(0, 4, x0, y0, Math.max(m[0]! + m[2]!, c[0]! + c[2]!) - x0, Math.max(m[1]! + m[3]!, c[1]! + c[3]!) - y0);
  }
  const top = merged.filter((c) => !filled.some((f) => f[2]! > c[2]! + NEST && f[3]! > c[3]! + NEST && centerIn(c, f)));
  const cols: Box[][] = [];
  for (const c of top.sort((a, b) => a[0]! - b[0]!)) {
    const last = cols.at(-1);
    if (last && Math.abs(last[0]![0]! - c[0]!) <= COL_TOL) last.push(c);
    else cols.push([c]);
  }
  const span = cols.map((k) => [Math.min(...k.map((c) => c[0]!)), Math.max(...k.map((c) => c[0]! + c[2]!)), Math.min(...k.map((c) => c[1]!)), Math.max(...k.map((c) => c[1]! + c[3]!))] as const);
  const out: string[] = [];
  for (let j = 1; j < span.length; j++) {
    const [l1, r1, t1, b1] = span[j - 1]!, [l2, , t2, b2] = span[j]!;
    if (r1 > l2 || Math.min(b1, b2) <= Math.max(t1, t2)) continue;
    for (const [what, d] of [["top edges", t2 - t1], ["bottom edges", b2 - b1]] as const)
      if (COL_TOL < Math.abs(d) && Math.abs(d) < COL_MAX) out.push(`${what} differ by ${f2(Math.abs(d) / EMU)} in (columns at x=${f2(l1 / EMU)} and ${f2(l2 / EMU)} in)`);
  }
  return out;
}

export type BodySummary = {
  takeawayPages: number[];
  kickers: [number, string][];
  panelPages: number[];
  deckSizes: Map<string, Map<number, Set<number>>>;
};

export function lintBody(deck: DeckContext, page: PageContext, elements: ElementFindings,
  heading: { headText: string; leadShapes: Set<Dict> }, summary: BodySummary) {
  const { o, hit, reuse, font, mono, L, accentSoft } = deck;
  const { s, i, selected, BODY_TOP, BODY_BOTTOM, BODY_X, BODY_W, scheme, els, sourceElementIds,
    sources, code, ups, parts, rootBox, isFooterEl, isBadgeEl } = page;
  const { top, best } = elements;
  const { headText, leadShapes } = heading;
  const { takeawayPages, kickers, panelPages, deckSizes } = summary;
  // 塗りと位置だけでは本文のカードと区別できないため、元の JSON の場所が分かる帯だけを見る
  let takeawayBox: Box | null = null;
  let takeawayText = "", takeawayId: string | undefined;
  const bandElements = els.filter(([e]) => /\.takeaway$/.test(o.specLocs?.[sourceElementIds.get(e) ?? ""] ?? ""));
  for (const [, b] of bandElements) {
    if (!takeawayBox) takeawayBox = [...b];
    else {
      const x = Math.min(takeawayBox[0]!, b[0]!), y = Math.min(takeawayBox[1]!, b[1]!);
      takeawayBox = [x, y, Math.max(takeawayBox[0]! + takeawayBox[2]!, b[0]! + b[2]!) - x,
        Math.max(takeawayBox[1]! + takeawayBox[3]!, b[1]! + b[3]!) - y];
    }
  }
  if (takeawayBox) {
    for (const [e] of bandElements) {
      if (e.shape) {
        const first = readParagraphs(e.shape.text).map(paragraphText).map(strip).find(Boolean);
        if (first) { takeawayText = first; takeawayId = e.objectId; break; }
      }
    }
    if (takeawayText) {
      takeawayPages.push(i);
      const leadText = [...leadShapes].map(shapeText).join(" ");
      if (Math.max(headText ? textSimilarity(headText, takeawayText) : 0, leadText ? textSimilarity(leadText, takeawayText) : 0) >= 0.5)
        hit("structure/takeaway-repeat", i, `Takeaway repeats the title or lead: "${cut(takeawayText, 30)}". Add a distinct insight or remove takeaway`, takeawayId);
    }
  }
  // 本文の文字数・中ほどの空き・強調色の使いすぎ
  let bodyChars = 0;
  const bodyIntervals: [number, number][] = [];
  const accentGroups = new Set<string>();
  let accentMarks = 0;
  const accentTextCols = new Set([scheme.HYPERLINK, scheme.ACCENT3, scheme.DARK2].filter(Boolean));
  const accentFillCols = new Set([scheme.HYPERLINK, accentSoft].filter(Boolean));
  const hotBars = els.filter(([e]) => e.shape && e.description === BAR_MARK && accentFillCols.has(solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme) ?? "")).map(([, b]) => b);
  for (const [e, b] of els) {
    if (parts.has(e.objectId) || isFooterEl(e, b) || isBadgeEl(e)) continue;
    const txt = e.shape ? shapeText(e) : "";
    const isSource = sources.has(e) || (txt !== "" && SOURCE_HEAD.test(txt));
    const fill = e.shape ? solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme) : null;
    const outCol = e.shape ? colorHex(e.shape.shapeProperties?.outline?.outlineFill?.solidFill?.color, scheme) : null;
    const visible = !!(e.table || e.image || fill || outCol || txt);
    if (e.shape && e !== top[1] && !leadShapes.has(e) && !isSource && !code.has(e) && !isMono(e.shape, mono) && b[1]! >= BODY_TOP - 0.1 * EMU && b[1]! < BODY_BOTTOM)
      bodyChars += codePoints(txt.replace(/\s+/gu, "")).length;
    if (visible && !e.line && e !== top[1] && !leadShapes.has(e) && !isSource && b[0]! + b[2]! > BODY_X && b[0]! < BODY_X + BODY_W && b[1]! + b[3]! > BODY_TOP && b[1]! < BODY_BOTTOM + 0.1 * EMU)
      bodyIntervals.push([Math.max(b[1]!, BODY_TOP), Math.min(b[1]! + b[3]!, BODY_BOTTOM)]);
    if (!reuse && !e.line && b[1]! >= BODY_TOP - 0.15 * EMU && b[1]! < BODY_BOTTOM + 0.1 * EMU) {
      const up = ups.get(e.objectId), root = up?.[0] ?? e.objectId;
      const r = up?.length ? rootBox.get(root) : undefined;
      const rw = r ? r[2]! - r[0]! : b[2]!, rh = r ? r[3]! - r[1]! : b[3]!;
      const isSmallNum = rw <= 0.6 * EMU && rh <= 0.6 * EMU && /^[\p{Nd}A-Za-z]{0,2}$/u.test(txt);
      const isBarLabel = !fill && !outCol && txt !== "" && hotBars.some((hb) =>
        b[0]! < hb[0]! + hb[2]! + 0.4 * EMU && b[0]! + b[2]! > hb[0]! - 0.4 * EMU
        && b[1]! < hb[1]! + hb[3]! + 0.4 * EMU && b[1]! + b[3]! > hb[1]! - 0.4 * EMU);
      if (!isSmallNum && !isBarLabel) {
        if (fill && accentFillCols.has(fill)) accentGroups.add(root);
        if (outCol && outCol === scheme.HYPERLINK) accentGroups.add(root);
        if (e.shape || e.table) {
          for (const [text] of cells(e, scheme)) {
            const ps = readParagraphs(text).filter((px) => px[1].some(([c]) => strip(c)));
            if (!ps.length) continue;
            const allAccent = e.shape && ps.every((px) => px[1].filter(([c]) => strip(c)).every(([, st]) => {
              const col = colorHex(st.foregroundColor as Dict, scheme);
              return !!col && accentTextCols.has(col);
            }));
            if (allAccent) accentGroups.add(root);
            else for (const px of ps) {
              let inAcc = false;
              for (const [c, st] of px[1]) {
                if (!strip(c)) continue;
                const col = colorHex(st.foregroundColor as Dict, scheme);
                const isAcc = !!col && accentTextCols.has(col);
                if (isAcc && !inAcc) { accentMarks++; inAcc = true; }
                else if (!isAcc) inAcc = false;
              }
            }
          }
        }
      }
    }
  }
  if (!reuse && bodyChars > BODY_CHARS_MAX)
    hit("layout/body-chars", i, `Body text has ${bodyChars} characters (presentation limit: ${BODY_CHARS_MAX}). Shorten the text or split the page`);
  const words = (t: string) => t.toLowerCase().match(/[\p{Script=Latin}\p{N}]+|\p{L}/gu) ?? [];
  for (const [e] of els) // キッカー（元の JSON の場所が分かるものだけ。章の名前かはデッキ全体で見る）
    if (e.shape && /\.kicker(?:\.text)?$/.test(o.specLocs?.[sourceElementIds.get(e) ?? ""] ?? "") && shapeText(e)) {
      kickers.push([i, shapeText(e)]);
      const k = words(shapeText(e).replace(/^[^\p{L}]+/u, "")), head = words(headText);
      if (codePoints(k.join("")).length >= 2 && head.some((_, j) => k.every((w, offset) => head[j + offset] === w)))
        hit("structure/kicker-repeat", i, `Kicker "${cut(shapeText(e), 20)}" repeats the title. Remove kicker or use the chapter name`, e.objectId);
    }
  if (!reuse && selected.extends === "page") {
    const gap = maxMidGap(bodyIntervals), midHit = !!gap && gap[0] > MID_GAP_MAX;
    if (midHit)
      hit("layout/mid-gap", i, `Gap of ${f2(gap[0] / EMU)} in within the body (y=${f2(gap[1] / EMU)}–${f2(gap[2] / EMU)} in). Add content, set valign: "middle" on the last row or remove takeaway`);
    const inBand = (b: Box) => !!takeawayBox && centerIn(b, takeawayBox);
    const floor = takeawayBox ? takeawayBox[1]! : BODY_BOTTOM;
    const fillOf = (e: Dict): string | null => e.shape ? solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme) ?? null : null;
    /** 見える中身の下端。塗りも枠線もない文字は行の下端（見込み）で、ほかは枠の下端 */
    const inkBottom = (e: Dict, b: Box): number | null => {
      if (!e.shape || fillOf(e) || e.shape.shapeProperties?.outline?.outlineFill?.solidFill) return b[1]! + b[3]!;
      return hasText(e) ? L.bottom(e.shape, b) ?? b[1]! + b[3]! : null;
    };
    const body = els.flatMap(([e, b]): [Dict, Box, number][] => {
      if (parts.has(e.objectId) || isFooterEl(e, b) || isBadgeEl(e) || e === best[1] || leadShapes.has(e) || inBand(b)) return [];
      if (sources.has(e) || (hasText(e) && SOURCE_HEAD.test(shapeText(e)))) return [];
      if (b[1]! >= floor - 0.01 * EMU || b[1]! + b[3]! <= BODY_TOP) return [];
      const k = inkBottom(e, b);
      return k === null ? [] : [[e, b, k]];
    });
    // 本文の下の空き。上下の中央に置いた中身（上も同じだけ空く）は出さない。結論バンドの上の空きを mid-gap が出したら重ねない
    if (body.length) {
      const first = Math.min(...body.map(([, b]) => b[1]!).filter((y) => y >= BODY_TOP - 0.1 * EMU), Infinity);
      const below = floor - Math.max(...body.map(([, , k]) => k)) - Math.max(0, (Number.isFinite(first) ? first : BODY_TOP) - BODY_TOP);
      if (below >= GAP_BELOW && !(midHit && takeawayBox && gap[2] >= takeawayBox[1]! - 0.05 * EMU))
        hit("layout/bottom-gap", i, `Gap of ${f2(below / EMU)} in below the body before ${takeawayBox ? "the takeaway band" : "the bottom of the body area"}. Add content, merge adjacent pages or enlarge the text on sparse pages. Avoid stretching boxes to fill space`);
    }
    // 塗りの箱の中の下の空き。文字のない図形（角丸の部品・枠線）は中身に数えない。棒グラフの棒は数字の下が空く決まった形
    const isBar = (e: Dict) => e.title === BAR_MARK;
    const content = body.filter(([e]) => hasText(e) || e.table || e.image);
    const slack: [Box, number][] = [];
    for (const [members, b] of mergeShapes(body.filter(([e, b]) => fillOf(e) && Math.min(b[2]!, b[3]!) >= THIN && !isBar(e)).map(([e, b]) => [e, b]))) {
      const inner = content.filter(([e2, b2]) => !members.includes(e2) && centerIn(b2, b)).map(([, , k]) => k);
      const own = members.filter(hasText).map((e) => L.bottom(e.shape, b)).filter((k): k is number => k !== null);
      if (inner.length || own.length) slack.push([b, b[1]! + b[3]! - Math.max(...inner, ...own)]);
    }
    // row・grid が高さをそろえた箱は、横の箱（列）の中身が高さを決める。横に上端のそろう埋まった箱と、下端のそろう箱があれば出さない
    // 下端は列の箱の間の空きの分だけずれうるので、ゆるく見る（ずれそのものは column-misalign が出す）
    const SPAN_TOL = 0.1 * EMU;
    const beside = (a: Box, c: Box) => (a[0]! + a[2]! <= c[0]! + COL_TOL || c[0]! + c[2]! <= a[0]! + COL_TOL) && c[1]! >= a[1]! - COL_TOL && c[1]! + c[3]! <= a[1]! + a[3]! + SPAN_TOL;
    const loose = slack.filter(([b, g]) => g >= GAP_BOX
      && !(slack.some(([c, g2]) => g2 < GAP_BOX && beside(b, c) && Math.abs(c[1]! - b[1]!) < COL_TOL)
        && slack.some(([c]) => beside(b, c) && Math.abs(c[1]! + c[3]! - b[1]! - b[3]!) < SPAN_TOL))).map(([, g]) => g);
    if (loose.length)
      hit("layout/box-bottom-gap", i, `Excess bottom space in ${loose.length} filled boxes (up to ${f2(Math.max(...loose) / EMU)} in). Fit boxes to content by reducing or removing h or rowHeight, even if this leaves space below the body`);
    // flow のノードは ELK が置くので、列の端のそろいは見ない（角丸の部品は場所をグループに持つ）
    const inFlow = (e: Dict) => [sourceElementIds.get(e) ?? e.objectId, ...(ups.get(e.objectId) ?? [])].some((id) => /\.nodes\[\d+\]$/.test(o.specLocs?.[id] ?? ""));
    const cards = body.filter(([e, b]) => fillOf(e) && b[1]! >= BODY_TOP && b[2]! >= 1.5 * EMU && b[3]! >= 0.5 * EMU && !isBar(e) && !inFlow(e)).map(([, b]) => b);
    const filled = els.filter(([e]) => fillOf(e)).map(([, b]) => b);
    for (const m of columnMisalign(cards, filled))
      hit("layout/column-misalign", i, `Boxes in adjacent columns: ${m}. Use subheadings in both columns or neither. To align row heights, place items in a grid in row order instead of nesting stacks in a row`);
    const panel = els.some(([e, b]) => {
      const f = fillOf(e);
      return f && f !== scheme.DARK1 && lum(f) > 0.6 && !inBand(b) && b[2]! >= 0.8 * BODY_W && b[3]! <= 1.0 * EMU
        && b[1]! + b[3]! >= BODY_BOTTOM - 1.0 * EMU && b[1]! + b[3]! <= BODY_BOTTOM + 0.1 * EMU
        && (hasText(e) || els.some(([x, xb]) => x !== e && hasText(x) && centerIn(xb, b)));
    });
    if (panel) panelPages.push(i);
    // 文字の大きさ・1 行の長さ・大きな文字の折り返し・同じ文のくり返し（コード・等幅は見ない）
    // 近い大きさは、太さと色も同じ文字どうしだけ比べる（太さか色が違えば、段の違いはそれで見える）
    const pageSizes = new Map<string, Map<number, string>>(), repeats = new Map<string, number>();
    for (const [e, b] of body) {
      if (code.has(e) || (e.shape && isMono(e.shape, mono))) continue;
      for (const [text] of cells(e, scheme)) {
        for (const te of text?.textElements ?? []) {
          const tr = te.textRun ?? te.autoText, sz = pt(tr?.style?.fontSize);
          if (!tr || !Number.isFinite(sz) || sz < MIN_PT || !strip(String(tr.content ?? ""))) continue;
          // 描画用デコーダーの補完サイズは測定値にしない。太さ・色・書体だけを再利用する
          const r = toTextParagraphs({ textElements: [{ textRun: tr }] }, { defaultFont: font, scheme })[0]!.runs[0]!;
          if (r.fontFamily === mono) continue;
          const style = `${runWeight(r)}/${r.color.hex}`;
          const g = pageSizes.get(style) ?? pageSizes.set(style, new Map()).get(style)!;
          if (!g.has(sz)) g.set(sz, strip(r.text));
        }
        for (const para of readParagraphs(text)) {
          const t = strip(paragraphText(para));
          if (codePoints(t).length >= 4 && /\p{L}/u.test(t)) repeats.set(t, (repeats.get(t) ?? 0) + 1);
        }
      }
      const layouts = e.table ? tableCells(e).cells.map((x) => ({ laid: L.laidText(x.cell.text, x.w, true), prefix: `Table row ${x.r + 1}, column ${x.c + 1}: ` }))
        : e.shape && hasText(e) ? [{ laid: L.laid(e.shape, b[2]!), prefix: "" }] : [];
      for (const { laid, prefix } of layouts) {
        if (!laid) continue;
        const byPara = new Map<number, typeof laid.lines>();
        for (const ln of laid.lines) byPara.set(ln.paraIndex, [...(byPara.get(ln.paraIndex) ?? []), ln]);
        for (const ls of byPara.values()) {
          const t = strip(ls.flatMap((l) => l.pieces.map((q) => q.text)).join(""));
          const large = ls.map((l) => Math.max(0, ...l.pieces.filter((q) => strip(q.text)).map((q) => q.fontSize))).filter((sz) => sz >= LARGE_PT);
          if (large.length >= 2) {
            const big = Math.max(...large);
            hit("layout/large-text-wrap", i, `${prefix}Text at ${big} pt may wrap to ${large.length} lines: "${cut(t, 24)}". Limit large text to a few words or one short line. Put details below in body text`, e.objectId);
            break;
          }
          const wide = ls.length >= 2 ? Math.max(...ls.map((l) => l.w / l.big)) : 0;
          if (wide > LINE_EM_MAX) {
            hit("layout/line-length", i, `${prefix}Estimated line length is ${Math.round(wide)} full-width characters (limit: ${LINE_EM_MAX}): "${cut(t, 24)}". Use row to split the content into columns, reduce w or shorten the text`, e.objectId);
            break;
          }
        }
      }
    }
    for (const [style, g] of pageSizes) {
      const steps = [...g.keys()].sort((a, c) => a - c);
      for (let j = 1; j < steps.length; j++)
        if (steps[j - 1]! > STEP_FROM && steps[j]! / steps[j - 1]! < STEP_MIN)
          hit("layout/size-step", i, `Similar sizes with the same weight and color: ${steps[j - 1]} pt "${cut(g.get(steps[j - 1]!)!, 12)}" and ${steps[j]} pt "${cut(g.get(steps[j]!)!, 12)}". Use one size, a size ratio of at least 1.25, or different weights or colors`);
      const d = deckSizes.get(style) ?? deckSizes.set(style, new Map()).get(style)!;
      for (const sz of steps) d.set(sz, (d.get(sz) ?? new Set()).add(i));
    }
    for (const [t, n] of repeats) if (n >= REPEAT_MIN)
      hit("text/repeated-label", i, `"${cut(t, 20)}" appears ${n} times on this page. Say it once or move it to a row or column header in a table`);
  }
  const accentCount = accentGroups.size + accentMarks;
  if (!reuse && accentCount > ACCENT_MAX)
    hit("layout/accent-overuse", i, `Accent color (ACCENT or <mark>) appears in ${accentCount} places. Keep one or two highlights and restore the default color elsewhere`);
  return pageSignature(els, parts, scheme, [BODY_X, BODY_TOP, BODY_X + BODY_W, BODY_BOTTOM], takeawayBox, s.pageElements ?? []);
}
