import { readFileSync } from "node:fs";
import { resolve } from "node:path";
// Google Docs に組む。
// 認証・取り直し・Drive は kumu の google のものを使う。
import { createHash } from "node:crypto";
import { KumuError } from "@kumu/core/errors";
import { canonJson } from "@kumu/core/json";
import { uploadForImageUrls } from "@kumu/google/image-urls";
import { del, DOCS, DRIVE, folderId, GDOCS, guard, needBrand, stamp, type GoogleClient } from "@kumu/google";
import type { Block, DocumentIR } from "@kumu/docs-core/doc";
import { API_VERSION, COPYRIGHT_PT, type Theme } from "@kumu/docs-core/theme";
import { cellReqs, color, font, pt, styleReqs, T_FIELDS, P_FIELDS, tableReqs, Writer, footerText, type Req } from "./write.ts";

export const STAMP = "kumu_doc_body"; // 組んだ直後の本文の指紋（guard が比べる）。revisionId は 24 時間しか有効でなく、直していないのに変わるので使わない
export const FONTS = "kumu_doc_fonts"; // 組んだときの本文と等幅の書体（タブで区切る）。check はこれと比べる
const URLISH = /^https?:\/\//;

/** documents.batchUpdate。まとめて送った要求は、どれか 1 つが失敗すると全部が入らない。 */
export const batchDoc = async (did: string, reqs: Req[], requiredRevisionId: string | undefined, client: GoogleClient): Promise<any> =>
  (reqs.length ? client.request("POST", `${DOCS}/${did}:batchUpdate`, { requests: reqs, ...(requiredRevisionId ? { writeControl: { requiredRevisionId } } : {}) }) : {});

/** 本文の指紋（読んだ文書の body の、キーを並べた JSON から）。 */
export const bodyHash = (body: unknown): string => createHash("sha1").update(canonJson(body), "utf8").digest("hex");
export const fingerprint = async (did: string, client: GoogleClient): Promise<string> =>
  bodyHash((await client.request("GET", `${DOCS}/${did}?fields=body`)).body);

/** 表を cur に入れる。セルの位置は入れたあとの JSON で取る。戻り: 表のあとの段落の先頭。 */
type Send = (reqs: Req[]) => Promise<any>;

async function putTable(did: string, send: Send, t: Theme, cur: number, { rows: cells, caption, widths }: Extract<Block, { kind: "table" }>, client: GoogleClient): Promise<number> {
  await send(tableReqs(t, cur, cells.length, cells[0]!.length, caption));
  const body = (await client.request("GET", `${DOCS}/${did}?fields=body(content(startIndex,table(tableRows(tableCells(content(startIndex))))))`)).body.content;
  const tb = body.find((e: any) => "table" in e && e.startIndex >= cur);
  await send(cellReqs(t, tb.startIndex, cells, widths, (r, c) => tb.table.tableRows[r].tableCells[c].content[0].startIndex));
  return (await client.request("GET", `${DOCS}/${did}?fields=body(content(startIndex))`)).body.content.at(-1).startIndex;
}

/** フッターがなければ作って著作権表示を入れる。あるフッターは触らない（画面で入れたページ番号を消さない。ページ番号は API で入れられない）。 */
async function footer(did: string, send: Send, name: string, copyright: string, t: Theme, client: GoogleClient): Promise<void> {
  if ((await client.request("GET", `${DOCS}/${did}?fields=documentStyle(defaultFooterId)`)).documentStyle?.defaultFooterId) return;
  const fid = (await send([{ createFooter: { type: "DEFAULT" } }])).replies[0].createFooter.footerId;
  const text = footerText(name, copyright);
  await send([{ insertText: { location: { segmentId: fid, index: 0 }, text } },
    { updateTextStyle: { range: { segmentId: fid, startIndex: 0, endIndex: text.length }, textStyle: { ...font(t.font), fontSize: pt(COPYRIGHT_PT), foregroundColor: color(t.sub) }, fields: "weightedFontFamily,fontSize,foregroundColor" } }]);
}

export interface BuildOptions {
  /** フッターの著作権表示 */
  copyright: string;
  /** 前に組んだあとの画面での修正と未解決のコメントを確かめない */
  force?: boolean;
  /** guard で無視するコメント ID */
  ignoredCommentIds?: ReadonlySet<string>;
  client: GoogleClient;
}

export interface BuildResult { documentId: string; url: string; blocks: number; requests: number; warnings: number }

/** did の本文を、doc の塊に置き換える。force でなければ、先に画面での修正とコメントを確かめる（guard）。 */
export async function build(did: string, doc: DocumentIR, o: BuildOptions): Promise<BuildResult> {
  needBrand(o.copyright);
  const client = o.client;
  const t = doc.theme;
  const initial = await client.request("GET", `${DOCS}/${did}?fields=body,revisionId`);
  let expected: string = initial.revisionId;
  if (!expected) throw new KumuError("Could not retrieve the Google Docs revision. No changes were written.");
  const imgs = [...doc.blocks.flatMap((b) => (b.kind === "image" ? [b.src] : [])), ...doc.blocks.flatMap((b) => (b.kind === "cover" && b.logo ? [b.logo] : []))];
  const local = [...new Set(imgs.filter((x) => !URLISH.test(x)))].sort();
  const sourceHash = bodyHash({
    blocks: doc.blocks.map(({ origin, ...block }) => block), theme: t, name: doc.name, copyright: o.copyright,
    images: local.map((path) => createHash("sha256").update(readFileSync(resolve(doc.base, path))).digest("hex")),
  });
  const result = { documentId: did, url: `https://docs.google.com/document/d/${did}/edit`, blocks: doc.blocks.length, warnings: doc.warnings.length };
  if (!o.force) {
    const revision = bodyHash(initial.body);
    const description = doc.meta.description;
    if (description !== undefined) {
      const url = `${DRIVE}/files/${did}?supportsAllDrives=true`;
      const { properties, description: current } = await client.request("GET", `${url}&fields=properties,description`);
      // 本文と原稿がともに前回と同じなら、コメントの付け先と編集検知用の記録には触れない。
      if (properties?.kumu_source_hash === sourceHash && properties.kumu_revision === revision && properties.kumu_api_version === API_VERSION) {
        if ((current ?? "") !== description) await client.request("PATCH", `${url}&fields=id`, { description });
        return { ...result, requests: 0 };
      }
    }
    await guard(did, revision, STAMP, "doc.json", { ignoredCommentIds: o.ignoredCommentIds, client });
  }
  // 読み直したリビジョンで共同編集を追認せず、自分の書き込みの応答だけで進める。
  const send: Send = async (reqs) => {
    if (!reqs.length) return {};
    const r = await batchDoc(did, reqs, expected, client);
    const next = r.writeControl?.requiredRevisionId;
    if (!next) throw new KumuError("Could not retrieve the revision after writing. Stopped.");
    expected = next;
    return r;
  };
  const uri: Record<string, string> = Object.fromEntries(imgs.map((x) => [x, x]));
  let carrier: string | null = null, n = 0;
  try {
    if (local.length) { // 手元の画像は、Google が読める URL（30 分で切れる）にしてから貼る
      const [urls, fid] = await uploadForImageUrls(local.map((x) => resolve(doc.base, x)), { client });
      carrier = fid;
      local.forEach((x, i) => (uri[x] = urls[i]!));
    }
    const end = (await client.request("GET", `${DOCS}/${did}?fields=body(content(endIndex))`)).body.content.at(-1).endIndex;
    // 本文を消し、残る最後の段落を素の本文に戻す（新しい段落は、そこから書式を受け継ぐ）
    const reset: Req[] = end > 2 ? [{ deleteContentRange: { range: { startIndex: 1, endIndex: end - 1 } } }] : [];
    reset.push({ deleteParagraphBullets: { range: { startIndex: 1, endIndex: 2 } } },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 2 }, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: P_FIELDS } },
      { updateTextStyle: { range: { startIndex: 1, endIndex: 2 }, textStyle: {}, fields: T_FIELDS } });
    await send([...reset, ...styleReqs(t)]);
    let w = new Writer(t, 1);
    for (const b of doc.blocks) {
      if (b.kind === "table") { // 表はセルの位置を JSON で取るので、そこまでを送ってから入れる
        await send(w.reqs);
        n += w.reqs.length;
        w = new Writer(t, await putTable(did, send, t, w.cur, b, client));
      } else w.block(b, uri);
    }
    await send(w.reqs);
    n += w.reqs.length;
  } finally {
    if (carrier) await del(carrier, client); // 貼った画像は文書の中に写し取られているので、仮のファイルは消してよい
  }
  await footer(did, send, doc.name, o.copyright, t, client);
  const final = await client.request("GET", `${DOCS}/${did}?fields=body,revisionId`);
  if (final.revisionId !== expected) throw new KumuError("Concurrent edits detected during the build. Stopped without recording the body hash.");
  await stamp(did, STAMP, bodyHash(final.body), client, {
    apiVersion: API_VERSION, sourceHash, description: doc.meta.description, extra: { [FONTS]: `${t.font}\t${t.mono}` },
  });
  return { ...result, requests: n };
}

/** 空の Google Doc を作る。名前は YYYYMMDD_ で始める。 */
export async function newDoc(folder: string, name: string, client: GoogleClient): Promise<string> {
  if (!/^\d{8}_/.test(name)) throw new KumuError("Start the Drive filename with YYYYMMDD_: " + name);
  return (await client.request("POST", `${DRIVE}/files?supportsAllDrives=true&fields=id`, { name, mimeType: GDOCS, parents: [folderId(folder)] })).id;
}

/** build が文書に残した (本文, 等幅) の書体。残していない文書は、テーマで書体を変えられる前の版で組んだものなので、既定の書体。 */
export async function builtFonts(did: string, fallback: [string, string], client: GoogleClient): Promise<[string, string]> {
  const props = (await client.request("GET", `${DRIVE}/files/${did}?supportsAllDrives=true&fields=appProperties`)).appProperties;
  const v: string = props?.[FONTS] ?? "";
  return v.split("\t").length === 2 ? (v.split("\t") as [string, string]) : fallback;
}

/** Word か PDF で書き出す（相手が Word を求めたときだけ。納品は Google Docs の URL）。 */
export async function exportDoc(did: string, kind: "docx" | "pdf", client: GoogleClient): Promise<Uint8Array> {
  const mime = kind === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf";
  return client.request("GET", `${DRIVE}/files/${did}/export?mimeType=${mime}`, undefined, { binary: true });
}
