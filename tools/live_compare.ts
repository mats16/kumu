// 実環境の確認（docs/live-check.md）: Google 上の 2 つのデッキを、presentations.get の形と Google が描いた画像で比べる。Google を読むだけで書かない。
// usage: bun tools/live_compare.ts <deck-a> <deck-b> [--out <folder>]
//   形は、ID と参照・リビジョン・画像の一時 URL・デッキのタイトルをそろえてから値で比べ、違う場所を最大 20 個出す。
//   画像は large の PNG を画素で比べ、どれかの色が 24 より違う画素の割合（‰）をページごとに出す。--out には両方の PNG を書く。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { GoogleClient, SLIDES } from "@kumu/google";
import { slideIds } from "@kumu/slides-google/google/thumbnails";
import { fileId } from "@kumu/core/remote";
import { thumbnails } from "../packages/slides-google/src/google/thumbnails.ts";

/** 本文を変えず、定義された ID とその参照だけを出現順の番号にそろえる。 */
export function normalizePresentation(p: unknown): unknown {
  const ids = new Map<string, string>();
  const notesPages: any[] = [];
  const collect = (v: any): void => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") {
      for (const k of ["objectId", "listId"]) {
        if (typeof v[k] === "string" && !ids.has(v[k])) ids.set(v[k], `@id${ids.size}`);
      }
      if (v.notesProperties) notesPages.push(v);
      // List.listId を持つ辞書より先に、本文で使う順に ID を決める。
      if (Array.isArray(v.textElements)) collect(v.textElements);
      Object.keys(v).sort().filter((k) => k !== "textElements").forEach((k) => collect(v[k]));
    }
  };
  collect(p);
  for (const page of notesPages) {
    const id = page.notesProperties.speakerNotesObjectId;
    // 空のノートでは、Google が予約した ID だけを返し、図形はまだない。
    if (typeof id === "string" && !ids.has(id)) ids.set(id, `@id${ids.size}`);
  }
  const walk = (v: any, parent = "", root = false): any => {
    if (Array.isArray(v)) return v.map((x) => walk(x, parent));
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
      if (root && ["presentationId", "revisionId", "title"].includes(k)) return [];
      if (parent === "image" && ["contentUrl", "sourceUrl"].includes(k)) return [];
      if (["stretchedPictureFill", "sheetsChart"].includes(parent) && k === "contentUrl") return [];
      const key = parent === "lists" ? ids.get(k) ?? k : k;
      const ref = /^(objectId|listId|notesMasterId)$|ObjectId$/.test(k);
      return [[key, ref && typeof x === "string" ? ids.get(x) ?? x : walk(x, k)]];
    }));
  };
  return walk(p, "", true);
}

function diffs(a: any, b: any, path = "$", out: string[] = []): string[] {
  if (out.length >= 20) return out;
  if (a && b && typeof a === "object" && typeof b === "object") {
    if (Array.isArray(a) !== Array.isArray(b)) out.push(`${path}: 配列とオブジェクト`);
    else for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffs(a[k], b[k], `${path}.${k}`, out);
  } else if (a !== b) out.push(`${path}: ${JSON.stringify(a)?.slice(0, 120)} ≠ ${JSON.stringify(b)?.slice(0, 120)}`);
  return out;
}

/** 8 bit の RGB・RGBA で、インターレースのない PNG（Google の画像の形）を RGBA の画素に解く。 */
export function decodePng(png: Uint8Array): { w: number; h: number; rgba: Uint8Array } {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let w = 0, h = 0, ch = 0;
  const idat: Uint8Array[] = [];
  for (let o = 8; o < png.length;) {
    const len = v.getUint32(o), type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const d = png.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      w = v.getUint32(o + 8); h = v.getUint32(o + 12);
      const [depth, color, , , lace] = d.subarray(8, 13);
      ch = color === 6 ? 4 : color === 2 ? 3 : 0;
      if (depth !== 8 || !ch || lace) throw new Error(`解けない PNG（深さ ${depth}・色 ${color}・インターレース ${lace}）`);
    } else if (type === "IDAT") idat.push(d);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, rgba = new Uint8Array(w * h * 4), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!, row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch]! : 0, b = prev[i]!, c = i >= ch ? prev[i - ch]! : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      cur[i] = (row[i]! + pred) & 255;
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) rgba[(y * w + x) * 4 + k] = k < ch ? cur[x * ch + k]! : 255;
    prev.set(cur);
  }
  return { w, h, rgba };
}

/** どれかの色が 24 より違う画素の割合。大きさが違えば 1。 */
export function pixelDiff(a: Uint8Array, b: Uint8Array): number {
  const x = decodePng(a), y = decodePng(b);
  if (x.w !== y.w || x.h !== y.h) return 1;
  let n = 0;
  for (let i = 0; i < x.rgba.length; i += 4)
    if (Math.abs(x.rgba[i]! - y.rgba[i]!) > 24 || Math.abs(x.rgba[i + 1]! - y.rgba[i + 1]!) > 24 || Math.abs(x.rgba[i + 2]! - y.rgba[i + 2]!) > 24) n++;
  return n / (x.w * x.h);
}

if (import.meta.main) {
  const args = process.argv.slice(2), oi = args.indexOf("--out");
  const out = oi >= 0 ? args.splice(oi, 2)[1] : undefined;
  const [a, b] = args.map(fileId) as [string, string];
  if (!a || !b) throw new Error("usage: bun tools/live_compare.ts <deck-a> <deck-b> [--out <folder>]");
  const client = new GoogleClient();
  const [pa, pb] = await Promise.all([a, b].map((pid) => client.request("GET", `${SLIDES}/${pid}`)));
  const d = diffs(normalizePresentation(pa), normalizePresentation(pb));
  console.log(`形: ${d.length ? `${d.length} 個以上の違い` : "同じ"}`);
  for (const s of d) console.log(`  ${s}`);
  const [na, nb] = await Promise.all([a, b].map(async (pid) => (await slideIds(pid, client)).length));
  if (na !== nb) console.log(`ページの数が違う: ${na} と ${nb}`);
  const pages = Array.from({ length: Math.min(na, nb) }, (_, i) => i + 1);
  const [ta, tb] = await Promise.all([a, b].map((pid) => thumbnails(pid, { client, size: "large", lossless: true, pages }) as Promise<{ page: number; data: string }[]>));
  for (const [i, p] of pages.entries()) {
    const [x, y] = [ta[i]!, tb[i]!].map((t) => new Uint8Array(Buffer.from(t.data, "base64"))) as [Uint8Array, Uint8Array];
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, `a-${String(p).padStart(2, "0")}.png`), x);
      writeFileSync(join(out, `b-${String(p).padStart(2, "0")}.png`), y);
    }
    console.log(`p${p}: 画素の違い ${(pixelDiff(x, y) * 1000).toFixed(2)}‰`);
  }
}
