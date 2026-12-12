// code（コードと端末の画面）。
import { sum } from "@kumu/core/py";
import { SHAPES, TERM_BAR, TERM_GAP } from "../../layout/constants.ts";
import { estLines } from "@kumu/core/text";
import { has } from "@kumu/elements/spec/schema";
import type { ElementLayout } from "../element-layout.ts";
import type { ElementOf } from "@kumu/elements/spec/types";

export function measureCode(sp: ElementLayout, e: ElementOf<"code">, w: number): number {
  const size = e.fontSize ?? 11;
  const lines = (e.code as string).split("\n");
  const term = has(e, "title") ? TERM_BAR + (lines.slice(1).filter((ln) => ln.startsWith("$ ")).length * TERM_GAP) / 72 : 0;
  return (sum(lines.map((ln) => estLines(ln, w - 0.4, size, true, false, sp.metrics))) * size * 1.2 * 1.1) / 72 + 0.28 + term;
}

export function placeCode(sp: ElementLayout, e: ElementOf<"code">, x: number, y: number, w: number, h: number, loc: string): void {
  return sp.emit("code", loc, e, { x, y, w, h, lines: e.code.split("\n"), hot: (e.highlightLines ?? []).map((n: number) => n - 1), size: e.fontSize ?? 11, ...(has(e, "title") ? { title: e.title } : {}), ...(has(e, "shape") ? { kind: SHAPES[e.shape!] } : {}) });
}
