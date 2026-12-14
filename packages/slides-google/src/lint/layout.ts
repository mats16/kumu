import { strip } from "@kumu/core/py";
import { POLITE_END } from "@kumu/core/textlint";
import { EMU, INSET } from "@kumu/slides-core/layout/constants";
import { cells, solid, readParagraphs, paragraphText } from "../presentation/elements.ts";
import { shapeTextFrame } from "@kumu/core/scene";
import type { Dict } from "@kumu/elements/theme";
import { cut, f2, shapeText, hasText, isMono, centerIn, SOURCE_HEAD, type Box } from "./shapes.ts";
import { tableCells } from "./text-layout.ts";
import type { DeckContext, PageContext } from "./page.ts";
import type { ElementFindings } from "./elements.ts";

const CLAIM_END = /[るうくすつむぶぐただい]$/u;
const ORPHAN_BUILD_WARN = /^Last wrapped line may contain only one or two characters: "(.*)" \(/u;
const AXIS_GAP = 0.2 * EMU, GRID_MIN = 3;

/** 2 つの箱をつなぐ横の線の高さが、どちらかの箱の上下の中央からずれている */
function offCenterArrows(lines: Box[], boxes: Box[]): string[] {
  const pairs = new Map<string, [number, number][]>(), gap = 0.3 * EMU, tol = 0.02 * EMU;
  for (const [x, y, w, h] of lines as [number, number, number, number][]) {
    if (h > 0) continue;
    const inside = boxes.filter((b) => b[1]! < y && y < b[1]! + b[3]!);
    const left = inside.filter((b) => 0 <= x - (b[0]! + b[2]!) && x - (b[0]! + b[2]!) <= gap);
    const right = inside.filter((b) => 0 <= b[0]! - (x + w) && b[0]! - (x + w) <= gap);
    if (left.length && right.length) {
      const k = JSON.stringify([left[0], right[0]]);
      pairs.set(k, [...(pairs.get(k) ?? []), [Math.max(...[left[0]!, right[0]!].map((b) => Math.abs(y - (b[1]! + b[3]! / 2)))), y]]);
    }
  }
  return [...pairs.values()].filter((ys) => ys.length === 1).flat().filter(([d]) => d > tol).map(([d, y]) => `offset by ${f2(d / EMU)} in at y=${f2(y / EMU)} in`);
}

/** 箱の列の間を通る長い横の矢印が、上か下の箱に近い */
function axisNear(arrows: Box[], boxes: Box[]): string[] {
  const out: string[] = [];
  for (const [x, y, w, h] of arrows as [number, number, number, number][]) {
    if (h || w < 2 * EMU) continue;
    const near = (b: Box) => Math.min(x + w, b[0]! + b[2]!) - Math.max(x, b[0]!) >= b[2]! / 2;
    const above = boxes.filter((b) => near(b) && b[1]! + b[3]! <= y).map((b) => y - (b[1]! + b[3]!));
    const below = boxes.filter((b) => near(b) && b[1]! >= y).map((b) => b[1]! - y);
    if (!above.length || !below.length) continue;
    const g = Math.min(Math.min(...above), Math.min(...below));
    if (0.01 * EMU < g && g < AXIS_GAP)
      out.push(`At y=${f2(y / EMU)} in the gaps are ${f2(Math.min(...above) / EMU)} in above and ${f2(Math.min(...below) / EMU)} in below. Center the arrow between the boxes`);
  }
  return out;
}

export function lintLayout(deck: DeckContext, page: PageContext, elements: ElementFindings, claims: number[]) {
  const { o, out, hit, reuse, mono, L, pageW, pageH } = deck;
  const { dark, i, selected, LEAD_Y, BODY_TOP, BODY_BOTTOM, scheme, els, isSpot, sourcePage,
    sourceBoxes, sourceElementIds, code, parts, isFooterEl, isBadgeEl } = page;
  const { arrows, rules, lines, boxes, shapes, best, top } = elements;
  let headText = "";
  if (best[1]) {
    const [, e, b] = best as [number, Dict, Box];
    const ps = cells(e).flatMap(([text]) => readParagraphs(text)).filter((x) => strip(paragraphText(x)));
    const ts = ps.map(paragraphText), head = ts.join("").replace(/\s+$/u, ""), shown = cut(ts.join(" / "), 30);
    headText = head;
    if (head.includes("。")) hit("structure/head-period", i, `Title contains a period: "${shown}". Remove the period`, e.objectId);
    if (POLITE_END.test(head)) hit("structure/head-polite", i, `Title ends with a polite request or verb: "${shown}". Move requests to the lead or body`, e.objectId);
    if (!dark && head.includes("、") && CLAIM_END.test(head) && !/\p{Nd}+ つ$/u.test(head)) claims.push(i);
    // 見出しの行は scene で数える
    const n = e.shape ? L.of(e.shape, b[2]!)?.n ?? 1 : 1;
    if (top[1] && selected.extends === "page" && n > 1) hit("layout/two-lines", i, `Title may wrap to two lines: "${shown}". Shorten it and move details to the lead or body`, e.objectId);
  }
  const leadShapes = new Set<Dict>();
  for (const [e, b] of els) // リード（組み込みの版面は上端 1.20 in）
    if (e.shape && e !== best[1] && Math.abs(b[1]! / EMU - LEAD_Y) < 0.12) {
      leadShapes.add(e);
      const lead = shapeText(e);
      if ((L.of(e.shape, b[2]!)?.n ?? 0) > 1) hit("layout/two-lines", i, `Lead may wrap to two lines: "${cut(lead, 30)}". Shorten the text`, e.objectId);
    }
  if (!dark && !reuse) {
    const cardsOn = els.filter(([e, b]) => e.shape && b[2]! >= 1.0 * EMU && b[3]! >= 0.4 * EMU && solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme)).map(([, b]) => b);
    for (const m of axisNear(arrows, cardsOn)) hit("layout/axis-near", i, `Arrow between rows is too close to the box above or below. ${m}`);
  }
  if (!reuse) {
    const seen = new Map<string, number>();
    for (const b of rules) if (b[2] === 0 && b[3]! > 0) { const k = `${Math.round(b[1]!)},${Math.round(b[3]!)}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
    for (const n of seen.values()) if (n >= GRID_MIN)
      hit("layout/line-grid", i, `${n} vertical lines of equal length form a grid. Use table for a grid or gantt for bars spanning time periods`);
  }
  for (const m of offCenterArrows(lines, boxes)) hit("layout/arrow-mid", i, `Horizontal arrow is ${m} from the vertical center of the adjacent boxes. Connect box ids with arrow.from and arrow.to or set arrows: true on the row`);
  // 文字が枠の下からはみ出して下の文字に届く。下にそろえた文字は上に伸びるので見ない
  const ts = els.filter(([e]) => hasText(e));
  for (const [e, b] of ts) {
    const bot = L.bottom(e.shape, b);
    if (e.shape.shapeProperties?.contentAlignment === "BOTTOM" || bot === null || bot <= b[1]! + b[3]! - (INSET - 0.02) * EMU) continue;
    const below = ts.find(([e2, b2]) => e2 !== e && b2[1]! > b[1]! + b[3]! / 2 && b2[0]! < b[0]! + b[2]! && b[0]! < b2[0]! + b2[2]! && b2[1]! + (INSET + 0.02) * EMU < bot);
    if (below)
      hit("layout/text-overlap", i, `Text may overflow its frame: "${cut(paragraphText(readParagraphs(e.shape.text)[0]!), 20)}" overlaps "${cut(paragraphText(readParagraphs(below[0].shape.text)[0]!), 20)}" by an estimated ${f2((bot - below[1][1]!) / EMU - INSET)} in. `
        + "Shorten the text or adjust itemRatios on the row to widen the text-heavy element. Check the rendered image", e.objectId);
  }
  for (const [e, b] of els) { // 本文の領域の文字の枠の行数（見出し・出典・フッター・表・コードは数えない）
    const sh = e.shape;
    if (!sh || e === best[1] || b[1]! < BODY_TOP || b[1]! >= BODY_BOTTOM || code.has(e) || isMono(sh, mono)) continue;
    const text = strip(readParagraphs(sh.text).map(paragraphText).join("\n"));
    if (!text || SOURCE_HEAD.test(text)) continue;
    const n = L.of(sh, b[2]!)?.n;
    if (n !== undefined && n > 8) hit("layout/body-lines", i, `Body text may wrap to ${n} lines (limit: 8): "${cut(readParagraphs(sh.text).map(paragraphText).join(" / "), 30)}". Shorten the text or split the page`, e.objectId);
  }
  // 塗りの箱（自分か、下の塗り）から文字がはみ出す。両方の描画が同じに崩れても、ここで見つける。
  // 行の箱は字の見た目より上下に広い（札や番号の丸は行の箱が 0.04 in ほど出る）ので、枠の内側の余白（0.1 in）を超えたものだけ
  for (const [e, b] of ts) {
    const own = solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme);
    const box = own ? b : shapes.filter(([ob, of]) => of && of !== "IMAGE" && ob !== b && centerIn(b, ob)).map(([ob]) => ob).at(-1);
    const bot = L.bottom(e.shape, b);
    if (!box || bot === null || e.shape.shapeProperties?.contentAlignment === "BOTTOM") continue;
    const over = bot - (box[1]! + box[3]!);
    if (over > INSET * EMU) hit("layout/text-overflow", i, `Text may extend ${f2(over / EMU)} in below the filled box: "${cut(shapeText(e), 20)}". Shorten it or adjust itemRatios on the row to widen the box`, e.objectId);
  }
  for (const [e, b] of els) {
    const unverified = (why: string | null, where: string, text: string) => {
      if (why) hit("layout/wrap-unverified", i, `Unverified line breaks in Google Slides: ${where}${why}. Check "${cut(text, 20)}" in the Google image`, e.objectId);
    };
    if (e.shape) unverified(L.unverified(e.shape.text, shapeTextFrame(e.shape.shapeType, { x: 0, y: 0, w: b[2]! / 12700, h: 0 }).w), "", shapeText(e));
    if (e.table) for (const x of tableCells(e).cells)
      unverified(L.unverified(x.cell.text, x.w, true), `Table row ${x.r + 1}, column ${x.c + 1}: `, strip(readParagraphs(x.cell.text).map(paragraphText).join("")));
  }
  for (const [e, b] of els) {
    const tol = 0.01 * EMU;
    if (b[0]! < -tol || b[1]! < -tol || b[0]! + b[2]! > pageW + tol || b[1]! + b[3]! > pageH + tol)
      hit("layout/off-page", i, `${e.table ? "Table" : e.line ? "Line" : e.image ? "Image" : "Shape"} extends off the page (x=${f2(b[0]! / EMU)} in, y=${f2(b[1]! / EMU)} in, size ${f2(b[2]! / EMU)} × ${f2(b[3]! / EMU)} in). Check x, y, w and h in frame`, e.objectId);
  }
  // 最終行が 1〜2 字の孤立行（見出し・リード・フッター・札・コード・spotlight を除く）
  if (!isSpot) {
    const orphanOwners = new Map<string, Set<string>>();
    const recordOrphan = (e: Dict, para: string) => {
      const id = sourceElementIds.get(e);
      if (!id) return;
      const texts = orphanOwners.get(id) ?? new Set<string>();
      texts.add(para);
      orphanOwners.set(id, texts);
    };
    for (const [e, b] of els) {
      if (parts.has(e.objectId) || isFooterEl(e, b) || isBadgeEl(e)) continue;
      if (e.shape && e !== top[1] && !leadShapes.has(e) && !code.has(e) && !isMono(e.shape, mono)) {
        const avail = shapeTextFrame(e.shape.shapeType, { x: 0, y: 0, w: b[2]! / 12700, h: 0 }).w;
        const sourceId = sourceElementIds.get(e), baseline = sourceBoxes.get(sourceId);
        const before = baseline?.e.shape;
        const beforeWidth = baseline ? shapeTextFrame(before?.shapeType, { x: 0, y: 0, w: baseline.w, h: 0 }).w : 0;
        const source = sourcePage && before && Math.abs(beforeWidth - avail) < 0.01 && L.sameText(e.shape.text, before.text)
          ? o.textSource?.paragraphs.get(sourceId ?? "")?.text : undefined;
        for (const f of L.orphans(e.shape.text, avail, false, source)) {
          recordOrphan(e, f.para);
          hit("layout/orphan-line", i, `Only ${f.len} character(s) on the last line of "${cut(f.para, 24)}" (last line: "${f.last}"). Rephrase or use <br> to adjust line breaks`, e.objectId);
        }
      }
      if (e.table) {
        const sourceId = sourceElementIds.get(e), baseline = sourceBoxes.get(sourceId);
        const beforeCells = new Map((baseline?.e.table ? tableCells(baseline.e).cells : []).map((c) => [`${c.r},${c.c}`, c]));
        const authoredCells = new Map((o.textSource?.paragraphs.get(sourceId ?? "")?.cells ?? []).map((c) => [`${c.row},${c.col}`, c.paragraphs]));
        for (const x of tableCells(e).cells) {
          const before = beforeCells.get(`${x.r},${x.c}`);
          const source = sourcePage && before && before.rs === x.rs && before.cs === x.cs && Math.abs(before.w - x.w) < 0.01 && L.sameText(x.cell.text, before.cell.text)
            ? authoredCells.get(`${x.r},${x.c}`) : undefined;
          for (const f of L.orphans(x.cell.text, x.w, true, source)) {
            recordOrphan(e, f.para);
            hit("layout/orphan-line", i, `Table row ${x.r + 1}, column ${x.c + 1}: only ${f.len} character(s) on the last line of "${cut(f.para, 20)}" (last line: "${f.last}"). Shorten the text or widen the column with columnRatios`, e.objectId);
          }
        }
      }
    }
    // 同文の別要素の警告を消さないため、元の場所と文から所有者が一意に決まる場合だけまとめる
    if (orphanOwners.size) {
      for (let idx = out.length - 1; idx >= 0; idx--) {
        const d = out[idx]!;
        if (d.rule === "build/warning" && d.page === i) {
          const m = ORPHAN_BUILD_WARN.exec(d.message);
          if (!m || !d.where) continue;
          const para = strip(m[1]!);
          const owners = [...sourceBoxes.values()].filter(({ e }) => o.specLocs?.[e.objectId] === d.where
            && e.shape && readParagraphs(e.shape.text).some((p) => strip(p[1].map(([c]) => c).join("").replaceAll("\v", "")) === para));
          if (owners.length === 1 && orphanOwners.get(owners[0]!.e.objectId)?.has(para)) out.splice(idx, 1);
        }
      }
    }
  }
  return { headText, leadShapes };
}
