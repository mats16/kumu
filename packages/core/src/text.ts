// 字幅の見積もりと、和文の改行（文節の切れ目で \v を入れる）。
// 文字の位置はコードポイントで数える（JS の文字列の添字は UTF-16 なので、chars() の並びで扱う）。
import { FONT, FONT_EM, JA, MONO_DEFAULT, MONO_EM, MONO_ESTIMATE_EM } from "./brand.ts";
import { chars, isDigit, isSpace, rstrip, sum } from "./py.ts";

// shortcut: 組んでいるデッキの書体と文節をモジュールの値に持つ（1 つずつ組む前提）。並べて組むなら、文脈のオブジェクトに移す。
export const state = {
  textEm: FONT_EM[FONT]![0],
  textBoldEm: FONT_EM[FONT]![1],
  /** 等幅の書体の英数字の幅（em） */
  monoEm: MONO_EM[MONO_DEFAULT]!,
  /** 段落の文字 → 文節の切れ目の位置の集合。null は分けられなかった段落 */
  phrases: new Map<string, Set<number> | null>(),
  /** 1 回目に組むあいだ、文節を問い合わせる段落を集める */
  collect: null as Set<string> | null,
};

export function useFont(f: string): void {
  [state.textEm, state.textBoldEm] = FONT_EM[f] ?? FONT_EM[FONT]!;
}

export function useMono(m: string): void {
  state.monoEm = MONO_ESTIMATE_EM[m] ?? MONO_EM[MONO_DEFAULT]!;
}

const SPECIAL_FULL = new Set("×÷±…※†‡");

/** 文字の幅の見積もり（em）。 */
export function emWidth(s: string, mono = false, bold = false, family?: string): number {
  const em = (family ? FONT_EM[family]?.[bold ? 1 : 0] : undefined) ?? (bold ? state.textBoldEm : state.textEm);
  const monoEm = (family ? MONO_ESTIMATE_EM[family] : undefined) ?? state.monoEm;
  let t = 0;
  for (const c of s) t += c.codePointAt(0)! >= 0x2100 || SPECIAL_FULL.has(c) ? 1.0 : mono && c in em ? monoEm : (em[c] ?? 0.57);
  return t;
}

const isAscii = (c: string | undefined): boolean => c !== undefined && c >= "!" && c <= "~";

/** TOKEN（[!-~]+| +|[\n\v]|.）で分けた (始まり, 終わり) の並び。t はコードポイントの並び。 */
function tokens(t: string[], a0: number, b0: number): [number, number][] {
  const out: [number, number][] = [];
  let i = a0;
  while (i < b0) {
    const c = t[i]!;
    let j = i + 1;
    if (isAscii(c)) while (j < b0 && isAscii(t[j])) j++;
    else if (c === " ") while (j < b0 && t[j] === " ") j++;
    out.push([i, j]);
    i = j;
  }
  return out;
}

const sumRange = (ws: number[], a: number, z: number): number => sum(ws.slice(a, z));

/** t[a0:b0] を、幅 cur まで埋まった行から幅 avail に流したときの [増えた行の数, 最終行の幅]。 */
export function flow(t: string[], ws: number[], avail: number, cur = 0.0, forced: Set<number> = new Set(), a0 = 0, b0: number | null = null): [number, number] {
  let n = 0;
  for (const [a, z] of tokens(t, a0, b0 ?? t.length)) {
    if (t[a] === "\n" || t[a] === "\v" || forced.has(a)) {
      n += 1;
      cur = 0.0;
      if (t[a] === "\n" || t[a] === "\v") continue;
    }
    const split = sumRange(ws, a, z) > avail + 1e-9;
    // 行より長い語も、描画と同じく次の行の頭に送ってから字で切る
    if (split && cur > 0 && !isSpace(t[a]!)) {
      n += 1;
      cur = 0.0;
    }
    const parts: [number, number][] = split ? Array.from({ length: z - a }, (_, i) => [a + i, a + i + 1]) : [[a, z]];
    for (const [k, e] of parts) {
      const w = sumRange(ws, k, e);
      if (cur + w > avail + 1e-9 && cur > 0) {
        n += 1;
        cur = isSpace(t[k]!) ? 0.0 : w;
      } else cur += w;
    }
  }
  return [n, cur];
}

export const NO_HEAD = "、。，．）」』】〕・ー!?！？：；ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々";
export const SHORT_NOUN = 2;
export const OPEN_BRACKET = "（「『【〔［〈《";
export const JA_CHAR = new RegExp(`[${JA}]`, "u");
const isJa = (c: string | undefined): boolean => c !== undefined && JA_CHAR.test(c);

/** 行 t の文節の切れ目。組む前に分けた行だけ（ほかは null で、Google の折り返しに任せる）。 */
export function phraseCuts(t: string): Set<number> | null {
  if (t.includes("\v") || t.includes("\n") || !JA_CHAR.test(t)) return null;
  if (state.collect !== null) {
    state.collect.add(t);
    return null;
  }
  return state.phrases.get(t) ?? null;
}

/** SHORT_AFTER_NO.match(t, k, end): k から始まる、かなか漢字の続きが 1〜SHORT_NOUN 字で終わるか。 */
function shortAfterNo(t: string[], k: number, end: number): boolean {
  let n = 0;
  while (k + n < end && isJa(t[k + n])) n++;
  return n >= 1 && n <= SHORT_NOUN;
}

const inRange = (c: string, lo: string, hi: string): boolean => lo <= c && c <= hi;

/** 段落 t（コードポイントの並び）を幅 avail に置くとき、組む側が \v を入れる位置の並び。ws は字ごとの幅、cuts は文節の切れ目。 */
export function autoBreaks(t: string[], ws: number[], avail: number, cuts: Set<number>): number[] {
  if (sum(ws) <= avail + 1e-9) return [];
  let half = 0;
  t.forEach((c, i) => {
    if (isJa(c) || inRange(c, "　", "〿") || inRange(c, "＀", "｠")) half = Math.max(half, ws[i]!);
  });
  const cap = avail - half / 2;
  const tail = (k: number) => chars(rstrip(t.slice(0, k).join(""))).slice(-1).join("");
  const pick = (keepNo: boolean): number[] => {
    const ok = new Set<number>();
    const slash = t.flatMap((c, k) => (c === "／" ? [k + 1] : []));
    const cs = [...new Set([...cuts, ...slash])].sort((a, b) => a - b);
    cs.forEach((k0, i) => {
      let k = k0;
      while (k < t.length && t[k] === " ") k++;
      const nxt = cs.slice(i + 1).find((c) => c > k) ?? t.length;
      const prev2 = t.slice(Math.max(k - 2, 0), k).join("");
      const prev3 = k >= 3 ? t[k - 3]! : "";
      if (
        k > 0 && k < t.length && !(NO_HEAD + OPEN_BRACKET).includes(t[k]!) && !OPEN_BRACKET.includes(t[k - 1]!) &&
        !(isAscii(t[k - 1]) && isAscii(t[k])) && !isDigitStr(tail(k)) && t[k - 1] !== "・" &&
        !(["この", "その", "あの", "どの"].includes(prev2) && !isJa(prev3 || " ")) &&
        !(keepNo && t[k - 1] === "の" && shortAfterNo(t, k, nxt))
      )
        ok.add(k);
    });
    let bounds = [0, ...[...ok].sort((a, b) => a - b), t.length];
    for (let i = 0; i + 1 < bounds.length; i++) {
      const a = bounds[i]!, b = bounds[i + 1]!;
      const mid: number[] = [];
      for (let k = a + 1; k < b; k++) if (!(NO_HEAD + OPEN_BRACKET + " ").includes(t[k]!)) mid.push(k);
      const seg = rstrip(t.slice(a, b).join(""));
      if (sumRange(ws, a, a + chars(seg).length) > cap) {
        const dots = mid.filter((k) => "・、".includes(t[k - 1]!));
        const pick2 = dots.length ? dots : mid.filter((k) => t[k - 1] === " " && !isDigitStr(tail(k)));
        for (const k of pick2) ok.add(k);
      }
    }
    bounds = [0, ...[...ok].sort((a, b) => a - b), t.length];
    const starts: number[] = [];
    let cur = 0.0, wrapped = -1;
    for (let i = 0; i + 1 < bounds.length; i++) {
      const a = bounds[i]!, b = bounds[i + 1]!;
      const w = sumRange(ws, a, b);
      const fit = sumRange(ws, a, a + chars(rstrip(t.slice(a, b).join(""))).length);
      if (fit > cap) {
        cur = flow(t, ws, avail, cur, new Set(), a, b)[1];
        wrapped = a;
      } else if (cur > 0 && cur + fit > cap) {
        starts.push(a);
        cur = w;
      } else cur += w;
    }
    if (starts.length && wrapped < starts[starts.length - 1]! && chars(t.slice(starts[starts.length - 1]!).join("").trim()).length <= 2) {
      const tailLen = chars(rstrip(t.join(""))).length;
      const lo = starts.length > 1 ? starts[starts.length - 2]! : 0, hi = starts[starts.length - 1]!;
      const c = Math.max(...[...ok].filter((k) => lo < k && k < hi), -Infinity);
      if (c !== -Infinity && sumRange(ws, c, tailLen) <= cap) starts[starts.length - 1] = c;
    }
    return starts;
  };
  const soft = pick(true), hard = pick(false);
  return flow(t, ws, avail, 0.0, new Set(soft))[0] <= flow(t, ws, avail, 0.0, new Set(hard))[0] ? soft : hard;
}

const isDigitStr = (s: string): boolean => s.length > 0 && [...s].every(isDigit);

/** t を手の改行（\n・\v）で分けた行ごとに、組む側が \v を入れる位置（t の中の位置）。 */
export function lineBreaks(t: string[], ws: number[], avail: number): number[] {
  const at: number[] = [];
  let i = 0;
  let q: string[] = [];
  const lines: string[][] = [];
  for (const c of t) {
    if (c === "\n" || c === "\v") {
      lines.push(q);
      q = [];
    } else q.push(c);
  }
  lines.push(q);
  for (const line of lines) {
    const cuts = phraseCuts(line.join(""));
    if (cuts) for (const k of autoBreaks(line, ws.slice(i, i + line.length), avail, cuts)) at.push(i + k);
    i += line.length + 1;
  }
  return at;
}

/** 1 段落を幅 avail（in）で折り返したときの [行数, 最終行の幅 em] の見込み。 */
export function wrapLines(s: string, avail: number, size: number, mono = false, bold = false, auto = true): [number, number] {
  const t = chars(s);
  const ws = t.map((c) => (emWidth(c, mono, bold) * size) / 72);
  const [n, cur] = flow(t, ws, Math.max(avail, 0.05), 0.0, auto && !mono ? new Set(lineBreaks(t, ws, avail)) : new Set());
  return [n + 1, (cur * 72) / size];
}

/** runs（[文字, pt, 太字] の並び）の 1 段落を幅 avail（in）で折り返した行数の見込み。 */
export function runLines(runs: [string, number, boolean][], avail: number, mono = false): number {
  const t = chars(runs.map(([c]) => c).join(""));
  const ws = runs.flatMap(([c, sz, b]) => chars(c).map((ch) => (emWidth(ch, mono, b) * sz) / 72));
  return flow(t, ws, avail, 0.0, mono ? new Set() : new Set(lineBreaks(t, ws, avail)))[0] + 1;
}

/** 幅 avail（in。文字の枠の内側）に size pt で置いたときの行数の見込み。 */
export function estLines(s: string, avail: number, size: number, mono = false, bold = false): number {
  let n = 0;
  for (const p of s.split("\n")) for (const q of p.split("\v")) n += wrapLines(q, avail, size, mono, bold)[0];
  return n;
}

export type Style = { bold?: boolean; size?: number; color?: string; link?: string | number | { page: string }; [k: string]: unknown };
export type Part = string | [string, Style];
export type Parts = string | Part[];

/** parts の段落ごとに、文節の切れ目の改行（\v）を入れた parts。 */
export function phraseParts(parts: Parts, avail: number, size = 11, bold = false, mono = false): Parts {
  if (mono) return parts;
  const list: Part[] = typeof parts === "string" ? [parts] : parts;
  const runs: [string, number, boolean][] = list.map((p) => (typeof p === "string" ? [p, size, bold] : [p[0], p[1].size ?? size, p[1].bold ?? bold]));
  const full = chars(runs.map(([c]) => c).join(""));
  const at = lineBreaks(full, runs.flatMap(([c, sz, b]) => chars(c).map((ch) => (emWidth(ch, false, b) * sz) / 72)), avail);
  if (!at.length) return parts;
  const out: Part[] = [];
  let i = 0;
  for (const p of list) {
    const [s, st] = typeof p === "string" ? [p, null] : p;
    const cs = chars(s);
    const ks = new Set(at.filter((k) => i <= k && k < i + cs.length).map((k) => k - i));
    const s2 = cs.map((c, j) => (ks.has(j) ? "\v" : "") + c).join("");
    out.push(st === null ? s2 : [s2, st]);
    i += cs.length;
  }
  return typeof parts === "string" ? (out[0] as string) : out;
}

/** 組む前に make を 1 回だけ改行を入れずに走らせて段落を集め、まだ分けていない段落を segment で分ける。 */
export async function phrasePrefetch(make: () => void, segment: (texts: string[]) => Promise<Map<string, Set<number>> | null>): Promise<boolean> {
  state.collect = new Set();
  let texts: Set<string>;
  try {
    make();
  } catch {
    // 止まる資料は、2 回目の make がそのまま止まる
  } finally {
    texts = state.collect!;
    state.collect = null;
  }
  const fresh = [...texts].filter((t) => !state.phrases.has(t)).sort();
  if (!fresh.length) return true;
  const got = await segment(fresh);
  for (const t of fresh) state.phrases.set(t, got?.get(t) ?? null);
  return got !== null;
}
