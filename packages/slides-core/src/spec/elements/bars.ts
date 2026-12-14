// bars（棒グラフ）。目盛りと数の書き方は chart-scale.ts。
import { KumuError } from "@kumu/core/errors";
import { fsum, roundHalfEven, strip } from "@kumu/core/py";
import { emWidth, estLines, type Part } from "@kumu/core/text";
import { ACCENT, B_SERIES, MUTED, RULE } from "@kumu/elements/palette";
import { B_BAR, B_DOT, B_DRAW, B_FILL, B_GAP, B_GROUP, B_H, B_KEY, B_KEY_GAP, B_LABEL, B_LINE, B_LINE_GAP, B_MAX, B_ROW, B_SEG, BAR_MARK, INSET } from "../../layout/constants.ts";
import { barTicks, commaNum, decFixed, places } from "../chart-scale.ts";
import type { Pt } from "../geometry.ts";
import { specColor } from "@kumu/elements/spec/md";
import { has } from "@kumu/elements/spec/schema";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";
import { fixed, pairs, truth } from "@kumu/elements/spec/util";
import type { ArrowOptions, BoxOptions, TextOptions } from "../draw.ts";

/** 札の文字の位置と寄せ方 */
type Placement = Pick<TextOptions, "x" | "y" | "w" | "h" | "align" | "valign">;

/** [slides-component-026] 棒グラフ（slides-visual-055、deck-design）。 */
export function placeBars(sp: ElementLayout, e: ElementOf<"bars">, x: number, y: number, w: number, h: number, loc: string): void {
  const items = e.items as [string, any][], hot = new Set<number>(e.highlight ?? []), line = e.lineChart ?? null, th = e.threshold ?? null, names: string[] | null = e.series ?? null, stack = e.stacked ?? null;
  const tent = new Set<string>(((e.tentative ?? []) as (number | number[])[]).map((t) => (Array.isArray(t) ? t.join(",") : String(t)))); // 棒の番号か "棒,系列"
  const nums: number[] = [...items.flatMap(([, vs]) => (names ? vs : [vs])), ...(th ? [th.value] : [])];
  let dp: number | null = Math.max(...nums.map(places)); // 棒と直線の数字の小数の桁は、いちばん桁の多い値にそろえる
  dp = 0 < dp && dp <= 6 ? dp : null;
  const sums: number[] = truth(stack) ? items.map(([, vs]) => (dp ? roundHalfEven(fsum(vs), dp) : fsum(vs))) : [];
  let top: number = e.max || Math.max(...nums, ...sums) || 1;
  if (truth(e.ticks) && !has(e, "max")) top = barTicks(top, true).at(-1)![0];
  const unitDefault = names ? "" : (e.unit ?? "");
  const fmt = (v: number, unit: string = unitDefault, d: number | null = dp): string =>
    (d !== null ? decFixed(v + 0, d) : commaNum(v)) + (strip(unit) ? " " + strip(unit) : "");
  const tl = th ? [strip(th.label ?? ""), fmt(th.value)].filter(Boolean).join(" ") : null;
  const tw = th ? (emWidth(tl!, false, false, undefined, sp.metrics) * 11) / 72 + 0.1 : 0;
  const cells = (vs: any): string => (names ? names.map((s, j) => `${s} ${fmt(vs[j])}`).join(" ") : fmt(vs));
  const unit = strip(e.unit ?? "");
  const bar = (i: number): string => specColor(hot.has(i) ? "ACCENT" : hot.size && !line ? "MUTED" : "INVERSE");
  const isT = (i: number, j: number | null = null): boolean => tent.has(String(i)) || (j !== null && tent.has(`${i},${j + 1}`));
  const look = (i: number, fill: string, j: number | null = null): Pick<BoxOptions, "fill" | "line" | "dash"> => (isT(i, j) ? { fill: specColor("CARD"), line: fill, dash: true } : { fill });
  const tag = (i: number, j: number | null = null): string => (isT(i, j) ? "（仮）" : "");
  const num = (i: number, v: number, inside = false): Part[] => {
    const [plain, emph] = inside && !isT(i) ? ["ON_INVERSE", "ON_ACCENT"] : ["TEXT", "ACCENT_TEXT"];
    return [[fmt(v), { bold: true, color: specColor(hot.has(i) ? emph : plain) }]];
  };
  const common = { size: 11, color: specColor("TEXT"), spacing: 100, edge: true }, pad = 11 / 72 + 0.02;
  const fits = (t: string, hh: number, bw: number): boolean => hh >= B_LABEL && (emWidth(t, false, true, undefined, sp.metrics) * 11) / 72 + 2 * INSET <= bw;
  const thr = (k: Pick<ArrowOptions, "x1" | "y1" | "x2" | "y2">): void => sp.emit("arrow", `${loc}.threshold`, null, { ...k, color: ACCENT, head: false, dash: true, weight: 1.25 });
  if (e.caption) {
    sp.emit("text", `${loc}.caption`, null, { x, y, w, h: B_LABEL - 0.04, parts: [[e.caption, { bold: true }]], align: "CENTER", valign: "BOTTOM", ...common });
    if (estLines(e.caption, w, 11, false, true, sp.metrics) > 1) sp.warn(`${loc}: caption "${e.caption}" may wrap at ${fixed(w)} in. Shorten the caption.`);
    [y, h] = [y + B_LABEL, h - B_LABEL];
  }
  const thl = (k: Placement): void => sp.emit("text", `${loc}.threshold.label`, null, { ...k, parts: [[tl!, { color: specColor("ACCENT_TEXT") }]], ...common });
  const ticks: [number, string, number][] = truth(e.ticks) ? barTicks(top).map(([v, s]) => [v, s, (emWidth(s, false, false, undefined, sp.metrics) * 11) / 72 + 0.1]) : [];
  const tick = (i: number, s: string, k: Placement): void => sp.emit("text", `${loc}.ticks[${i}]`, null, { ...k, parts: [[s, { color: MUTED }]], ...common });
  const crowd = (gap: number, need: number): void => {
    if (gap < need) sp.warn(`${loc}: tick labels may overlap (${fixed(gap)} in apart). Widen the chart or omit ticks.`);
  };
  if (truth(e.horizontal)) {
    h -= ticks.length ? B_LABEL : 0; // 目盛りの数の行
    const lw = Math.min((Math.max(...items.map(([n]) => emWidth(n, false, false, undefined, sp.metrics))) * 11) / 72 + 0.1, w * 0.35);
    const vw = (Math.max(...items.map(([, v]) => emWidth(fmt(v), false, true, undefined, sp.metrics))) * 11) / 72 + 0.05;
    const y0 = y + (th ? B_LABEL : 0); // 直線の札の行
    const x0 = x + lw + 0.1, pw = w - lw - vw - 0.2, rh = (y + h - y0) / items.length;
    if (rh < B_ROW - 1e-6) throw new KumuError(`${loc} (bars): h allows ${fixed(rh)} in per bar row. Use at least ${B_ROW} in per row or omit h for ${B_ROW} in per row.`);
    const bh = Math.min((rh * B_BAR) / B_ROW, B_MAX);
    if (pw < 1) throw new KumuError(`${loc} (bars): only ${fixed(pw)} in remains for bars. Shorten the labels or numbers, or widen the chart.`);
    if (th && tw > w) throw new KumuError(`${loc} (bars): threshold label "${tl}" does not fit in ${fixed(w)} in. Shorten label or widen the chart.`);
    const tx = th ? x0 + (th.value / top) * pw : 0;
    items.forEach(([n, v], i0) => sp.within(sp.originAt("items", i0), () => {
      const i = i0 + 1;
      const cy = y0 + (i - 1) * rh, bl = (v / top) * pw, l = `${loc}.items[${i - 1}]`;
      if (estLines(n, lw, 11, false, false, sp.metrics) > 1) sp.warn(`${l}: bar label "${n}" may wrap in the ${fixed(lw)} in label column. Shorten the label.`);
      sp.emit("text", `${l}.name`, null, { x, y: cy, w: lw, h: rh, parts: n, align: "END", valign: "MIDDLE", ...common });
      if (bl >= B_DRAW) sp.emit("box", l, null, { x: x0, y: cy + (rh - bh) / 2, w: bl, h: bh, ...look(i, bar(i)), kind: "RECTANGLE", title: BAR_MARK, alt: `${n}${tag(i)} ${fmt(v)}` });
      const nw = (emWidth(fmt(v), false, true, undefined, sp.metrics) * 11) / 72;
      if (th && x0 + bl <= tx && tx <= x0 + bl + 0.08 + nw) { // 直線が数字を通る
        if (bl < nw + 2 * pad) sp.warn(`${l}: threshold line may overlap "${fmt(v)}" because the bar is too short to hold the number`);
        else {
          sp.emit("text", `${l}.value`, null, { x: x0 + bl - nw - pad - 0.1, y: cy, w: nw + 0.1, h: rh, parts: num(i, v, true), align: "END", valign: "MIDDLE", ...common });
          return;
        }
      }
      sp.emit("text", `${l}.value`, null, { x: x0 + bl + 0.08, y: cy, w: vw, h: rh, parts: num(i, v), valign: "MIDDLE", ...common });
    }));
    sp.emit("arrow", `${loc}.base`, null, { x1: x0, y1: y0, x2: x0, y2: y + h, color: RULE, head: false, weight: 0.75 });
    if (ticks.length) {
      sp.emit("arrow", `${loc}.axis`, null, { x1: x0, y1: y + h, x2: x0 + pw, y2: y + h, color: RULE, head: false, weight: 0.75 });
      ticks.forEach(([v, s, sw], i) => tick(i, s, { x: x0 + (v / top) * pw - sw / 2, y: y + h, w: sw, h: B_LABEL, align: "CENTER", valign: "MIDDLE" }));
      crowd((ticks[1]![0] / top) * pw, Math.max(...ticks.map((t) => t[2])) - 0.04);
    }
    if (th) {
      thr({ x1: tx, y1: y0, x2: tx, y2: y + h });
      thl({ x: Math.max(Math.min(tx - tw / 2, x + w - tw), x), y, w: tw, h: B_LABEL - 0.04, align: "CENTER", valign: "BOTTOM" });
    }
    return;
  }
  let keys: [string, string][] = [];
  if (names) { // 凡例の行: 色の四角と名前を左から、単位を右端に
    keys = B_SERIES.slice(0, names.length).map(([f, c]) => [specColor(f), specColor(c)]);
    let kx = x;
    names.forEach((s, j) => sp.within(sp.originAt("series", j), () => {
      const nw = (emWidth(s, false, false, undefined, sp.metrics) * 11) / 72 + 0.1;
      sp.emit("box", `${loc}.series[${j}]`, null, { x: kx, y: y + (B_LABEL - B_KEY) / 2, w: B_KEY, h: B_KEY, fill: keys[j]![0], kind: "RECTANGLE" });
      sp.emit("text", `${loc}.series[${j}].name`, null, { x: kx + B_KEY + 0.06, y, w: nw, h: B_LABEL, parts: s, valign: "MIDDLE", ...common });
      kx += B_KEY + 0.06 + nw + B_KEY_GAP;
    }));
    let end = kx - B_KEY_GAP; // 最後の名前の右端
    if (unit) {
      const uw = (emWidth(`単位: ${unit}`, false, false, undefined, sp.metrics) * 11) / 72 + 0.1;
      sp.emit("text", `${loc}.unit`, null, { x: x + w - uw, y, w: uw, h: B_LABEL, parts: [[`単位: ${unit}`, { color: MUTED }]], align: "END", valign: "MIDDLE", ...common });
      end = kx + uw;
    }
    if (end > x + w) sp.warn(`${loc}: legend may exceed the available width of ${fixed(w)} in. Shorten the series names or unit, or widen the chart.`);
    [y, h] = [y + B_LABEL, h - B_LABEL];
  }
  let tcw = 0;
  if (ticks.length) { // 目盛りの数の列を左に取る
    tcw = Math.max(...ticks.map((t) => t[2])) + 0.04;
    [x, w] = [x + tcw, w - tcw];
  }
  const lh = line ? B_LINE + (line.caption ? B_LABEL : 0) : 0; // 折れ線の段
  const pw = w - (th ? tw + 0.08 : 0); // 直線の札は棒の右に置く
  if (th && pw < 1) throw new KumuError(`${loc} (bars): placing threshold label "${tl}" on the right leaves only ${fixed(pw)} in for bars. Shorten label or widen the chart.`);
  const slot = pw / items.length, ph = h - 2 * B_LABEL - lh;
  let bw = Math.min(slot * B_FILL, B_MAX);
  const base = y + h - B_LABEL;
  if (ph < 0.5)
    throw new KumuError(`${loc} (bars): h leaves only ${fixed(ph)} in for bars` + (line ? ` (the line chart uses ${fixed(lh)} in, and omitting h gives the bars ${B_H - 2 * B_LABEL} in)` : "")
      + (names ? ` (the legend uses ${B_LABEL} in)` : ""));
  if (ticks.length) {
    sp.emit("arrow", `${loc}.axis`, null, { x1: x, y1: base - ph, x2: x, y2: base, color: RULE, head: false, weight: 0.75 });
    ticks.forEach(([v, s], i) => tick(i, s, { x: x - tcw, y: base - (v / top) * ph - B_LABEL / 2, w: tcw - 0.04, h: B_LABEL, align: "END", valign: "MIDDLE" }));
    crowd((ticks[1]![0] / top) * ph, (11 * 1.2) / 72);
  }
  const ty = th ? base - (th.value / top) * ph : 0;
  if (names) {
    const k = names.length;
    const gw = truth(stack) ? Math.min(slot * B_FILL, B_MAX) : Math.min(slot * B_GROUP, k * B_MAX + (k - 1) * B_GAP);
    bw = truth(stack) ? gw : (gw - (k - 1) * B_GAP) / k;
    if (bw < 0.1) throw new KumuError(`${loc} (bars): bars would be too thin (${fixed(bw)} in for ${items.length} categories and ${k} series). Widen the chart or reduce the number of categories or series.`);
    items.forEach(([n, vs], i0) => sp.within(sp.originAt("items", i0), () => {
      const i = i0 + 1;
      const sx = x + (i - 1) * slot, l = `${loc}.items[${i - 1}]`;
      const bx = sx + (slot - gw) / 2;
      let cur = base;
      let last = -1; // 積み上げで描くいちばん上の段
      if (truth(stack)) (vs as number[]).forEach((v, j) => { if ((v / top) * ph >= B_DRAW) last = j; });
      if (estLines(n, slot, 11, false, false, sp.metrics) > 1) sp.warn(`${l}: bar label "${n}" may wrap in a ${fixed(slot)} in group. Shorten the label.`);
      for (let j = 0; j < Math.min(names.length, vs.length); j++) {
        const s = names[j]!, v = vs[j] as number;
        const bh = (v / top) * ph, lj = `${l}[${j}]`, [fill, ink0] = keys[j]!, t = fmt(v);
        const ink = isT(i, j) ? specColor("TEXT") : ink0; // 点線の枠の中は地が淡い
        const alt = `${n} ${s}${tag(i, j)} ${t}` + (unit ? ` ${unit}` : "");
        if (truth(stack)) {
          if (v === 0) continue;
          const g = j < last ? Math.min(B_SEG, bh / 2) : 0; // 上に段があれば、間を地の色で空ける
          const sy = cur - bh + g, sh = bh - g;
          if (sh >= B_DRAW) sp.emit("box", lj, null, { x: bx, y: sy, w: bw, h: sh, ...look(i, fill, j), kind: "RECTANGLE", title: BAR_MARK, alt });
          if (!fits(t, sh, bw)) sp.warn(`${lj}: segment "${s}" is too short or narrow to fit "${t}". The number was omitted. Include it in the body if needed.`);
          else {
            if (th && Math.abs(ty - (sy + sh / 2)) < B_LABEL / 2) sp.warn(`${lj}: threshold line may overlap segment value "${t}"`);
            sp.emit("text", `${lj}.value`, null, { x: bx, y: sy, w: bw, h: sh, parts: [[t, { bold: true, color: ink }]], align: "CENTER", valign: "MIDDLE", ...common });
          }
          cur -= bh;
          continue;
        }
        const bj = bx + j * (bw + B_GAP);
        let vy = base - bh - B_LABEL, inside = false;
        if (bh >= B_DRAW) sp.emit("box", lj, null, { x: bj, y: base - bh, w: bw, h: bh, ...look(i, fill, j), kind: "RECTANGLE", title: BAR_MARK, alt });
        if (estLines(t, bw + B_GAP, 11, false, true, sp.metrics) > 1) sp.warn(`${lj}: value "${t}" may exceed the bar width (${fixed(bw + B_GAP)} in). Use a larger unit to reduce digits or widen the chart.`);
        if (th && vy <= ty && ty <= base - bh) { // 直線が数字を通る
          if (fits(t, bh - pad, bw)) [vy, inside] = [base - bh + pad, true];
          else sp.warn(`${lj}: threshold line may overlap "${t}" because the bar is too short or narrow to hold the number`);
        }
        sp.emit("text", `${lj}.value`, null, { x: bj - B_GAP / 2, y: vy, w: bw + B_GAP, h: B_LABEL - 0.04, parts: [[t, { bold: true, color: inside ? ink : specColor("TEXT") }]],
          align: "CENTER", valign: inside ? "TOP" : "BOTTOM", ...common });
      }
      if (truth(stack)) {
        const vy = cur - B_LABEL;
        if (estLines(fmt(sums[i - 1]!), slot, 11, false, true, sp.metrics) > 1) sp.warn(`${l}: total "${fmt(sums[i - 1]!)}" may wrap at a bar width of ${fixed(slot)} in. Use a larger unit to reduce digits or widen the chart.`);
        if (th && vy <= ty && ty <= cur) sp.warn(`${l}: threshold line may overlap total "${fmt(sums[i - 1]!)}"`);
        sp.emit("text", `${l}.total`, null, { x: sx, y: vy, w: slot, h: B_LABEL - 0.04, parts: [[fmt(sums[i - 1]!), { bold: true, color: specColor("TEXT") }]], align: "CENTER", valign: "BOTTOM", ...common });
      }
      sp.emit("text", `${l}.name`, null, { x: sx, y: base + 0.06, w: slot, h: B_LABEL - 0.06, parts: n, align: "CENTER", ...common });
    }));
  } else {
    items.forEach(([n, v], i0) => sp.within(sp.originAt("items", i0), () => {
      const i = i0 + 1;
      const sx = x + (i - 1) * slot, bh = (v / top) * ph, l = `${loc}.items[${i - 1}]`;
      const bad = ([[n, false], [fmt(v), true]] as [string, boolean][]).filter(([t, b]) => estLines(t, slot, 11, false, b, sp.metrics) > 1).map(([t]) => t);
      if (bad.length) sp.warn(`${l}: bar label or value "${bad[0]}" may wrap at a bar width of ${fixed(slot)} in. Shorten it or use horizontal bars.`);
      if (bh >= B_DRAW) sp.emit("box", l, null, { x: sx + (slot - bw) / 2, y: base - bh, w: bw, h: bh, ...look(i, bar(i)), kind: "RECTANGLE", title: BAR_MARK, alt: `${n}${tag(i)} ${fmt(v)}` });
      let vy = base - bh - B_LABEL, inside = false;
      if (th && vy <= ty && ty <= base - bh) { // 直線が数字を通る
        if (!fits(fmt(v), bh - pad, bw)) sp.warn(`${l}: threshold line may overlap "${fmt(v)}" because the bar is too short or narrow to hold the number`);
        else [vy, inside] = [base - bh + pad, true];
      }
      sp.emit("text", `${l}.value`, null, { x: sx, y: vy, w: slot, h: B_LABEL - 0.04, parts: num(i, v, inside), align: "CENTER", valign: inside ? "TOP" : "BOTTOM", ...common });
      sp.emit("text", `${l}.name`, null, { x: sx, y: base + 0.06, w: slot, h: B_LABEL - 0.06, parts: n, align: "CENTER", ...common });
    }));
  }
  sp.emit("arrow", `${loc}.base`, null, { x1: x, y1: base, x2: x + pw, y2: base, color: RULE, head: false, weight: 0.75 });
  if (th) {
    thr({ x1: x, y1: ty, x2: x + pw, y2: ty });
    thl({ x: x + pw + 0.08, y: ty - B_LABEL / 2, w: tw, h: B_LABEL, valign: "MIDDLE" });
  }
  if (line) { // 点は、段の上の数字の行の下から、棒の段の B_LINE_GAP 上まで
    const vals = line.values as number[], lu = line.unit ?? "";
    const low = y + lh - B_LINE_GAP - B_DOT / 2, span = B_LINE - B_LABEL - B_LINE_GAP - B_DOT, lo = Math.min(...vals), hi = Math.max(...vals);
    const pts: Pt[] = vals.map((v, i) => [x + (i + 0.5) * slot, low - (hi > lo ? (v - lo) / (hi - lo) : 0.5) * span]);
    if (line.caption) sp.emit("text", `${loc}.lineChart.caption`, null, { x, y, w: pw, h: B_LABEL - 0.04, parts: [[line.caption, { color: MUTED }]], valign: "BOTTOM", ...common });
    pairs(pts).forEach(([[px, py], [qx, qy]], i) =>
      sp.emit("arrow", `${loc}.lineChart.seg[${i}]`, null, { x1: px, y1: py, x2: qx, y2: qy, color: MUTED, head: false, weight: 2, dash: isT(i + 1) || isT(i + 2) }));
    pts.forEach(([px, py], i) => sp.within(sp.originAt("lineChart", "values", i), () => {
      const v = vals[i]!, l = `${loc}.lineChart.values[${i}]`;
      if (estLines(fmt(v, lu, null), slot, 11, false, true, sp.metrics) > 1) sp.warn(`${l}: line chart value "${fmt(v, lu, null)}" may wrap at a bar width of ${fixed(slot)} in. Shorten the unit or widen the chart.`);
      sp.emit("box", l, null, { x: px - B_DOT / 2, y: py - B_DOT / 2, w: B_DOT, h: B_DOT, ...(isT(i + 1) ? { fill: specColor("CARD"), line: MUTED, weight: 1.25 } : { fill: MUTED }), kind: "ELLIPSE" });
      sp.emit("text", `${l}.value`, null, { x: px - slot / 2, y: py - B_DOT / 2 - B_LABEL, w: slot, h: B_LABEL - 0.04, parts: [[fmt(v, lu, null), { bold: true, color: MUTED }]],
        align: "CENTER", valign: "BOTTOM", ...common });
    }));
  }
}

export function measureBars(e: ElementOf<"bars">): number {
  if (truth(e.horizontal)) return e.items.length * B_ROW + (has(e, "threshold") ? B_LABEL : 0) + (e.caption ? B_LABEL : 0) + (truth(e.ticks) ? B_LABEL : 0);
  return (e.caption ? B_LABEL : 0) + B_H + (has(e, "lineChart") ? B_LINE + (e.lineChart!.caption ? B_LABEL : 0) : 0) + (has(e, "series") ? B_LABEL : 0);
}
