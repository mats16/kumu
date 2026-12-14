import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import type { Size } from "@kumu/render/raster";
import { DRIVE, SLIDES, type GoogleClient } from "@kumu/google";
import { thumbnails, type Thumb } from "./thumbnails.ts";
import { readReference, padPage, type Reference } from "../compare/reference.ts";

// biome-ignore lint: presentations.get の JSON は形がゆるい
type Obj = Record<string, any>;
// 形を比べるのに要るものだけ（画像は contentUrl を消して、画像だと分かる空の image を残す）
const EL = "objectId,size,transform,table(tableRows(rowHeight,tableRowProperties),tableColumns),shape(shapeType,placeholder),line(lineCategory),image(contentUrl)";
// shortcut: 入れ子のグループは 4 段まで読む（それより深いと手元だけにある要素になる）。深いグループを組むようになったら段を足す
const REF_FIELDS = `pageSize,slides(objectId,pageElements(${[1, 2, 3, 4].reduce((f) => `${EL},elementGroup(children(${f}))`, EL)}))`;

/** Google のデッキの画像（PNG のまま）と presentations.get を取る。out を渡すと p-NN.png と presentation.json に書き、あとで readReference で読める。
 * out に同じリビジョン・同じ大きさで取った画像があれば、画像を取り直さない（手元の SVG を直して比べ直すあいだ、Google のデッキは変わらない） */
// shortcut: 同じ保存先への同時取得は扱わない。並行して取得する用途ができたら保存先単位で排他する
export async function googleReference(pid: string, o: { size?: Size; pages?: number[]; out?: string; client: GoogleClient }): Promise<Reference> {
  const client = o.client;
  const size = o.size ?? "medium";
  const url = `${SLIDES}/${pid}?fields=presentationId,revisionId,${REF_FIELDS}`;
  let p = await client.request("GET", url);
  const version = async (): Promise<string> => {
    const v = (await client.request("GET", `${DRIVE}/files/${pid}?fields=version&supportsAllDrives=true`)).version;
    if (!v) throw new KumuError("Could not verify the Google presentation revision. No images saved");
    return v;
  };
  // 閲覧者には Slides の revisionId が返らないので、Drive の版で形と画像を挟む
  const driveVersion = p.revisionId ? undefined : await version();
  if (driveVersion) p = await client.request("GET", url);
  const walk = (v: unknown): void => { // 画像の一時 URL は 30 分で切れ、知っていれば誰でも開ける（残さない）
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (k === "contentUrl" ? delete (v as Obj)[k] : walk(x));
  };
  walk(p);
  p.presentationId = pid;
  p.thumbnailSize = size;
  p.referenceVersion = driveVersion;
  const n = p.slides?.length ?? 0, file = (page: number) => join(o.out!, `p-${padPage(page, n)}.png`);
  const pages = o.pages ?? Array.from({ length: n }, (_, i) => i + 1);
  const bad = pages.filter((page) => !Number.isInteger(page) || page < 1 || page > n);
  if (bad.length) throw new KumuError(`Page number out of range: ${bad.join(", ")} (page count: ${n})`);
  let same = false;
  if (o.out !== undefined && existsSync(join(o.out, "presentation.json"))) {
    const old = JSON.parse(readFileSync(join(o.out, "presentation.json"), "utf8"));
    const unchanged = driveVersion ? old.referenceVersion === driveVersion : !!p.revisionId && old.revisionId === p.revisionId;
    same = unchanged && old.presentationId === pid && old.thumbnailSize === size;
    if (same && pages.every((g) => existsSync(file(g)))) return readReference(o.out, pages);
  }
  const missing = same ? pages.filter((page) => !existsSync(file(page))) : pages;
  const got = (await thumbnails(pid, { size, pages: missing, lossless: true, client })) as Thumb[];
  const downloaded = new Map(got.map((t) => [t.page, new Uint8Array(Buffer.from(t.data, "base64"))]));
  const images = pages.map((page) => ({ page, data: downloaded.get(page) ?? new Uint8Array(readFileSync(file(page))) }));
  const after = driveVersion ? await version() : (await client.request("GET", `${SLIDES}/${pid}?fields=revisionId`)).revisionId;
  if ((driveVersion ?? p.revisionId) !== after) throw new KumuError("The Google presentation changed during image download. No images saved. Run the comparison again");
  if (o.out !== undefined) {
    mkdirSync(o.out, { recursive: true });
    // 書きかけを有効なキャッシュにせず、別のリビジョンの未取得ページを残さない
    rmSync(join(o.out, "presentation.json"), { force: true });
    if (!same) for (const f of readdirSync(o.out)) if (/^p-\d+\.(png|webp)$/.test(f)) rmSync(join(o.out, f));
    for (const g of images) writeFileSync(file(g.page), g.data);
    writeFileSync(join(o.out, "presentation.json"), JSON.stringify(p));
  }
  return { images, presentation: p };
}
