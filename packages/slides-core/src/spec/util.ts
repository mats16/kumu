// spec の部品が共有する小さな補助（page.ts と elements/ の両方から読む）。
import { roundHalfEven } from "@kumu/core/py";
import { showValue } from "@kumu/core/schema";
import type { Parts } from "@kumu/core/text";
import { isDict } from "./schema.ts";

export const show = showValue;
export const showText = (v: unknown): string => (typeof v === "string" ? v : showValue(v));
export const fixed = (x: number, n = 2): string => (Number.isFinite(x) ? roundHalfEven(x, n).toFixed(n) : String(x));
/** 値があるか（空の並び・dict・文字列、0、null は偽）。 */
export const truth = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : isDict(v) ? Object.keys(v).length > 0 : Boolean(v));
export const nonEmpty = (p: Parts | null | undefined): boolean => p !== null && p !== undefined && p.length > 0;
/** 横の線の札の置き場所（値は何でも調べられる） */
export const TB: readonly unknown[] = ["top", "bottom"];
export const minBy = <T,>(xs: T[], key: (x: T) => number): T => xs.reduce((a, b) => (key(b) < key(a) ? b : a));
export const pairs = <T,>(xs: T[]): [T, T][] => xs.slice(1).map((q, i) => [xs[i]!, q]);
