// 入力の検証と正規化。寸法・色・置き場所は出力ごとに決める。
import { KumuError } from "@kumu/core/errors";
import { FileInputError, type VirtualFS } from "@kumu/core/fs";
import { inlineTokens } from "@kumu/core/inline";
import { getOrigin, childOrigin } from "@kumu/core/origin";
import { fsum, strip, sum } from "@kumu/core/py";
import { B_VMAX } from "./vocabulary.ts";
import type { BuiltinElement } from "../composer.ts";
import type { ElementOf } from "./types.ts";
import { tableGrid, type Cell } from "./table.ts";
import { checkNoEmphasis, specPlain, specMd } from "./md.ts";
import { BARS_ITEM, BARS_LINE, BARS_THRESHOLD, CARD_ITEM, ELEMENT_BADGE, GANTT_BAR, GANTT_MARK, GANTT_ROW, MARK_KEYS, TABLE_CELL, has, isDict, specCheck, type Obj } from "./schema.ts";
import { show, showText, truth } from "./util.ts";

/** card の items（書く形はオブジェクトの並び）を、中の形（[見出し, 説明]）に直す。 */
export function cardItems(e: BuiltinElement<"card">, loc: string): void {
  Object.assign(e, { items: e.items!.map((it, i) => {
    const at = `${loc} (card).items[${i}]`, origin = getOrigin(it);
    specCheck(it, CARD_ITEM, at);
    checkNoEmphasis(it.title, `${at}.title`, origin && childOrigin(origin, "title"));
    if (has(e, "itemPitch")) checkNoEmphasis(it.text, `${at}.text`, origin && childOrigin(origin, "text"));
    return [it.title, it.text];
  }) });
}

/** カードの印（icon・num・image のどれか）。2 つ以上なら止める。 */
export function cardMark(e: ElementOf<"card">): string | null {
  const ms = MARK_KEYS.filter((k) => has(e, k));
  if (ms.length > 1) throw new KumuError(`Choose only one card marker from icon, num and image: ${ms.join(", ")}`);
  return ms[0] ?? null;
}

const LINE_SEP = new RegExp("\\r\\n|[\\n\\r\\v\\f\\x1c-\\x1e\\x85\\u2028\\u2029]");
const splitlines = (s: string): string[] => {
  if (!s) return [];
  const out = s.split(LINE_SEP);
  if (out[out.length - 1] === "") out.pop();
  return out;
};

/** bars の items（書く形はオブジェクトの並び）を確かめ、中の形（[名前, 数]）に直す。
 * 項目の highlight・tentative は、中の形の棒の番号の並び（highlight・tentative）にする。 */
export function barsItems(e: BuiltinElement<"bars">, loc: string): void {
  const k = (e.series ?? []).length, hot: number[] = [], tent: (number | number[])[] = [];
  const items = e.items.map((it, i) => {
    const l = `${loc} (bars).items[${i}]`, key = k ? "values" : "value";
    specCheck(it, BARS_ITEM, l);
    if (!has(it, key) || has(it, k ? "value" : "values") || (k && it.values!.length !== k))
      throw new KumuError(`${l}: ` + (k ? `Found ${k} series. Supply ${k} numbers in values, in series order.` : "Supply a single number in value. Use values only with series."));
    if (it.highlight && it.tentative) throw new KumuError(`${l}: highlight and tentative are mutually exclusive. Highlight only confirmed values.`);
    if (it.highlight) {
      if (k) throw new KumuError(`${l}.highlight: omit highlight when using series because colors identify series`);
      hot.push(i + 1);
    }
    if (it.tentative === true) tent.push(i + 1);
    else if (Array.isArray(it.tentative)) {
      const bad = (it.tentative as number[]).filter((j) => j > k);
      if (!k || bad.length) throw new KumuError(`${l}.tentative: ` + (k ? `Use series indices from 1 to ${k}.` : "Series indices require series. For a single series, use true."));
      tent.push(...(it.tentative as number[]).map((j) => [i + 1, j]));
    }
    return [it.name, it[key]];
  });
  Object.assign(e, { items, ...(hot.length ? { highlight: hot } : {}), ...(tent.length ? { tentative: tent } : {}) });
}

export function checkBars(e: ElementOf<"bars">, loc: string): void {
  for (const k of ["caption", "unit"] as const) checkNoEmphasis(e[k] ?? "", `${loc} (bars).${k}`);
  (e.series ?? []).forEach((s, i) => checkNoEmphasis(s, `${loc} (bars).series[${i}]`));
  const items = e.items as [string, any][];
  items.forEach(([name], i) => checkNoEmphasis(name, `${loc} (bars).items[${i}].name`));
  const n = items.length, k = (e.series ?? []).length;
  if (has(e, "series")) {
    const bad = [...(truth(e.horizontal) ? ["horizontal"] : []), ...(has(e, "lineChart") ? ["lineChart"] : [])];
    if (bad.length) throw new KumuError(`${loc} (bars).${bad[0]}: incompatible with series. Colors identify series, and horizontal bars and line overlays support only one series.`);
    const series = e.series as string[];
    if (!series.every((x) => strip(x)) || new Set(series.map(strip)).size < k) throw new KumuError(`${loc} (bars).series: use distinct, nonempty series names in the legend: ${show(series)}`);
    const one = [...series, e.unit ?? ""].find((x: string) => x && show(splitlines(x)) !== show([x]));
    if (one) throw new KumuError(`${loc} (bars).series: keep series names and unit on one line in the legend: ${show(one)}`);
    const big = items.flatMap(([, vs]) => (Array.isArray(vs) ? vs : [])).find((v: number) => v > B_VMAX);
    if (big !== undefined) throw new KumuError(`${loc} (bars).items: series values cannot exceed 1e+15 (got ${show(big)}). Use a larger unit to reduce the values.`);
  } else if (truth(e.stacked)) throw new KumuError(`${loc} (bars).stacked: stacking requires at least two series. List their names in series.`);
  if (has(e, "lineChart")) {
    specCheck(e.lineChart, BARS_LINE, `${loc} (bars).lineChart`);
    for (const k of ["caption", "unit"] as const) checkNoEmphasis(e.lineChart[k] ?? "", `${loc} (bars).lineChart.${k}`);
    if (truth(e.horizontal)) throw new KumuError(`${loc} (bars).lineChart: line overlays require vertical bars in chronological order. Omit horizontal.`);
    if (e.lineChart.values.length !== n) throw new KumuError(`${loc} (bars).lineChart.values: got ${e.lineChart.values.length} values for ${n} bars. Supply one value per item in items order.`);
  }
  if (has(e, "threshold")) {
    specCheck(e.threshold, BARS_THRESHOLD, `${loc} (bars).threshold`);
    checkNoEmphasis(e.threshold.label ?? "", `${loc} (bars).threshold.label`);
  }
  if (has(e, "max")) {
    const cand: number[] = items.map(([, v]) => (truth(e.stacked) ? fsum(v) : k ? Math.max(...v) : v));
    if (has(e, "threshold")) cand.push(e.threshold!.value);
    const peak = Math.max(...cand);
    if (peak > e.max! * (1 + 1e-9)) throw new KumuError(`${loc} (bars).max: axis limit ${show(e.max)} is below value ${show(peak)}. Set max to an upper bound, such as 100 for percentages.`);
  }
  const lines = splitlines(e.caption ?? "");
  if (!(lines.length === 0 || (lines.length === 1 && lines[0] === e.caption))) throw new KumuError(`${loc} (bars).caption: keep the caption on one line: ${show(e.caption)}`);
}

export function checkGantt(e: ElementOf<"gantt">, loc: string): void {
  const n = e.periods.length;
  const MDISH = /\*\*|`|\]\(|<br>/;
  e.periods.forEach((s, i) => checkNoEmphasis(s, `${loc} (gantt).periods[${i}]`));
  const badCol = (e.periods as string[]).find((c) => MDISH.test(c));
  if (badCol) throw new KumuError(`${loc} (gantt).periods: remove markup from column labels: ${show(badCol)}`);
  (e.rows as Obj[]).forEach((r, i) => {
    const l = `${loc} (gantt).rows[${i}]`;
    specCheck(r, GANTT_ROW, l);
    for (const k of ["name", "note"]) checkNoEmphasis(r[k] ?? "", `${l}.${k}`);
    const k = ["name", "note"].find((k) => MDISH.test(r[k] ?? ""));
    if (k && r[k]) throw new KumuError(`${l}: remove markup from Gantt item names and notes. Use \\n for line breaks: ${show(r[k])}`);
    (r.bars ?? []).forEach((b: unknown, j: number) => {
      specCheck(b, GANTT_BAR, `${l}.bars[${j}]`);
      if (!(b.from <= b.to && b.to <= n)) throw new KumuError(`${l}.bars[${j}]: use 1 to ${n} for from and to (inclusive indices into periods), with from ≤ to`);
      if ((b.text ?? "").split("\n").length - 1 > 1) throw new KumuError(`${l}.bars[${j}].text: limit bar labels to two lines of about five characters each. Use \\n for the break (slides-pages-010).`);
    });
    (r.marks ?? []).forEach((m: unknown, j: number) => {
      specCheck(m, GANTT_MARK, `${l}.marks[${j}]`);
      checkNoEmphasis(m.text, `${l}.marks[${j}].text`);
      if (!(1 <= m.at && m.at <= n + 1)) throw new KumuError(`${l}.marks[${j}].at: use 1 to ${n + 1}, as for today (1 is the left edge of the first column, 1.5 is its center)`);
      if (m.text.includes("\n")) throw new KumuError(`${l}.marks[${j}].text: keep the milestone on one line. Use a short name and put details in the note column.`);
      if (MDISH.test(m.text)) throw new KumuError(`${l}.marks[${j}].text: remove markup from the milestone label: ${show(m.text)}`);
    });
  });
  if (has(e, "today") && !(1 <= e.today! && e.today! <= n + 1)) throw new KumuError(`${loc} (gantt).today: use 1 to ${n + 1} (1 is the left edge of the first column, 1.5 is its center)`);
}

export function checkStat(e: ElementOf<"stat">, loc: string): void {
  for (const k of ["value", "unit", "caption", "subtitle"] as const) checkNoEmphasis(showText(e[k] ?? ""), `${loc} (stat).${k}`);
  const bad = (["value", "unit", "caption", "subtitle"] as const).find((k) => inlineTokens(showText(e[k] ?? ""), "slides").some((t) => t.kind !== "text"));
  if (bad) throw new KumuError(`${loc} (stat).${bad}: remove markup such as {48:…}, **, <mark>, links, <br> and backticks. Use fontSize for the number size.`);
}

export function checkElementBadge(e: ElementOf<"card" | "image">, loc: string): void {
  if (e.badge === undefined) return;
  const origin = getOrigin(e), at = `${loc}.badge`, b = typeof e.badge === "string" ? { text: e.badge } : e.badge;
  const source = origin && childOrigin(origin, "badge");
  specCheck(b, ELEMENT_BADGE, at, null, source);
  if (!b.text.trim() || /[\r\n\v\u2028\u2029]/u.test(b.text) || specPlain(specMd(b.text, undefined, at)) !== b.text)
    throw new KumuError(`${at}.text: use one nonempty line of plain text for the badge. Remove line breaks, <br>, **, links and backslashes.`, typeof e.badge === "string" ? source : source && childOrigin(source, "text"));
}

/** code の src のファイルか json の値を、code の文字に置き換える（その後は code に書いたときと同じ道を通る）。 */
export function resolveCodeSource(e: BuiltinElement<"code">, loc: string, base: string | null, fs: VirtualFS, read?: string[]): void {
  const l = `${loc} (code)`, given = ["code", "src", "json"].filter((k) => has(e, k));
  if (given.length !== 1) throw new KumuError(given.length ? `${l}: conflicting fields ${given.join(", ")}. Choose exactly one of code, src and json.` : `${l}: provide code (source text), src (source file path) or json (JSON value)`);
  if (has(e, "lines") && !has(e, "src")) throw new KumuError(`${l}.lines: specify src to select lines from a file`);
  if (has(e, "json")) {
    e.code = JSON.stringify(e.json, null, 2);
    delete e.json;
    return;
  }
  if (!has(e, "src")) return;
  if (base === null) throw new KumuError(`${l}.src: cannot resolve ${e.src} relative to a theme loaded from deck metadata. Supply the theme file via theme_file in deck.json or --theme-dir and rebuild with the source file present.`);
  const path = fs.resolve(base, e.src!); // 画像の src と同じく、JSON のファイルのあるフォルダから
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(fs.readBytes(path));
  } catch (err) {
    const why = (err as NodeJS.ErrnoException).code === "ENOENT" ? "file not found" : err instanceof TypeError ? "invalid UTF-8" : (err as Error).message;
    throw new FileInputError(`${l}.src: cannot read file (${why}: ${path})`, path, loc);
  }
  const all = s.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const [a, b] = (e.lines ?? [1, all.length]) as [number, number];
  if (b > all.length) throw new KumuError(`${l}.lines: [${a}, ${b}] is outside the file (${path} has ${all.length} lines)`);
  read?.push(path);
  e.code = all.slice(a - 1, b).join("\n");
  delete e.src;
  delete e.lines;
}

/** 表の列の数（1 行目のセルの colspan の合計）。 */
export function tableCols(e: ElementOf<"table">): number {
  return sum((e.rows[0] as unknown[]).map((c) => (isDict(c) ? (c.colspan ?? 1) : 1)));
}

export function checkTable(e: ElementOf<"table">, loc: string): void {
  const rows = e.rows as unknown[][];
  rows.forEach((r, i) => r.forEach((c, j) => {
    if (isDict(c)) specCheck(c, TABLE_CELL, `${loc} (table).rows[${i}][${j}]`);
  }));
  const n = tableCols(e);
  if ((e.columnRatios ?? Array(n).fill(1)).length !== n) throw new KumuError(`${loc} (table): got ${e.columnRatios!.length} columnRatios for ${n} columns (the sum of colspan values in the first row)`);
  let grid: ReturnType<typeof tableGrid>;
  try {
    grid = tableGrid(rows, n);
  } catch (x) {
    if (x instanceof KumuError) throw new KumuError(`${loc} (table).rows: ${x.message}`);
    throw x;
  }
  const covered = new Set<string>();
  for (const [r, c, d] of grid)
    for (let i = 0; i < (d.rowspan ?? 1); i++) for (let j = 0; j < (d.colspan ?? 1); j++) if (i || j) covered.add(`${r + i},${c + j}`);
  const fills = (e.backgroundColors ?? []) as unknown[][];
  let bad = fills.filter((f) => f[0] !== "all" && f[1] !== "all" && covered.has(`${(f[0] as number) - 1},${(f[1] as number) - 1}`));
  if (bad.length) throw new KumuError(`${loc} (table).backgroundColors: ${show(bad)} is covered by a merged cell. Set backgroundColor on the merged cell itself.`);
  const nh = Number(e.headerRows ?? true);
  if (nh > rows.length) throw new KumuError(`${loc} (table).headerRows: header row count ${Number(e.headerRows)} exceeds the number of rows (${rows.length})`);
  // 文字の色は地の色から決まるので、地のあるセルには color を書かせない（zebra の淡い地と地のないセルは書ける）
  const ground = (r: number, c: number, d: Cell): string | null => {
    if (d.backgroundColor) return "the cell backgroundColor";
    const k = fills.map((f, i) => [f, i] as const).reverse().find(([[fr, fc]]) => (fr === "all" || fr === r + 1) && (fc === "all" || fc === c + 1));
    return k ? `table backgroundColors entry ${k[1] + 1} (${show(k[0])})` : r < nh ? "the header row" : null;
  };
  let at = 0;
  rows.forEach((row, i) => row.forEach((_c, j) => {
    const [r, c, d] = grid[at++]!, g = d.color ? ground(r, c, d) : null;
    if (g) throw new KumuError(`${loc} (table).rows[${i}][${j}].color: ${g} sets the background, which determines the text color. Remove color. Highlight part of the text with <mark>…</mark>.`);
  }));
  if ((e.columnAlign ?? Array(n).fill(null)).length !== n) throw new KumuError(`${loc} (table): supply one columnAlign entry per column (${n} columns)`);
  if (Array.isArray(e.rowHeight) && e.rowHeight.length !== rows.length) throw new KumuError(`${loc} (table).rowHeight: supply one height per row (${rows.length} rows)`);
  bad = fills.filter((f) => (f[0] !== "all" && (f[0] as number) > rows.length) || (f[1] !== "all" && (f[1] as number) > n));
  if (bad.length) throw new KumuError(`${loc} (table).backgroundColors: invalid row or column ${show(bad)} for a table of ${rows.length} rows and ${n} columns. Indices start at 1. Use "all" for an entire row or column.`);
}
