// 丸め・和・文字の数え方を決まった振る舞いにする小さな部品。

/** 2 進の値を正確な 10 進にして、偶数への丸め（round-half-even / banker's rounding）で丸める。 */
export function roundHalfEven(x: number, n = 0): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const neg = x < 0;
  const [m, e] = decompose(Math.abs(x)); // |x| = m * 2^e（m は整数）
  const ten = 10n ** BigInt(Math.abs(n));
  // |x| * 10^n = num / den
  let num = m, den = 1n;
  if (e >= 0) num <<= BigInt(e);
  else den <<= BigInt(-e);
  if (n >= 0) num *= ten;
  else den *= ten;
  let q = num / den;
  const r2 = (num % den) * 2n;
  if (r2 > den || (r2 === den && q % 2n === 1n)) q += 1n;
  const s = n > 0 ? `${q}e-${n}` : n < 0 ? `${q}e${-n}` : `${q}`;
  const v = Number(s);
  return neg ? -v : v;
}

function decompose(x: number): [bigint, number] {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0), lo = buf.getUint32(4);
  const exp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (exp === 0) return [mant, -1074];
  mant |= 1n << 52n;
  return [mant, exp - 1075];
}

/** 文字列をコードポイントの並びにする（サロゲートペアを壊さない）。 */
export const codePoints = (s: string): string[] => Array.from(s);

/** 空白文字（U+FEFF を含めない）。 */
const PY_SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0  -     　";
const SPACE = new RegExp(`^[${PY_SPACE}]$`, "u");
const TRAILING_SPACE = new RegExp(`[${PY_SPACE}]+$`, "u");
const EDGE_SPACE = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "gu");
export const isSpace = (c: string): boolean => SPACE.test(c);

/** 10 進の数字と、上付き・下付き・丸数字など Numeric_Type=Digit の 1 字か。 */
export const isDigit = (c: string): boolean =>
  /^[\p{Nd}²³¹⁰⁴-⁹₀-₉①-⑨⑴-⑼⒈-⒐⓪⓵-⓽⓿❶-❾➀-➈➊-➒]$/u.test(c);

/** 末尾の空白を外す。 */
export const rstrip = (s: string): string => s.replace(TRAILING_SPACE, "");

/** 前後の空白を外す。 */
export const strip = (s: string): string => s.replace(EDGE_SPACE, "");

/** 先頭から順に足す。 */
export const sum = (xs: Iterable<number>): number => {
  let t = 0;
  for (const x of xs) t += x;
  return t;
};

/** 誤差のない和（Shewchuk のアルゴリズム）。 */
export function fsum(xs: Iterable<number>): number {
  const partials: number[] = [];
  for (let x of xs) {
    let i = 0;
    for (let y of partials) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const hi = x + y;
      const lo = y - (hi - x);
      if (lo) partials[i++] = lo;
      x = hi;
    }
    partials.length = i;
    partials.push(x);
  }
  let n = partials.length;
  if (!n) return 0;
  let hi = partials[--n]!, lo = 0;
  while (n > 0) {
    const x = hi, y = partials[--n]!;
    hi = x + y;
    const yr = hi - x;
    lo = y - yr;
    if (lo) break;
  }
  if (n > 0 && ((lo < 0 && partials[n - 1]! < 0) || (lo > 0 && partials[n - 1]! > 0))) {
    const y = lo * 2, x = hi + y, yr = x - hi;
    if (y === yr) hi = x;
  }
  return hi;
}
