import { ON_FILL } from "@kumu/elements/palette";
import { has, MARK_KEYS, type Obj } from "@kumu/elements/spec/schema";

// 印があると項目をひと続きの本文として組む。itemPitch が効くのは項目ごとに文字枠を作る場合だけ。
export function cardBodyMode(card: Obj): "marked" | "plainItems" | "inline" {
  if (MARK_KEYS.some((key) => has(card, key)) || has(ON_FILL, card.backgroundColor)) return "marked";
  return has(card, "itemPitch") ? "plainItems" : "inline";
}
