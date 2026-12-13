import { KumuError } from "@kumu/core/errors";
import type { Args } from "./args.ts";
import { downloadDictionary } from "./japanese/dictionary.ts";
import { out } from "./runtime.ts";

export async function dictCommand(a: Args) {
  if (a.pos.length !== 2 || a.pos[1] !== "download") throw new KumuError("日本語辞書の取得は kumu dict download");
  out(await downloadDictionary());
}
