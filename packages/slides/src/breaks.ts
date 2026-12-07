// CLI が Google に送る要求に、行の切れ目の改行（\v）を入れる（docs/rendering.md の「Google に改行を渡す」）。
// Google は \v で必ず改行し、そのほかを自分の字幅で折り返す。書体のファイルで決めた行（scene.ts。Google の幅で収まる行だけを作る）の切れ目に \v を入れれば、
// Google の行も手元の行になる。行の終わりの空白は残す（Google の中で検索したとき、語がつながったまま見つかる）。
import type { Metrics } from "@kumu/core/font";
import { presentationOf, type Loaded } from "./engine.ts";
import { toSvg } from "./svg.ts";

type Obj = Record<string, any>;
const keyOf = (id: string, cell?: Obj | null): string => (cell ? `${id}|${cell.rowIndex ?? 0}|${cell.columnIndex ?? 0}` : id);

/** l の要求（deck.reqs と requests）の文字に、書体 metrics で決めた行の切れ目の \v を入れる。入れた \v の数を返す。
 * 同じ要素に文字を 2 度以上入れる要求があれば、その要素には入れない（番号をずらせない） */
export function breakLines(l: Loaded, metrics: Metrics[]): number {
  const p = presentationOf(l), found = new Map<Obj, number[]>();
  (p.slides ?? []).forEach((_: unknown, i: number) => toSvg(p, i, { metrics, breaks: found }));
  const at = new Map<string, number[]>();
  const walk = (e: Obj): void => {
    if (e.elementGroup) for (const c of e.elementGroup.children ?? []) walk(c);
    const t = e.shape?.text, bs = t && found.get(t);
    if (bs?.length) at.set(keyOf(e.objectId), bs);
    (e.table?.tableRows ?? []).forEach((row: Obj, r: number) => (row.tableCells ?? []).forEach((cell: Obj, c: number) => {
      const cb = cell.text && found.get(cell.text);
      if (cb?.length) at.set(keyOf(e.objectId, cell.location ?? { rowIndex: r, columnIndex: c }), cb);
    }));
  };
  for (const s of p.slides ?? []) for (const e of s.pageElements ?? []) walk(e);
  const inserts = new Map<string, Obj[]>(), graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const r of l.deck.reqs) if (r.insertText) { const k = keyOf(r.insertText.objectId, r.insertText.cellLocation); inserts.set(k, [...(inserts.get(k) ?? []), r.insertText]); }
  for (const [k, bs] of at) {
    const rs = inserts.get(k);
    if (rs?.length !== 1) { at.delete(k); continue; }
    const { text, insertionIndex: from = 0 } = rs[0]!;
    const boundaries = new Set([...graphemes.segment(text)].map((g) => from + g.index));
    // 絵文字の結合や分解した濁点の中には入れない。範囲の補正も、この採用した位置だけを使う
    at.set(k, bs.filter((b) => b > from && b < from + text.length && boundaries.has(b)));
  }
  shift(l.deck.reqs, at);
  shift(l.requests, at);
  return [...at.values()].reduce((a, b) => a + b.length, 0);
}

/** 要素ごとの位置 bs（入れる前の文字の番号）に \v を入れ、同じ要素の文字範囲の番号をずらす。
 * \v は前の字の範囲に入れる（位置 ≦ 番号なら 1 つずらす）。\v の書式が前の字と同じになり、行の高さを変えない */
function shift(reqs: Obj[], at: Map<string, number[]>): void {
  const move = (bs: number[], x: number): number => x + bs.filter((b) => b <= x).length;
  for (const r of reqs) for (const [kind, v] of Object.entries(r) as [string, Obj][]) {
    const bs = v && typeof v.objectId === "string" ? at.get(keyOf(v.objectId, v.cellLocation)) : undefined;
    if (!bs) continue;
    if (kind === "insertText") {
      const from = v.insertionIndex ?? 0, text: string = v.text;
      let out = "", i = 0;
      for (const b of bs.filter((b) => b > from && b < from + text.length)) { out += `${text.slice(i, b - from)}\v`; i = b - from; }
      v.text = out + text.slice(i);
    } else if (v.textRange?.type === "FIXED_RANGE" || v.textRange?.type === "FROM_START_INDEX") {
      if (typeof v.textRange.startIndex === "number") v.textRange.startIndex = move(bs, v.textRange.startIndex);
      if (typeof v.textRange.endIndex === "number") v.textRange.endIndex = move(bs, v.textRange.endIndex);
    }
  }
}
