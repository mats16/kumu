// code（コードと端末の画面）。
import type { BuiltinElement } from "../../composer.ts";
import { KumuError } from "@kumu/core/errors";
import { sum } from "@kumu/core/py";
import { deckShape, SHAPES, TERM_BAR, TERM_GAP } from "../../consts.ts";
import { estLines } from "@kumu/core/text";
import { FileInputError } from "@kumu/core/fs";
import { has } from "../schema.ts";
import type { SpecPage, ElementOf } from "../page.ts";

/** code の src のファイルか json の値を、code の文字に置き換える（その後は code に書いたときと同じ道を通る）。 */
export function codeSrc(sp: SpecPage, e: BuiltinElement<"code">, loc: string): void {
  const l = `${loc}（code）`, given = ["code", "src", "json"].filter((k) => has(e, k));
  if (given.length !== 1) throw new KumuError(given.length ? `${l}: ${given.join("・")} は 1 つだけ書く（見せる中身は code・src・json のどれか 1 つ）` : `${l}: code（コード）・src（コードのファイルのパス）・json（JSON の値）のどれかを書く`);
  if (has(e, "lines") && !has(e, "src")) throw new KumuError(`${l}.lines: src のファイルから見せる行なので、src と一緒に書く`);
  if (has(e, "json")) {
    e.code = JSON.stringify(e.json, null, 2);
    delete e.json;
    return;
  }
  if (!has(e, "src")) return;
  if (sp.base === null) throw new KumuError(`${l}.src: コードのファイル ${e.src} を読むテーマのファイルがない（デッキの目印からテーマを読んだ）。テーマのファイル（deck.json の theme_file にパスを書くか --theme-dir のフォルダから選ぶ）とコードのファイルを置いて組み直す`);
  const path = sp.env.fs.resolve(sp.base, e.src!); // 画像の src と同じく、JSON のファイルのあるフォルダから
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(sp.env.fs.readBytes(path));
  } catch (err) {
    const why = (err as NodeJS.ErrnoException).code === "ENOENT" ? "ファイルがない" : err instanceof TypeError ? "UTF-8 で読めない" : (err as Error).message;
    throw new FileInputError(`${l}.src: 読めない（${why}: ${path}）`, path, loc);
  }
  const all = s.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const [a, b] = (e.lines ?? [1, all.length]) as [number, number];
  if (b > all.length) throw new KumuError(`${l}.lines: [${a}, ${b}] はファイルの外（${path} は ${all.length} 行）`);
  sp.read.push(path);
  e.code = all.slice(a - 1, b).join("\n");
  delete e.src;
  delete e.lines;
}

export function measureCode(sp: SpecPage, e: ElementOf<"code">, w: number): number {
  const size = e.fontSize ?? 11;
  const lines = (e.code as string).split("\n");
  const term = has(e, "title") ? TERM_BAR + (lines.slice(1).filter((ln) => ln.startsWith("$ ")).length * TERM_GAP) / 72 : 0;
  return (sum(lines.map((ln) => estLines(ln, w - 0.4, size, true, false, sp.metrics))) * size * 1.2 * 1.1) / 72 + 0.28 + term;
}

export function placeCode(sp: SpecPage, e: ElementOf<"code">, x: number, y: number, w: number, h: number, loc: string): void {
  return sp.emit("code", loc, e, { x, y, w, h, lines: e.code.split("\n"), hot: (e.highlightLines ?? []).map((n: number) => n - 1), size: e.fontSize ?? 11, ...(has(e, "title") ? { title: e.title } : {}), ...(has(e, "shape") ? { kind: SHAPES[deckShape(e.shape!)] } : {}) });
}
