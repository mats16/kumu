// deck.json とテーマのファイルを読む。JSON.parse は誤りの文と位置が実行環境（V8・JavaScriptCore）で違うので、行と列を日本語で出すために自分で読む。
import { codePoints } from "@kumu/core/py";

export class JsonError extends Error {}

const WS = new Set([" ", "\t", "\n", "\r"]);
const ESC: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
const NUMBER = /^(-?(?:0|[1-9][0-9]*))(\.[0-9]+)?([eE][-+]?[0-9]+)?/;
class Stop {
  at: number;
  constructor(at: number) {
    this.at = at;
  }
}

/** JSON の値を読む。読めなければ、何がどこで違うかを書いた JsonError で止める。 */
export function parseJson(text: string): unknown {
  const s = codePoints(text), n = s.length;
  const fail = (msg: string, pos: number): never => {
    let line = 1, last = -1;
    for (let i = 0; i < pos; i++) if (s[i] === "\n") (line++, (last = i));
    throw new JsonError(`${line} 行 ${pos - last} 字目: ${msg}`);
  };
  const ws = (i: number): number => {
    while (i < n && WS.has(s[i]!)) i++;
    return i;
  };
  const str = (i: number): [string, number] => { // i は始めの " の次
    const begin = i - 1;
    let out = "";
    for (;;) {
      if (i >= n) fail("文字列が閉じていない（\" で始めた文字列）", begin);
      const c = s[i]!;
      if (c === '"') return [out, i + 1];
      if (c.codePointAt(0)! < 0x20) fail("文字列に制御文字がある（改行は \\n と書く）", i);
      if (c !== "\\") {
        out += c;
        i++;
        continue;
      }
      const e = s[i + 1];
      if (e === undefined) fail("文字列が閉じていない（\" で始めた文字列）", begin);
      if (e !== "u") {
        if (!(e! in ESC)) fail("使えない \\ の書き方", i);
        out += ESC[e!];
        i += 2;
        continue;
      }
      const hex = (at: number): number => {
        const h = s.slice(at, at + 4).join("");
        if (!/^[0-9a-fA-F]{4}$/.test(h)) fail("\\u のあとが 16 進の 4 桁でない", at - 1);
        return parseInt(h, 16);
      };
      let u = hex(i + 2);
      i += 6;
      if (u >= 0xd800 && u <= 0xdbff && s[i] === "\\" && s[i + 1] === "u") {
        const lo = hex(i + 2);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          u = 0x10000 + ((u - 0xd800) << 10) + (lo - 0xdc00);
          i += 6;
        }
      }
      out += String.fromCodePoint(u);
    }
  };
  const put = (o: Record<string, unknown>, k: string, v: unknown): void => {
    if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    else o[k] = v;
  };
  const value = (i: number): [unknown, number] => {
    if (i >= n) throw new Stop(i);
    const c = s[i]!;
    if (c === '"') return str(i + 1);
    if (c === "{") {
      const o: Record<string, unknown> = {};
      i = ws(i + 1);
      if (s[i] === "}") return [o, i + 1];
      for (;;) {
        if (s[i] !== '"') fail(s[i] === "}" ? "最後の要素の後ろに , がある" : "キーを \" で囲んでいない", i);
        const [k, j] = str(i + 1);
        i = ws(j);
        if (s[i] !== ":") fail("キーのあとに : がない", i);
        const [v, j2] = value(ws(i + 1));
        put(o, k, v);
        i = ws(j2);
        if (s[i] === "}") return [o, i + 1];
        if (s[i] !== ",") fail("要素の間に , がない", i);
        i = ws(i + 1);
      }
    }
    if (c === "[") {
      const a: unknown[] = [];
      i = ws(i + 1);
      if (s[i] === "]") return [a, i + 1];
      for (;;) {
        const [v, j] = value(i);
        a.push(v);
        i = ws(j);
        if (s[i] === "]") return [a, i + 1];
        if (s[i] !== ",") fail("要素の間に , がない", i);
        i = ws(i + 1);
      }
    }
    const word = (w: string): boolean => s.slice(i, i + w.length).join("") === w;
    if (word("null")) return [null, i + 4];
    if (word("true")) return [true, i + 4];
    if (word("false")) return [false, i + 5];
    const m = NUMBER.exec(s.slice(i, i + 400).join(""));
    if (!m) throw new Stop(i);
    return [Number(m[0]) || 0, i + m[0].length]; // -0 は 0
  };
  if (s[0] === "﻿") fail("先頭に BOM がある（BOM なしの UTF-8 で保存する）", 0);
  let v: unknown, end: number;
  try {
    [v, end] = value(ws(0));
  } catch (x) {
    if (x instanceof Stop) fail(s[x.at] === "]" ? "最後の要素の後ろに , がある" : "値がない", x.at);
    throw x;
  }
  end = ws(end!);
  if (end !== n) fail("値のあとに余計なものがある", end);
  return v;
}

/** キーを並べた JSON。中身が同じなら、キーの順や 7 と 7.0 の書き方によらず同じ文字になる（ページの中身のハッシュと比較に使う）。
 * undefined のキーは JSON.stringify と同じく書かない。 */
export const canonJson = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonJson).join(",")}]`
    : v !== null && typeof v === "object" ? `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonJson((v as Record<string, unknown>)[k])}`).join(",")}}`
    : JSON.stringify(v) ?? "null";
