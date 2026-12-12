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
import { BARS_ITEM, BARS_LINE, BARS_THRESHOLD, CARD_ITEM, ELEMENT_BADGE, GANTT_BAR, GANTT_MARK, GANTT_ROW, TABLE_CELL, has, isDict, specCheck, type Obj } from "./schema.ts";
import { show, showText, truth } from "./util.ts";

/** card の items（書く形はオブジェクトの並び）を、中の形（[見出し, 説明]）に直す。 */
export function cardItems(e: BuiltinElement<"card">, loc: string): void {
  Object.assign(e, { items: e.items!.map((it, i) => {
    const at = `${loc}（card）.items[${i}]`, origin = getOrigin(it);
    specCheck(it, CARD_ITEM, at);
    checkNoEmphasis(it.title, `${at}.title`, origin && childOrigin(origin, "title"));
    if (has(e, "itemPitch")) checkNoEmphasis(it.text, `${at}.text`, origin && childOrigin(origin, "text"));
    return [it.title, it.text];
  }) });
}

/** カードの印（icon・num・image のどれか）。2 つ以上なら止める。 */
export function cardMark(e: ElementOf<"card">): string | null {
  const ms = ["icon", "num", "image"].filter((k) => has(e, k));
  if (ms.length > 1) throw new KumuError(`カードの印は icon・num・image のどれか 1 つ: ${ms.join("・")}`);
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
    const l = `${loc}（bars）.items[${i}]`, key = k ? "values" : "value";
    specCheck(it, BARS_ITEM, l);
    if (!has(it, key) || has(it, k ? "value" : "values") || (k && it.values!.length !== k))
      throw new KumuError(`${l}: ` + (k ? `series が ${k} 個なので、values に数を系列の順に ${k} つ並べる` : "value に数を 1 つ書く（values は series を書いたときだけ）"));
    if (it.highlight && it.tentative) throw new KumuError(`${l}: highlight と tentative は一緒に書けない（確定していない数を強調しない。強調は確定した数だけ）`);
    if (it.highlight) {
      if (k) throw new KumuError(`${l}.highlight: series と一緒には書けない（色が系列を表す）`);
      hot.push(i + 1);
    }
    if (it.tentative === true) tent.push(i + 1);
    else if (Array.isArray(it.tentative)) {
      const bad = (it.tentative as number[]).filter((j) => j > k);
      if (!k || bad.length) throw new KumuError(`${l}.tentative: ` + (k ? `系列の番号は 1〜${k}` : "系列の番号は series を書いたときだけ（1 系列なら true）"));
      tent.push(...(it.tentative as number[]).map((j) => [i + 1, j]));
    }
    return [it.name, it[key]];
  });
  Object.assign(e, { items, ...(hot.length ? { highlight: hot } : {}), ...(tent.length ? { tentative: tent } : {}) });
}

export function checkBars(e: ElementOf<"bars">, loc: string): void {
  for (const k of ["caption", "unit"] as const) checkNoEmphasis(e[k] ?? "", `${loc}（bars）.${k}`);
  (e.series ?? []).forEach((s, i) => checkNoEmphasis(s, `${loc}（bars）.series[${i}]`));
  const items = e.items as [string, any][];
  items.forEach(([name], i) => checkNoEmphasis(name, `${loc}（bars）.items[${i}].name`));
  const n = items.length, k = (e.series ?? []).length;
  if (has(e, "series")) {
    const bad = [...(truth(e.horizontal) ? ["horizontal"] : []), ...(has(e, "lineChart") ? ["lineChart"] : [])];
    if (bad.length) throw new KumuError(`${loc}（bars）.${bad[0]}: series と一緒には書けない（色が系列を表す。横の棒と折れ線は 1 系列だけ）`);
    const series = e.series as string[];
    if (!series.every((x) => strip(x)) || new Set(series.map(strip)).size < k) throw new KumuError(`${loc}（bars）.series: 系列の名前は空にせず、重ねない（凡例で色を見分ける）: ${show(series)}`);
    const one = [...series, e.unit ?? ""].find((x: string) => x && show(splitlines(x)) !== show([x]));
    if (one) throw new KumuError(`${loc}（bars）.series: 系列の名前と unit は凡例の 1 行に書く（改行しない）: ${show(one)}`);
    const big = items.flatMap(([, vs]) => (Array.isArray(vs) ? vs : [])).find((v: number) => v > B_VMAX);
    if (big !== undefined) throw new KumuError(`${loc}（bars）.items: series の数は 1e+15 まで（${show(big)}）。unit を大きくして桁を減らす`);
  } else if (truth(e.stacked)) throw new KumuError(`${loc}（bars）.stacked: 積み上げるのは 2 系列以上。series に系列の名前を書く`);
  if (has(e, "lineChart")) {
    specCheck(e.lineChart, BARS_LINE, `${loc}（bars）.lineChart`);
    for (const k of ["caption", "unit"] as const) checkNoEmphasis(e.lineChart[k] ?? "", `${loc}（bars）.lineChart.${k}`);
    if (truth(e.horizontal)) throw new KumuError(`${loc}（bars）.lineChart: 折れ線は縦の棒（時の流れ）だけに重ねる。横の棒には書けない`);
    if (e.lineChart.values.length !== n) throw new KumuError(`${loc}（bars）.lineChart.values: 数の数（${e.lineChart.values.length}）が棒の数（${n}）と違う（items の順に 1 つずつ）`);
  }
  if (has(e, "threshold")) {
    specCheck(e.threshold, BARS_THRESHOLD, `${loc}（bars）.threshold`);
    checkNoEmphasis(e.threshold.label ?? "", `${loc}（bars）.threshold.label`);
  }
  if (has(e, "max")) {
    const cand: number[] = items.map(([, v]) => (truth(e.stacked) ? fsum(v) : k ? Math.max(...v) : v));
    if (has(e, "threshold")) cand.push(e.threshold!.value);
    const peak = Math.max(...cand);
    if (peak > e.max! * (1 + 1e-9)) throw new KumuError(`${loc}（bars）.max: 目盛りの上限 ${show(e.max)} より大きい数 ${show(peak)} がある（max は割合の 100 や満点など、数が越えない上限）`);
  }
  const lines = splitlines(e.caption ?? "");
  if (!(lines.length === 0 || (lines.length === 1 && lines[0] === e.caption))) throw new KumuError(`${loc}（bars）.caption: 何の数かは 1 行に書く（改行しない）: ${show(e.caption)}`);
}

export function checkGantt(e: ElementOf<"gantt">, loc: string): void {
  const n = e.periods.length;
  const MDISH = /\*\*|`|\]\(|<br>/;
  e.periods.forEach((s, i) => checkNoEmphasis(s, `${loc}（gantt）.periods[${i}]`));
  const badCol = (e.periods as string[]).find((c) => MDISH.test(c));
  if (badCol) throw new KumuError(`${loc}（gantt）.periods: ガントの列の名前には記法を書けない: ${show(badCol)}`);
  (e.rows as Obj[]).forEach((r, i) => {
    const l = `${loc}（gantt）.rows[${i}]`;
    specCheck(r, GANTT_ROW, l);
    for (const k of ["name", "note"]) checkNoEmphasis(r[k] ?? "", `${l}.${k}`);
    const k = ["name", "note"].find((k) => MDISH.test(r[k] ?? ""));
    if (k && r[k]) throw new KumuError(`${l}: ガントの項目と補足には記法を書けない（改行は \\n）: ${show(r[k])}`);
    (r.bars ?? []).forEach((b: unknown, j: number) => {
      specCheck(b, GANTT_BAR, `${l}.bars[${j}]`);
      if (!(b.from <= b.to && b.to <= n)) throw new KumuError(`${l}.bars[${j}]: from・to は 1〜${n}（periods の何列目か。両端を含む）で、from ≤ to`);
      if ((b.text ?? "").split("\n").length - 1 > 1) throw new KumuError(`${l}.bars[${j}].text: バーの文字は 2 行まで（1 行 5 字ほど。改行の位置は \\n で決める。slides-pages-010）`);
    });
    (r.marks ?? []).forEach((m: unknown, j: number) => {
      specCheck(m, GANTT_MARK, `${l}.marks[${j}]`);
      checkNoEmphasis(m.text, `${l}.marks[${j}].text`);
      if (!(1 <= m.at && m.at <= n + 1)) throw new KumuError(`${l}.marks[${j}].at: 1〜${n + 1}（today と同じ。1 が 1 列目の左端、1.5 が 1 列目の中ほど）`);
      if (m.text.includes("\n")) throw new KumuError(`${l}.marks[${j}].text: 節目の言葉は 1 行（短い名前にし、詳しいことは補足の列に書く）`);
      if (MDISH.test(m.text)) throw new KumuError(`${l}.marks[${j}].text: 節目の言葉には記法を書けない: ${show(m.text)}`);
    });
  });
  if (has(e, "today") && !(1 <= e.today! && e.today! <= n + 1)) throw new KumuError(`${loc}（gantt）.today: 1〜${n + 1}（1 が 1 列目の左端、1.5 が 1 列目の中ほど）`);
}

export function checkStat(e: ElementOf<"stat">, loc: string): void {
  for (const k of ["value", "unit", "caption", "subtitle"] as const) checkNoEmphasis(showText(e[k] ?? ""), `${loc}（stat）.${k}`);
  const bad = (["value", "unit", "caption", "subtitle"] as const).find((k) => inlineTokens(showText(e[k] ?? ""), "slides").some((t) => t.kind !== "text"));
  if (bad) throw new KumuError(`${loc}（stat）.${bad}: 記法（{48:…}・**・<mark>・リンク・<br>・\`）は書けない。数字の大きさは fontSize で決める`);
}

export function checkElementBadge(e: ElementOf<"card" | "image">, loc: string): void {
  if (e.badge === undefined) return;
  const origin = getOrigin(e), at = `${loc}.badge`, b = typeof e.badge === "string" ? { text: e.badge } : e.badge;
  const source = origin && childOrigin(origin, "badge");
  specCheck(b, ELEMENT_BADGE, at, null, source);
  if (!b.text.trim() || /[\r\n\v\u2028\u2029]/u.test(b.text) || specPlain(specMd(b.text, undefined, at)) !== b.text)
    throw new KumuError(`${at}.text: 札の文字は空でない、記法なしの 1 行で書く（改行・<br>・**・リンク・\\ は書けない）`, typeof e.badge === "string" ? source : source && childOrigin(source, "text"));
}

/** code の src のファイルか json の値を、code の文字に置き換える（その後は code に書いたときと同じ道を通る）。 */
export function resolveCodeSource(e: BuiltinElement<"code">, loc: string, base: string | null, fs: VirtualFS, read?: string[]): void {
  const l = `${loc}（code）`, given = ["code", "src", "json"].filter((k) => has(e, k));
  if (given.length !== 1) throw new KumuError(given.length ? `${l}: ${given.join("・")} は 1 つだけ書く（見せる中身は code・src・json のどれか 1 つ）` : `${l}: code（コード）・src（コードのファイルのパス）・json（JSON の値）のどれかを書く`);
  if (has(e, "lines") && !has(e, "src")) throw new KumuError(`${l}.lines: src のファイルから見せる行なので、src と一緒に書く`);
  if (has(e, "json")) {
    e.code = JSON.stringify(e.json, null, 2);
    delete e.json;
    return;
  }
  if (!has(e, "src")) return;
  if (base === null) throw new KumuError(`${l}.src: コードのファイル ${e.src} を読むテーマのファイルがない（デッキの目印からテーマを読んだ）。テーマのファイル（deck.json の theme_file にパスを書くか --theme-dir のフォルダから選ぶ）とコードのファイルを置いて組み直す`);
  const path = fs.resolve(base, e.src!); // 画像の src と同じく、JSON のファイルのあるフォルダから
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(fs.readBytes(path));
  } catch (err) {
    const why = (err as NodeJS.ErrnoException).code === "ENOENT" ? "ファイルがない" : err instanceof TypeError ? "UTF-8 で読めない" : (err as Error).message;
    throw new FileInputError(`${l}.src: 読めない（${why}: ${path}）`, path, loc);
  }
  const all = s.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const [a, b] = (e.lines ?? [1, all.length]) as [number, number];
  if (b > all.length) throw new KumuError(`${l}.lines: [${a}, ${b}] はファイルの外（${path} は ${all.length} 行）`);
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
    if (isDict(c)) specCheck(c, TABLE_CELL, `${loc}（table）.rows[${i}][${j}]`);
  }));
  const n = tableCols(e);
  if ((e.columnRatios ?? Array(n).fill(1)).length !== n) throw new KumuError(`${loc}（table）: columnRatios の数（${e.columnRatios!.length}）が列の数（${n}。1 行目のセルの colspan の合計）と違う`);
  let grid: ReturnType<typeof tableGrid>;
  try {
    grid = tableGrid(rows, n);
  } catch (x) {
    if (x instanceof KumuError) throw new KumuError(`${loc}（table）.rows: ${x.message}`);
    throw x;
  }
  const covered = new Set<string>();
  for (const [r, c, d] of grid)
    for (let i = 0; i < (d.rowspan ?? 1); i++) for (let j = 0; j < (d.colspan ?? 1); j++) if (i || j) covered.add(`${r + i},${c + j}`);
  const fills = (e.backgroundColors ?? []) as unknown[][];
  let bad = fills.filter((f) => f[0] !== "all" && f[1] !== "all" && covered.has(`${(f[0] as number) - 1},${(f[1] as number) - 1}`));
  if (bad.length) throw new KumuError(`${loc}（table）.backgroundColors: ${show(bad)} は結合したセルが覆う位置（塗っても出ない）。結合したセルは、そのセルの backgroundColor に書く`);
  const nh = Number(e.headerRows ?? true);
  if (nh > rows.length) throw new KumuError(`${loc}（table）.headerRows: 見出しの行の数（${Number(e.headerRows)}）が行の数（${rows.length}）より多い`);
  // 文字の色は地の色から決まるので、地のあるセルには color を書かせない（zebra の淡い地と地のないセルは書ける）
  const ground = (r: number, c: number, d: Cell): string | null => {
    if (d.backgroundColor) return "セルの backgroundColor";
    const k = fills.map((f, i) => [f, i] as const).reverse().find(([[fr, fc]]) => (fr === "all" || fr === r + 1) && (fc === "all" || fc === c + 1));
    return k ? `表の backgroundColors の ${k[1] + 1} 番目 ${show(k[0])}` : r < nh ? "見出しの行" : null;
  };
  let at = 0;
  rows.forEach((row, i) => row.forEach((_c, j) => {
    const [r, c, d] = grid[at++]!, g = d.color ? ground(r, c, d) : null;
    if (g) throw new KumuError(`${loc}（table）.rows[${i}][${j}].color: このセルの地の色は ${g} で決まり、文字の色は地の色から決まる。color を外す。一部を強調するなら <mark>…</mark> と書く`);
  }));
  if ((e.columnAlign ?? Array(n).fill(null)).length !== n) throw new KumuError(`${loc}（table）: columnAlign の数が列の数（${n}）と違う`);
  if (Array.isArray(e.rowHeight) && e.rowHeight.length !== rows.length) throw new KumuError(`${loc}（table）.rowHeight: 行ごとに書くなら、行の数（${rows.length}）だけ並べる`);
  bad = fills.filter((f) => (f[0] !== "all" && (f[0] as number) > rows.length) || (f[1] !== "all" && (f[1] as number) > n));
  if (bad.length) throw new KumuError(`${loc}（table）.backgroundColors: 表にない行か列 ${show(bad)}（${rows.length} 行 ${n} 列。1 から数え、"all" はその列か行の全部）`);
}
