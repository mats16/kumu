import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonJson } from "@kumu/core/json";
import type { Dict } from "@kumu/elements/theme";

const sha256 = (b: string | Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** 本体のハッシュ計算から独立して比較するため、テスト用の正規化（ページ内出現順 #0, #1, … ID・画像 SHA-256・リンク正規化・配列順保持の canonJson）を行う。 */
export function normalizeRequestsByPage(
  slides: readonly string[],
  pageRequests: Readonly<Record<string, readonly Dict[]>>,
  images: readonly string[],
  pageNames: Readonly<Record<string, string>>,
): { readonly canonical: Readonly<Record<string, string>>; readonly hashes: Readonly<Record<string, string>> } {
  const names: Record<string, string> = {};
  for (const [n, sid] of Object.entries(pageNames)) names[sid] = n;
  const imgSha: Record<string, string> = {};
  const hashImg = (u: string): string => {
    const m = /^@IMG(\d+)$/.exec(u);
    if (!m) return u;
    const f = images[Number(m[1])]!;
    return (imgSha[f] ??= `@IMG:${sha256(readFileSync(f))}`);
  };

  const links: Record<string, Set<string>> = Object.fromEntries(slides.map((s) => [s, new Set<string>()]));
  const rawCanonical: Record<string, string> = {};
  const rawHash: Record<string, string> = {};

  for (const s of slides) {
    const seen = new Map<string, string>();
    const norm = (x: unknown): unknown => {
      if (Array.isArray(x)) return x.map(norm);
      if (x && typeof x === "object") {
        const o = x as Dict;
        const out: Dict = {};
        for (const [k, v] of Object.entries(o)) {
          if (k === "pageObjectId" && Object.hasOwn(o, "pageObjectId") && Object.keys(o).length === 1 && typeof v === "string") {
            links[s]!.add(v);
            out[k] = `@LINK:${v}`;
          } else if (typeof v === "string" && (k === "objectId" || k.endsWith("ObjectId"))) {
            const base = v.endsWith("_n") ? v.slice(0, -2) : v;
            const suf = v.endsWith("_n") ? "_n" : "";
            if (!seen.has(base)) seen.set(base, `#${seen.size}`);
            out[k] = `${seen.get(base)}${suf}`;
          } else if ((k === "url" || k === "sourceUrl" || k === "contentUrl") && typeof v === "string") {
            out[k] = hashImg(v);
          } else if (k === "childrenObjectIds" || k === "pageElementObjectIds") {
            out[k] = (v as string[]).map((id) => {
              if (!seen.has(id)) seen.set(id, `#${seen.size}`);
              return seen.get(id);
            });
          } else {
            out[k] = norm(v);
          }
        }
        return out;
      }
      return x;
    };
    const canon = canonJson(norm(pageRequests[s] ?? []));
    rawCanonical[s] = canon;
    rawHash[s] = sha256(canon).slice(0, 16);
  }

  const canonical: Record<string, string> = {};
  const hashes: Record<string, string> = {};
  for (const s of slides) {
    const resolved = rawCanonical[s]!.replace(/"@LINK:([^"]+)"/g, (_, t: string) =>
      JSON.stringify(`@LINK:${rawHash[t] ?? t}${t in names ? `:${names[t]}` : ""}`));
    canonical[s] = resolved;
    hashes[s] = sha256(resolved).slice(0, 16);
  }
  return { canonical, hashes };
}
