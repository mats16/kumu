import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { iconsVerifiedPath } from "@kumu/core/home";
import type { GoogleClient } from "@kumu/google";
import type { Req } from "../presentation/deck.ts";

/** slides-image-026。エンコード済み要求の画像 URL（Iconify・URL 画像・背景）を、Google に渡す前に 1 回ずつ読んでおく。
 * 初めて描く SVG は wsrv.nl が数秒かかり、Slides API が待ちきれずに createImage を断る（2026-11-19）。読めなくても組む。get はテストが差し替える。 */
export async function warm(requests: readonly Req[], get: ((u: string) => Promise<unknown>) | undefined, client: GoogleClient): Promise<string[]> {
  const fetchOne = async (u: string) => {
    try {
      const r = await client.fetch(u, { headers: { "User-Agent": "kumu" }, timeout: 30, signal: AbortSignal.timeout(30_000) });
      await r.arrayBuffer();
    } catch { /* 読めなくても組む（Google が読めれば通る） */ }
  };
  const urls = [...new Set(requests.flatMap((r) => {
    const url = r.createImage?.url ?? r.replaceImage?.url ?? r.updatePageProperties?.pageProperties?.pageBackgroundFill?.stretchedPictureFill?.contentUrl;
    return typeof url === "string" && url.startsWith("https://wsrv.nl/?") ? [url] : [];
  }))].sort();
  const f = get ?? fetchOne;
  for (let i = 0; i < urls.length; i += 8) await Promise.all(urls.slice(i, i + 8).map((u) => f(u).catch(() => undefined))); // 8 本ずつ
  return urls;
}

export class MissingIconError extends KumuError {
  readonly icon: string;
  constructor(icon: string) {
    super(`Icon not found: ${icon}. Look up its name at https://icon-sets.iconify.design/`);
    this.icon = icon;
  }
}

/** [slides-component-004] Iconify のアイコンの名前があるかを、名前ごとに 1 回だけ HEADING で確かめる（間違いは、組むときに Slides API の「画像を取れない」としか出ない）。
 * 404 なら止める。ほかの失敗（回線・5xx）は警告だけにして組む（Slides API が取れなければ、そこで止まる）。 */
export async function checkIcons(names: Iterable<string>, checked: ReadonlySet<string> | undefined, client: GoogleClient, iconsCacheFile = iconsVerifiedPath()): Promise<Set<string>> {
  const unique = new Set(names);
  let ok: Set<string>;
  try {
    ok = new Set(readFileSync(iconsCacheFile, "utf8").split(/\s+/));
  } catch {
    ok = new Set();
  }
  const todo = [...unique].filter((n) => !ok.has(n) && !checked?.has(n)).sort();
  const one = async (name: string) => {
    let status: number | string;
    try {
      status = (await client.fetch("https://api.iconify.design/" + name.replace(":", "/") + ".svg", { method: "HEAD", headers: { "User-Agent": "kumu" }, timeout: 15, signal: AbortSignal.timeout(15_000) })).status; // 既定の User-Agent は 403
    } catch (e) {
      status = (e as Error).message;
    }
    if (status === 404) throw new MissingIconError(name);
    if (typeof status === "number" && status < 400) {
      try {
        mkdirSync(dirname(iconsCacheFile), { recursive: true });
        appendFileSync(iconsCacheFile, name + "\n");
      } catch { /* 書けなければ、次の回も問い合わせるだけ */ }
    } else client.err(`Warning: could not verify icon name ${name} (${status}). The build will stop if the Slides API cannot fetch it`);
  };
  for (let i = 0; i < todo.length; i += 8) await Promise.all(todo.slice(i, i + 8).map(one)); // 8 本ずつ
  return unique;
}
