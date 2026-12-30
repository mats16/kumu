// 元の内容・要素型・接続関係を固定し、表示設定だけを変える自動比較案。
// 構成の組み替えは、意味を判断できる Agent が明示的な候補として渡す。
import { deepEqual } from "@kumu/core/fs";

export type ElementVariant = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly value: Record<string, unknown>;
};

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => v !== null && typeof v === "object" && !Array.isArray(v);
const DISPLAY_KEYS = ["backgroundColor", "borderColor", "color", "accentBar", "shape", "align", "columns", "itemRatios", "gap", "borders", "zebra", "ticks", "horizontal"] as const;
type DisplayPatch = Partial<Record<typeof DISPLAY_KEYS[number], unknown>>;

/** 内容を別のフィールドへ移さず、許可した表示キー以外は原文の値をそのまま保つ。 */
function restyle(source: Dict, patch: DisplayPatch): Dict {
  const next = { ...source };
  for (const key of DISPLAY_KEYS) {
    if (!Object.hasOwn(patch, key)) continue;
    if (patch[key] === undefined) delete next[key];
    else next[key] = patch[key];
  }
  if (patch.accentBar && source.shape === "pill") next.shape = "rectangle";
  return next;
}

function surfacePatches(source: Dict): { id: string; label: string; description: string; patch: DisplayPatch }[] {
  const out = [];
  if (source.backgroundColor !== "PANEL") out.push({ id: "panel", label: "Use a light background (PANEL)", description: "Group content on a light background without borders", patch: { backgroundColor: "PANEL", borderColor: undefined, color: undefined, accentBar: undefined } });
  if (source.type === "card" && !source.accentBar) out.push({ id: "accent-bar", label: "Add a left accent bar", description: "Add an ACCENT bar to the left edge of a card", patch: { accentBar: { side: "left", color: "ACCENT" } } });
  if (source.backgroundColor !== "INVERSE" && source.itemPitch === undefined) out.push({ id: "inverse", label: "Use a dark background (INVERSE)", description: "Highlight the main point with reversed colors", patch: { backgroundColor: "INVERSE", borderColor: undefined, color: undefined, accentBar: undefined } });
  return out;
}

/** 自動案は表示キーの変更だけ。内容の解釈や型を跨ぐ再構成は行わない。 */
export function generateVariants(element: unknown, maxCount = 6): ElementVariant[] {
  if (!isDict(element) || typeof element.type !== "string" || maxCount < 1) return [];
  const raw: ElementVariant[] = [];
  const add = (id: string, label: string, description: string, patch: DisplayPatch): void => {
    raw.push({ id, label, description, value: restyle(element, patch) });
  };
  switch (element.type) {
    case "card":
    case "stat":
      for (const { id, label, description, patch } of surfacePatches(element)) add(id, label, description, patch);
      if (element.type === "stat") add("align", "Change number alignment", "Center or left-align the number and description", { align: element.align === "center" ? "left" : "center" });
      break;
    case "text":
      add("panel", "Use a light panel (PANEL)", "Group text on a light background", { backgroundColor: "PANEL" });
      add("align", "Change text alignment", "Center or left-align the body text", { align: element.align === "center" ? "left" : "center" });
      break;
    case "table":
      add("borders", "Toggle table borders", "Switch between a full grid and horizontal lines", { borders: element.borders === "grid" ? "rows" : "grid" });
      add("zebra", "Toggle row striping", "Turn alternating row backgrounds on or off", { zebra: !(element.zebra ?? true) });
      break;
    case "list":
      add("mark-shape", "Change number shape", "Switch between circles and rounded rectangles", { shape: element.shape === "round-rectangle" ? "ellipse" : "round-rectangle" });
      add("gap", "Change item spacing", "Increase or decrease the space between items", { gap: Number(element.gap ?? 0.16) < 0.24 ? 0.28 : 0.16 });
      break;
    case "row":
    case "grid":
    case "stack": {
      const items = element.items;
      if (!Array.isArray(items) || !items.length) break;
      if (items.every((item) => isDict(item) && (item.type === "card" || item.type === "stat"))) {
        const first = items[0] as Dict;
        for (const { id, label, description, patch } of surfacePatches(first)) {
          if (id === "accent-bar" && !items.every((item) => (item as Dict).type === "card")) continue;
          if (id === "inverse" && items.some((item) => (item as Dict).itemPitch !== undefined)) continue;
          raw.push({ id, label, description, value: { ...element, items: items.map((item) => restyle(item as Dict, patch)) } });
        }
      }
      if (element.type === "row" && items.length === 2) {
        add("ratio-2-1", "Widen the left column (2:1)", "Give the left column twice as much width", { itemRatios: [2, 1] });
        add("ratio-1-2", "Widen the right column (1:2)", "Give the right column twice as much width", { itemRatios: [1, 2] });
      }
      if (element.type === "grid" && items.length >= 2) {
        const columns = Number(element.columns) === 2 && items.length >= 3 ? 3 : 2;
        add("columns", "Change column count", `Arrange the same elements in ${columns} columns`, { columns });
      }
      add("gap", "Change element spacing", "Increase or decrease gaps between elements", { gap: Number(element.gap ?? 0.2) < 0.3 ? 0.36 : 0.2 });
      break;
    }
    case "bars":
      if (!element.series && !element.lineChart) add("orientation", "Change bar orientation", "Switch between horizontal and vertical bars", { horizontal: !element.horizontal });
      add("ticks", "Toggle axis ticks", "Show or hide axis ticks alongside bar values", { ticks: !element.ticks });
      break;
    case "image":
      add("border", "Toggle image border", "Show or hide a light border around the image", { borderColor: element.borderColor ? undefined : "RULE" });
      break;
  }
  const out: ElementVariant[] = [];
  for (const v of raw) {
    if (deepEqual(v.value, element) || out.some((prev) => deepEqual(prev.value, v.value))) continue;
    out.push(v);
    if (out.length >= maxCount) break;
  }
  return out;
}
