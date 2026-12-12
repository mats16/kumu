// Drive と、手元の画像を Slides API が読める URL にする部品。
import PptxGenJS from "pptxgenjs";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { DRIVE, GSLIDES, PPTX, SLIDES, UPLOAD, type GoogleClient } from "./request.ts";

/** Drive のフォルダの URL か ID。 */
export const folderId = (s: string): string => /\/folders\/([\w-]+)/.exec(s)?.[1] ?? s;

const bytes = (s: string) => new TextEncoder().encode(s);
const concat = (...xs: Uint8Array[]) => {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of xs) { out.set(x, i); i += x.length; }
  return out;
};

/** Drive にファイルを上げる。fid を渡すと中身だけ上書きする（ID・URL・共有の設定は変わらない）。convert に Google の形式（GSLIDES など）を渡すと変換して作る。 */
export function upload(data: Uint8Array, mime: string, o: { name?: string; parent?: string; convert?: string; fid?: string; fields?: string; client: GoogleClient }): Promise<any> {
  const client = o.client;
  const q = `supportsAllDrives=true&fields=${o.fields ?? "id"}`;
  if (o.fid) return client.request("PATCH", `${UPLOAD}/${o.fid}?uploadType=media&${q}`, undefined, { raw: data, ctype: mime });
  const b = randomUUID().replaceAll("-", "");
  const meta = JSON.stringify({ name: o.name ?? null, ...(o.parent ? { parents: [o.parent] } : {}), ...(o.convert ? { mimeType: o.convert } : {}) }); // parent を省くと My Drive の直下
  const body = concat(bytes(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`), data, bytes(`\r\n--${b}--`));
  return client.request("POST", `${UPLOAD}?uploadType=multipart&${q}`, undefined, { raw: body, ctype: `multipart/related; boundary=${b}` });
}

/** ゴミ箱を通さずに消す。作った仮のファイルを片付けるときだけ使う。 */
export async function del(fid: string, client: GoogleClient): Promise<void> {
  await client.request("DELETE", `${DRIVE}/files/${fid}?supportsAllDrives=true`);
}

/** ゴミ箱に移す（30 日は戻せる）。 */
export async function trash(fid: string, client: GoogleClient): Promise<void> {
  await client.request("PATCH", `${DRIVE}/files/${fid}?supportsAllDrives=true`, { trashed: true });
}

/** コメントを全ページ読む。途中で取れなければ guard も止め、不完全な一覧では安全と判定しない。 */
async function listComments(fid: string, client: GoogleClient): Promise<any[]> {
  const comments: any[] = [];
  let page: string | undefined;
  do {
    const r = await client.request("GET", `${DRIVE}/files/${fid}/comments?pageSize=100&fields=nextPageToken,comments(id,resolved,deleted,content,quotedFileContent(value))` + (page ? `&pageToken=${encodeURIComponent(page)}` : ""));
    comments.push(...(r.comments ?? []));
    page = r.nextPageToken;
  } while (page);
  return comments;
}

/** 前に組んだあとに画面で直されていたら（rev が key に残したリビジョンと違う）、または未解決のコメントがあれば、止める（KumuError）。
 * 組み直すと画面での修正は消え、コメントは付け先を失う。src は直しを入れる先。stop=false なら止めずに理由の並びを返す（plan）。
 * rev は値か、引数のない関数（リビジョンの取得を、ほかの 2 つの読み取りと並べる）。ignoredCommentIds に含まれるコメント ID は数えない。 */
export async function guard(
  fid: string,
  rev: string | null | (() => Promise<string | null>),
  key: string,
  src: string,
  o: { stop?: boolean; ignoredCommentIds?: ReadonlySet<string>; client: GoogleClient },
): Promise<string[] | null> {
  const stop = o.stop ?? true;
  const client = o.client;
  const ignored = o.ignoredCommentIds;
  const [r, props, listed] = await Promise.all([
    typeof rev === "function" ? rev() : rev,
    client.request("GET", `${DRIVE}/files/${fid}?supportsAllDrives=true&fields=appProperties`),
    listComments(fid, client),
  ]);
  const last = props.appProperties?.[key];
  const comments = listed.filter((c) => !c.resolved && !c.deleted && !ignored?.has(c.id));
  const cut = (s: string, n: number) => Array.from(s).slice(0, n).join("");
  for (const c of comments.slice(0, 5)) client.err(`コメント: 「${cut(c.quotedFileContent?.value ?? "", 30)}」に「${cut(c.content ?? "", 60)}」`); // どの文に付いた、どんなコメントか
  const why = [...(last && last !== r ? ["前に組んだあとに画面で直されている"] : []), ...(comments.length ? [`未解決のコメントが ${comments.length} 件ある`] : [])];
  if (why.length && !stop) return why;
  if (why.length) {
    throw new KumuError("組み直すと、画面での修正が消え、コメントは付け先を失う: " + why.join("、")
      + `。直しとコメントへの対応を ${src} に入れてから、--force を付けて組み直す`);
  }
  return null;
}

/** 公開プロパティの上限で更新が失敗しても、自分の書き込みを画面での修正と取り違えないようにする。 */
export async function stamp(
  fid: string, key: string, value: string | null, client: GoogleClient,
  built?: { apiVersion: string; sourceHash?: string; description?: string; extra: Record<string, string> },
): Promise<void> {
  const url = `${DRIVE}/files/${fid}?supportsAllDrives=true&fields=id`;
  await client.request("PATCH", url, { appProperties: { [key]: value, ...built?.extra } });
  if (!built) return;
  try {
    await client.request("PATCH", url, {
      properties: { kumu_api_version: built.apiVersion, kumu_revision: value, kumu_source_hash: built.sourceHash },
      description: built.description,
    });
  } catch (e) {
    throw new KumuError(`編集検知用の記録は保存したが、Drive の公開メタデータの更新に失敗した: ${(e as Error).message}`);
  }
}

/** 組んだ composer の名前を残すキー（今のキーと同じ kumu の接頭辞）。キーのないデッキは default で組んだもの */
export const COMPOSER_KEY = "kumu_slide_composer";

/** 前に組んだ composer の名前。組み替えの途中で止まったデッキは「!<組み替え先>」（どの composer の名前とも一致しない） */
export const lastComposer = async (fid: string, client: GoogleClient): Promise<string> =>
  (await client.request("GET", `${DRIVE}/files/${fid}?supportsAllDrives=true&fields=appProperties`)).appProperties?.[COMPOSER_KEY] ?? "default";

/** 前と違う composer で組むなら true。違うときは --force と、全ページを組むこと（only なし）を求める。
 * ページを選ぶと、選ばなかったページが前の composer のまま残り、デッキに 2 つの composer が混ざるため */
export function composerChange(last: string, want: string, o: { force: boolean; only: boolean }): boolean {
  if (last === want) return false;
  const was = last.startsWith("!") ? `composer「${last.slice(1)}」への組み替えが途中で止まったデッキ` : `composer「${last}」で組んだデッキ`;
  if (!o.force) throw new KumuError(`${was}を、composer「${want}」で組もうとした。composer を変えると全ページを組み直し、コメントは付け先を失う。`
    + "その composer で組むなら、--composer にモジュールのパスか組み込みの名前を渡し、--force を付けて全ページを組む");
  if (o.only) throw new KumuError(`${was}を、composer「${want}」でページを選んで組もうとした。選ばなかったページが前の composer のまま残るので、ページのファイルを渡さずに全ページを組む`);
  return true;
}

export const slideIds = async (pid: string, client: GoogleClient): Promise<string[]> =>
  ((await client.request("GET", `${SLIDES}/${pid}?fields=slides(objectId)`)).slides ?? []).map((s: { objectId: string }) => s.objectId);

export type RasterizeSvg = (svg: string) => Uint8Array | Promise<Uint8Array>;

/** 画像を 1 枚ずつ載せた pptx をメモリー上で作る。SVG の変換は rasterizeSvg コールバックで注入する（レンダラ非依存）。 */
export async function pptxOf(paths: string[], o: { rasterizeSvg?: RasterizeSvg } = {}): Promise<Uint8Array> {
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE";
  for (const f of paths) {
    if (/\.svg$/i.test(f)) {
      if (!o.rasterizeSvg) throw new KumuError(`SVG 画像（${f}）を運ぶには rasterizeSvg を渡す`);
      const png = await o.rasterizeSvg(readFileSync(f, "utf8"));
      p.addSlide().addImage({ data: `image/png;base64,${Buffer.from(png).toString("base64")}`, x: 0, y: 0, w: 1, h: 1 });
    } else {
      p.addSlide().addImage({ path: f, x: 0, y: 0, w: 1, h: 1 });
    }
  }
  return new Uint8Array(await p.write({ outputType: "arraybuffer" }) as ArrayBuffer);
}

export type CarryOptions = {
  make?: (paths: string[]) => Uint8Array | Promise<Uint8Array>;
  rasterizeSvg?: RasterizeSvg;
  client: GoogleClient;
};

/** [deck-google-010] 手元の画像（PNG・JPG・GIF・SVG）を Slides API が読める URL にする。API は公開された URL の画像しか読めないので、1 枚に 1 つずつ入れた pptx を
 * Drive で Google Slides に変換し、その画像の URL（30 分で切れる）を取る。戻り: [URL の並び, あとで消す仮のファイルの ID]。 */
export async function carry(paths: string[], o: CarryOptions): Promise<[string[], string]> {
  const client = o.client;
  const data = o.make ? await o.make(paths) : await pptxOf(paths, { rasterizeSvg: o.rasterizeSvg });
  // [deck-google-011] 仮のファイルは My Drive の直下に置く（フォルダの ID を持つと、スクリプトをほかの人に渡したときに動かない）
  const fid: string = (await upload(data, PPTX, { name: "tmp_images", convert: GSLIDES, client })).id;
  try {
    const p = await client.request("GET", `${SLIDES}/${fid}?fields=slides(pageElements(image(contentUrl)))`);
    return [p.slides.map((s: any) => s.pageElements[0].image.contentUrl), fid];
  } catch (e) {
    await del(fid, client);
    throw e;
  }
}
