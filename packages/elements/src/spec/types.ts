import type { BuiltinElement } from "../composer.ts";
import type { SpecEl } from "./schema.ts";

/** check を通った部品 K。card・bars の items は cardItems・barsItems が、code の src・json は resolveCodeSource が中の形に直してある。flow が作る矢印は、解いた両端（_ends）と折れ点（_path）を持つ */
type Internal<K extends keyof SpecEl> =
  K extends "card" ? Omit<BuiltinElement<"card">, "items"> & { items?: [string, string][] }
  : K extends "bars" ? Omit<BuiltinElement<"bars">, "items"> & { items: [string, number | number[]][]; highlight?: number[]; tentative?: (number | [number, number])[] }
  : K extends "code" ? BuiltinElement<"code"> & { code: string }
  : K extends "arrow" ? BuiltinElement<"arrow"> & { _ends?: [string, string | null][]; _path?: (readonly [number, number])[] }
  : K extends "row" | "stack" | "grid" | "frame" | "group" ? Omit<BuiltinElement<K>, "items"> & Children
  : BuiltinElement<K>;
interface Children { items: SpecElement[] }
export type SpecElement = { [K in keyof SpecEl]: Internal<K> }[keyof SpecEl];
export type ElementOf<K extends keyof SpecEl> = Extract<SpecElement, { type: K }>;
