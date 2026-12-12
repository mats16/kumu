import { roundHalfEven } from "@kumu/core/py";
import type { Dict } from "@kumu/elements/theme";

type Dim = { magnitude?: number; unit?: string };
export const magnitudeEmu = (d: Dim): number => (d.magnitude ?? 0) * (d.unit === "PT" ? 12700 : 1);

/** グループをほどき、[要素, [x, y, w, h]] を重なりの順に返す（EMU）。グループの変形は縮尺と移動だけを合成する。 */
export function* flattenElements(els: any[], g: [number, number, number, number] = [1, 1, 0, 0]): Generator<[any, number[]]> {
  for (const e of els) {
    const t = e.transform ?? {};
    const one = Object.keys(t).length ? 0 : 1; // API の JSON は 0 の値を省く（横の線は scaleY、縦の線は scaleX がない）
    const sx = (t.scaleX ?? one) * g[0], sy = (t.scaleY ?? one) * g[1];
    const tx = g[0] * (t.translateX ?? 0) + g[2], ty = g[1] * (t.translateY ?? 0) + g[3];
    if ("elementGroup" in e) {
      yield* flattenElements(e.elementGroup.children ?? [], [sx, sy, tx, ty]);
      continue;
    }
    const w = magnitudeEmu(e.size?.width ?? {}) * sx, h = magnitudeEmu(e.size?.height ?? {}) * sy;
    yield [e, [Math.min(tx, tx + w), Math.min(ty, ty + h), Math.abs(w), Math.abs(h)]];
  }
}

export type Para = [Record<string, unknown>, [string, Record<string, unknown>][]];

/** 段落ごとに [段落の書式, [[文字, 書式], …]] を返す。段落の中の改行（\v）は文字に残す。箇条書きの段落は書式に bullet: true を足す。 */
export function readParagraphs(text: any): Para[] {
  const out: Para[] = [];
  for (const te of text?.textElements ?? []) {
    if ("paragraphMarker" in te) out.push([{ ...(te.paragraphMarker.style ?? {}), ...("bullet" in te.paragraphMarker ? { bullet: true } : {}) }, []]);
    else if ("textRun" in te && out.length) out[out.length - 1]![1].push([te.textRun.content.replaceAll("\n", ""), te.textRun.style ?? {}]);
  }
  return out;
}

/** 段落の文字。段落の中の改行（\v）は、英数字の語と語の間なら空白にし、ほかは詰める（文節の切れ目に入れる改行で、和文に空白を入れない）。 */
export const paragraphText = (para: Para): string => para[1].map(([c]) => c).join("").replace(/(?<=[!-~])\v(?=[!-~])/g, " ").replaceAll("\v", "");

const hex2 = (v: number) => roundHalfEven(v).toString(16).toUpperCase().padStart(2, "0");
const truthy = (o: unknown) => !!o && (typeof o !== "object" || Object.keys(o).length > 0); // 空の dict は偽

/** OpaqueColor（テーマの色か RGB）を 6 桁にする。テーマの色はマスターの配色で引く。 */
export function colorHex(c: Dict | null | undefined, scheme: Record<string, string>): string | null {
  if (!truthy(c)) return null;
  c = c!.opaqueColor ?? c;
  if (Object.hasOwn(c!, "themeColor")) return scheme[c!.themeColor] ?? null;
  if (!Object.hasOwn(c!, "rgbColor")) return null;
  return ["red", "green", "blue"].map((k) => hex2((c!.rgbColor[k] ?? 0) * 255)).join("");
}

/** 塗り（shapeBackgroundFill・pageBackgroundFill・tableCellBackgroundFill）。透明と継承は null。 */
export function solid(fill: Dict | null | undefined, scheme: Record<string, string>): string | null {
  if (["NOT_RENDERED", "INHERIT"].includes((fill ?? {}).propertyState)) return null; // 塗らない枠にも、API は既定の色を返す
  const sf = (fill ?? {}).solidFill;
  return truthy(sf) && (sf.alpha ?? 1) > 0 ? colorHex(sf.color, scheme) : null;
}

/** 要素の [文字, 地の色] の並び。図形は 1 つ、表はセルごと（行の順）。地の色は塗りがなければ null。 */
export function cells(e: Dict, scheme: Record<string, string> = {}): [Dict | undefined, string | null][] {
  if (Object.hasOwn(e, "shape")) return [[e.shape.text, solid(e.shape.shapeProperties?.shapeBackgroundFill, scheme)]];
  return (e.table?.tableRows ?? []).flatMap((row: Dict) => (row.tableCells ?? []).map((c: Dict) => [c.text, solid(c.tableCellProperties?.tableCellBackgroundFill, scheme)]));
}
