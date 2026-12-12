// 棒グラフの目盛りと数字の書き方（浮動小数の誤差を字に出さない）。値は c × 10^e（c は bigint）で、正確に持つ。

export type Dec = { c: bigint; e: number };

/** Decimal(str(x))。x の最短の 10 進（repr と同じ桁）。 */
export function dec(x: number): Dec {
  if (Number.isInteger(x) && Math.abs(x) < 1e21) return { c: BigInt(x), e: 0 };
  const [m, ex] = x.toExponential().split("e") as [string, string];
  const digits = m.replace(".", "");
  const frac = (m.split(".")[1] ?? "").length;
  return { c: BigInt(digits), e: Number(ex) - frac };
}

const p10 = (n: number): bigint => 10n ** BigInt(n);

/** normalize() のあとの指数（末尾の 0 を外す。0 は 0）。 */
export function normExp(d: Dec): number {
  if (d.c === 0n) return 0;
  let { c, e } = d;
  while (c % 10n === 0n) (c /= 10n), e++;
  return e;
}

/** d の小数の桁（Decimal(str(v)).normalize().as_tuple().exponent の負、0 まで）。 */
export const places = (x: number): number => Math.max(0, -normExp(dec(x)));

/** 2 つを同じ指数にした整数の組。 */
function align(a: Dec, b: Dec): [bigint, bigint] {
  const k = Math.min(a.e, b.e);
  return [a.c * p10(a.e - k), b.c * p10(b.e - k)];
}

const adjusted = (d: Dec): number => d.e + (d.c < 0n ? -d.c : d.c).toString().length - 1;

/** 整数部を 3 桁ごとに , で区切る。 */
export const group = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** f"{d:,f}"（normalize したもの。末尾の 0 のない、正確な 10 進）。 */
export function decStr(d: Dec): string {
  const neg = d.c < 0n;
  let c = neg ? -d.c : d.c;
  let e = d.e;
  if (c === 0n) return "0";
  while (c % 10n === 0n) (c /= 10n), e++;
  let s: string;
  if (e >= 0) s = group((c * p10(e)).toString());
  else {
    const t = c.toString().padStart(-e + 1, "0");
    s = group(t.slice(0, e)) + "." + t.slice(e);
  }
  return (neg ? "-" : "") + s;
}

/** f"{Decimal(str(x)):,.{n}f}"（偶数への丸め）。 */
export function decFixed(x: number, n: number): string {
  const d = dec(x);
  const neg = d.c < 0n;
  let c = neg ? -d.c : d.c;
  const shift = d.e + n; // c × 10^shift が 10^-n を単位にした数
  if (shift >= 0) c *= p10(shift);
  else {
    const den = p10(-shift);
    let q = c / den;
    const r2 = (c % den) * 2n;
    if (r2 > den || (r2 === den && q % 2n === 1n)) q += 1n;
    c = q;
  }
  const t = c.toString().padStart(n + 1, "0");
  const s = n ? group(t.slice(0, -n)) + "." + t.slice(-n) : group(t);
  return (neg ? "-" : "") + s;
}

/** ElementLayout.bar_ticks: 目盛りの (数, 書く文字) の並び。 */
export function barTicks(top: number, over = false): [number, string][] {
  const t = dec(top);
  const a = adjusted({ c: t.c * 2n, e: t.e - 1 }); // (t / 5).adjusted()
  const steps: Dec[] = [1n, 2n, 5n, 10n].map((m) => ({ c: m, e: a }));
  const le = (s: Dec, n: number): boolean => {
    const [x, y] = align(t, s);
    return x <= y * BigInt(n);
  };
  const divides = (s: Dec): boolean => {
    const [x, y] = align(t, s);
    return x % y === 0n;
  };
  let step: Dec | undefined;
  if (!over) for (const n of [5, 10]) for (const s of steps) if (!step && le(s, n) && divides(s)) step = s;
  step ??= steps.find((s) => le(s, 5));
  if (!step) throw new Error("StopIteration");
  const [x, y] = align(t, step);
  const n = Number(over ? (x + y - 1n) / y : x / y);
  const out: [number, string][] = [];
  for (let i = 0; i <= n; i++) {
    const v: Dec = { c: BigInt(i) * step.c, e: step.e };
    out.push([Number(`${v.c}e${v.e}`), decStr(v)]);
  }
  return out;
}

/** 3 桁ごとに , で区切った数。 */
export function commaNum(v: number): string {
  const s = String(v);
  if (/e/.test(s)) return s;
  const [i, f] = s.split(".") as [string, string | undefined];
  const neg = i.startsWith("-");
  return (neg ? "-" : "") + group(neg ? i.slice(1) : i) + (f !== undefined ? "." + f : "");
}
