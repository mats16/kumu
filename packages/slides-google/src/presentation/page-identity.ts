import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonJson } from "@kumu/core/json";
import type { BuildInput, Req } from "./deck.ts";

export const PAGE_KEY = /k([0-9a-f]{8})h[0-9a-f]{16}$/; // JSON のページのファイル名の印（pageKey）。中身のハッシュの前に入れる

/** JSON のページのファイル名 name の印（8 けた）。並べ替えても中身が変わっても、前に組んだ同じページのスライドを探せる（ファイルを選んで組むとき）。 */
export const pageKey = (name: string): string => createHash("sha1").update(name, "utf8").digest("hex").slice(0, 8);

export const PAGE_HASH = /h([0-9a-f]{16})$/; // build がページの ID の末尾に付ける、中身のハッシュ
const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");

/** 要求をページに振り分け、ページごとのハッシュとリンク先を求める。build が、変わったページだけを作り直すのに使う。
 * ハッシュは、そのページの要求を、組むたびに変わる ID を出てくる順の番号に、手元の画像を中身のハッシュにして、キーを並べた JSON（canonJson）で取る。
 * ページへのリンクは、リンク先のハッシュとファイル名の印にする（リンク先が変われば、リンク元も変わる。同じ中身のページのどれへのリンクかも分ける）。
 * ノートは入れない（ノートだけ変わったページは、build が残してノートを書き換える）。 */
export function indexPageRequests(deck: BuildInput, reqs: Req[]) {
  const own: Record<string, string> = {}, owner: string[] = [], per: Record<string, Req[]> = {}, links: Record<string, Set<string>> = {};
  for (const r of reqs) {
    const ks = Object.keys(r);
    if (ks.length !== 1) throw new Error(`Expected exactly one request key: ${ks.join(",")}`);
    const k = ks[0]!, v = r[k];
    const o: string = v.objectId ?? v.groupObjectId ?? v.imageObjectId ?? v.pageElementObjectIds?.[0];
    let pg: string;
    if (k === "createSlide") pg = own[o] = own[o + "_n"] = o;
    else if ("elementProperties" in v) pg = own[o] = v.elementProperties.pageObjectId;
    else if (k === "groupObjects") pg = own[o] = own[v.childrenObjectIds[0]]!;
    else pg = own[o]!;
    if (k === "updatePageElementsZOrder" && v.pageElementObjectIds.some((x: string) => own[x] !== pg)) // Deck は 1 ページの中でしか送らない
      throw new Error(`Cannot change the stacking order of elements across two pages: ${v.pageElementObjectIds.join(",")}`);
    if (pg === undefined) throw new Error(`No page owns this request: ${o}`);
    owner.push(pg);
    (per[pg] ??= []).push(r);
    const t = v.style?.link?.pageObjectId;
    if (t) {
      if (!deck.slides.includes(t)) throw new Error(`Link to a page outside the deck: ${t}`);
      (links[pg] ??= new Set()).add(t);
    }
  }
  const files: Record<string, string> = {};
  const image = (n: string) => { // 同じパスのまま中身を替えても作り直す
    const f = deck.images[Number(n)]!;
    return (files[f] ??= sha256(readFileSync(f)));
  };
  const run = new RegExp(`^${deck.run}_\\d+`);
  const text = (s: string, link: (t: string) => string): string => {
    const ids = new Map<string, number>();
    const walk = (v: unknown): unknown => {
      if (typeof v === "string") {
        const img = /^@IMG(\d+)$/.exec(v);
        return img ? `@IMG:${image(img[1]!)}` : v.replace(run, (m) => `#${ids.get(m) ?? (ids.set(m, ids.size), ids.size - 1)}`);
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v === null || typeof v !== "object") return v;
      const o = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, k === "link" && typeof (o.link as Req)?.pageObjectId === "string"
        ? { ...(o.link as Req), pageObjectId: `@LINK:${link((o.link as Req).pageObjectId)}` } : walk(o[k])]));
    };
    return canonJson(walk(per[s] ?? []));
  };
  const keys: Record<string, string> = {};
  for (const [n, sid] of Object.entries(deck.pageNames)) keys[sid] = pageKey(n);
  const base: Record<string, string> = {}, digest: Record<string, string> = {};
  for (const s of deck.slides) base[s] = sha256(text(s, () => ""));
  for (const s of deck.slides) digest[s] = sha256(text(s, (t) => base[t]! + (keys[t] ?? ""))).slice(0, 16);
  return { owners: owner, hashes: digest, links };
}
