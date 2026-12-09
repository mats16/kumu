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
  return next;
}

function surfacePatches(source: Dict): { id: string; label: string; description: string; patch: DisplayPatch }[] {
  const out = [];
  if (source.backgroundColor !== "PANEL") out.push({ id: "panel", label: "淡い面 (PANEL) にする", description: "枠線を外した淡い面でまとめる", patch: { backgroundColor: "PANEL", borderColor: undefined, color: undefined, accentBar: undefined } });
  if (source.type === "card" && !source.accentBar) out.push({ id: "accent-bar", label: "左アクセント帯を付ける", description: "四角カードの左に ACCENT 帯を付ける", patch: { shape: "rectangle", accentBar: { side: "left", color: "ACCENT" } } });
  if (source.backgroundColor !== "INVERSE" && source.itemPitch === undefined) out.push({ id: "inverse", label: "濃い地 (INVERSE) で強調", description: "反転色の面で主役を示す", patch: { backgroundColor: "INVERSE", borderColor: undefined, color: undefined, accentBar: undefined } });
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
      if (element.type === "stat") add("align", "数値の揃えを変える", "数値と説明を中央または左端に揃える", { align: element.align === "center" ? "left" : "center" });
      break;
    case "text":
      add("panel", "淡い面 (PANEL) で囲む", "文章のまとまりを淡い背景で示す", { backgroundColor: "PANEL" });
      add("align", "文章の揃えを変える", "本文を中央または左端に揃える", { align: element.align === "center" ? "left" : "center" });
      break;
    case "table":
      add("borders", "罫線を切り替える", "格子と横罫線を切り替える", { borders: element.borders === "grid" ? "rows" : "grid" });
      add("zebra", "行の縞模様を切り替える", "行の背景の交互の塗りを切り替える", { zebra: !(element.zebra ?? true) });
      break;
    case "list":
      add("mark-shape", "番号の輪郭を変える", "番号の丸型と角丸四角を切り替える", { shape: element.shape === "round-rectangle" ? "ellipse" : "round-rectangle" });
      add("gap", "項目の間隔を変える", "項目をゆったり並べるか、間隔を詰める", { gap: Number(element.gap ?? 0.16) < 0.24 ? 0.28 : 0.16 });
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
        add("ratio-2-1", "左を広く (2:1)", "左カラムを主役にした比率にする", { itemRatios: [2, 1] });
        add("ratio-1-2", "右を広く (1:2)", "右カラムを主役にした比率にする", { itemRatios: [1, 2] });
      }
      if (element.type === "grid" && items.length >= 2) {
        const columns = Number(element.columns) === 2 && items.length >= 3 ? 3 : 2;
        add("columns", "列数を変える", `${columns} 列で同じ要素を並べる`, { columns });
      }
      add("gap", "要素の間隔を変える", "余白を広げるか、間隔を詰める", { gap: Number(element.gap ?? 0.2) < 0.3 ? 0.36 : 0.2 });
      break;
    }
    case "bars":
      if (!element.series && !element.lineChart) add("orientation", "棒グラフの向きを変える", "横棒と縦棒を切り替える", { horizontal: !element.horizontal });
      add("ticks", "目盛りを切り替える", "棒の値に加えて軸の目盛りを出すかを選ぶ", { ticks: !element.ticks });
      break;
    case "image":
      add("border", "画像の枠線を切り替える", "画像の周りの淡い枠線を切り替える", { borderColor: element.borderColor ? undefined : "RULE" });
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
