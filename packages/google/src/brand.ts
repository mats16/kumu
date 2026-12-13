// Google 出力前のブランド検査（仮の著作権表示のまま書き出さない）。
import { defaultCopyright } from "@kumu/core/copyright";
import { KumuError } from "@kumu/core/errors";

export const PLACEHOLDER_COPYRIGHT = defaultCopyright("Example, Inc.");

/** 著作権表示がなければ止める（仮の値のままの資料を出さない）。 */
export function needBrand(copyright: string): void {
  if (["", PLACEHOLDER_COPYRIGHT].includes(copyright.trim()))
    throw new KumuError('著作権表示（copyright）を渡してから組む（例: "© 2026 Acme, Inc. All rights reserved."）。渡さないと全ページの左下が仮の表示になる');
}
