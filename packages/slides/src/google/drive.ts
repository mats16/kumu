// Drive と、手元の画像を Slides API が読める URL にする部品。
import PptxGenJS from "pptxgenjs";
import { svgToPng } from "../raster.ts";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { OdError } from "@od/core/errors";
import { DRIVE, GSLIDES, PPTX, SLIDES, UPLOAD, request } from "./request.ts";
import { net } from "./net.ts";

/** Google Slides・Docs の URL か ID。 */
export const fileId = (s: string): string => /\/d\/([\w-]+)/.exec(s)?.[1] ?? s;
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
export function upload(data: Uint8Array, mime: string, o: { name?: string; parent?: string; convert?: string; fid?: string; fields?: string } = {}): Promise<any> {
  const q = `supportsAllDrives=true&fields=${o.fields ?? "id"}`;
  if (o.fid) return request("PATCH", `${UPLOAD}/${o.fid}?uploadType=media&${q}`, undefined, { raw: data, ctype: mime });
  const b = randomUUID().replaceAll("-", "");
  const meta = JSON.stringify({ name: o.name ?? null, ...(o.parent ? { parents: [o.parent] } : {}), ...(o.convert ? { mimeType: o.convert } : {}) }); // parent を省くと My Drive の直下
  const body = concat(bytes(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`), data, bytes(`\r\n--${b}--`));
  return request("POST", `${UPLOAD}?uploadType=multipart&${q}`, undefined, { raw: body, ctype: `multipart/related; boundary=${b}` });
}

/** ゴミ箱を通さずに消す。作った仮のファイルを片付けるときだけ使う。 */
export async function del(fid: string): Promise<void> {
  await request("DELETE", `${DRIVE}/files/${fid}?supportsAllDrives=true`);
}

/** ゴミ箱に移す（30 日は戻せる）。 */
export async function trash(fid: string): Promise<void> {
  await request("PATCH", `${DRIVE}/files/${fid}?supportsAllDrives=true`, { trashed: true });
}

/** コメントを全ページ読む。途中で取れなければ guard も止め、不完全な一覧では安全と判定しない。 */
async function listComments(fid: string): Promise<any[]> {
  const comments: any[] = [];
  let page: string | undefined;
  do {
    const r = await request("GET", `${DRIVE}/files/${fid}/comments?pageSize=100&fields=nextPageToken,comments(id,resolved,deleted,content,quotedFileContent(value))` + (page ? `&pageToken=${encodeURIComponent(page)}` : ""));
    comments.push(...(r.comments ?? []));
    page = r.nextPageToken;
  } while (page);
  return comments;
}

// 旧形式の指紋は比べず、移行前に原稿への反映と --force を求める。
const PREVIOUS_STAMPS: Record<string, string> = { dslides_slide_revision: "slides_py_revision", dslides_doc_body: "docs_py_body" };

/** 前に組んだあとに画面で直されていたら（rev が key に残したリビジョンと違う）、または未解決のコメントがあれば、止める（OdError）。
 * 組み直すと画面での修正は消え、コメントは付け先を失う。src は直しを入れる先。stop=false なら止めずに理由の並びを返す（plan）。
 * rev は値か、引数のない関数（リビジョンの取得を、ほかの 2 つの読み取りと並べる）。workspace を渡すと、見張りの知らせ（.desk/comments.json の notice）を数えない。 */
export async function guard(fid: string, rev: string | null | (() => Promise<string | null>), key: string, src: string, o: { stop?: boolean; workspace?: string } = {}): Promise<string[] | null> {
  const stop = o.stop ?? true;
  const st = o.workspace ? join(o.workspace, ".desk", "comments.json") : null;
  const notice = new Set(st && existsSync(st) ? Object.values((JSON.parse(readFileSync(st, "utf8")).notice ?? {}) as Record<string, { id: string }>).map((n) => n.id) : []);
  const [r, props, listed] = await Promise.all([typeof rev === "function" ? rev() : rev,
    request("GET", `${DRIVE}/files/${fid}?supportsAllDrives=true&fields=appProperties`),
    listComments(fid)]);
  const last = props.appProperties?.[key];
  const previous = PREVIOUS_STAMPS[key];
  const migration = last == null && previous !== undefined && props.appProperties?.[previous] != null;
  const comments = listed.filter((c) => !c.resolved && !c.deleted && !notice.has(c.id));
  const cut = (s: string, n: number) => Array.from(s).slice(0, n).join("");
  for (const c of comments.slice(0, 5)) net.err(`コメント: 「${cut(c.quotedFileContent?.value ?? "", 30)}」に「${cut(c.content ?? "", 60)}」`); // どの文に付いた、どんなコメントか
  const why = [...(migration ? ["旧形式の記録があるため、画面での修正を確かめられない"] : []), ...(last && last !== r ? ["前に組んだあとに画面で直されている"] : []), ...(comments.length ? [`未解決のコメントが ${comments.length} 件ある`] : [])];
  if (why.length && !stop) return why;
  if (why.length) {
    throw new OdError("組み直すと、画面での修正が消え、コメントは付け先を失う: " + why.join("、")
      + `。直しとコメントへの対応を ${src} に入れてから、--force を付けて組み直す`);
  }
  return null;
}

/** 組んだときのリビジョンを、Drive のファイルの appProperties に残す（guard が比べる）。extra も同じ書き込みで残す（組んだ design の名前など） */
export async function stamp(fid: string, rev: string | null, key: string, extra: Record<string, string> = {}): Promise<void> {
  await request("PATCH", `${DRIVE}/files/${fid}?supportsAllDrives=true&fields=id`, { appProperties: { [key]: rev, ...extra } });
}

/** 組んだ design の名前を残すキー（今のキーと同じ dslides の接頭辞）。キーのないデッキは default で組んだもの */
export const DESIGN_KEY = "dslides_design";

/** 前に組んだ design の名前。組み替えの途中で止まったデッキは「!<組み替え先>」（どの design の名前とも一致しない） */
export const lastDesign = async (fid: string): Promise<string> =>
  (await request("GET", `${DRIVE}/files/${fid}?supportsAllDrives=true&fields=appProperties`)).appProperties?.[DESIGN_KEY] ?? "default";

/** 前と違う design で組むなら true。違うときは --force と、全ページを組むこと（only なし）を求める。
 * ページを選ぶと、選ばなかったページが前の design のまま残り、デッキに 2 つの design が混ざるため */
export function designChange(last: string, want: string, o: { force: boolean; only: boolean }): boolean {
  if (last === want) return false;
  const was = last.startsWith("!") ? `design「${last.slice(1)}」への組み替えが途中で止まったデッキ` : `design「${last}」で組んだデッキ`;
  if (!o.force) throw new OdError(`${was}を、design「${want}」で組もうとした。design を変えると全ページを組み直し、コメントは付け先を失う。`
    + `その design で組むなら --force を付けて全ページを組む（前の design に戻すなら --design ${last.startsWith("!") ? "<前の design>" : last}）`);
  if (o.only) throw new OdError(`${was}を、design「${want}」でページを選んで組もうとした。選ばなかったページが前の design のまま残るので、ページのファイルを渡さずに全ページを組む`);
  return true;
}

export const slideIds = async (pid: string): Promise<string[]> =>
  ((await request("GET", `${SLIDES}/${pid}?fields=slides(objectId)`)).slides ?? []).map((s: { objectId: string }) => s.objectId);

/** 画像を 1 枚ずつ載せた pptx をメモリー上で作る。Node/npm の外部コマンドやグローバルのパッケージは使わない。 */
export async function pptxOf(paths: string[]): Promise<Uint8Array> {
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE";
  for (const f of paths) {
    if (/\.svg$/i.test(f)) {
      const png = await svgToPng(readFileSync(f, "utf8"));
      p.addSlide().addImage({ data: `image/png;base64,${Buffer.from(png).toString("base64")}`, x: 0, y: 0, w: 1, h: 1 });
    } else {
      p.addSlide().addImage({ path: f, x: 0, y: 0, w: 1, h: 1 });
    }
  }
  return new Uint8Array(await p.write({ outputType: "arraybuffer" }) as ArrayBuffer);
}

/** [deck-google-010] 手元の画像（PNG・JPG・GIF・SVG）を Slides API が読める URL にする。API は公開された URL の画像しか読めないので、1 枚に 1 つずつ入れた pptx を
 * Drive で Google Slides に変換し、その画像の URL（30 分で切れる）を取る。戻り: [URL の並び, あとで消す仮のファイルの ID]。make はテストが差し替える。 */
export async function carry(paths: string[], make: (paths: string[]) => Uint8Array | Promise<Uint8Array> = pptxOf): Promise<[string[], string]> {
  // [deck-google-011] 仮のファイルは My Drive の直下に置く（フォルダの ID を持つと、スクリプトをほかの人に渡したときに動かない）
  const fid: string = (await upload(await make(paths), PPTX, { name: "tmp_images", convert: GSLIDES })).id;
  try {
    const p = await request("GET", `${SLIDES}/${fid}?fields=slides(pageElements(image(contentUrl)))`);
    return [p.slides.map((s: any) => s.pageElements[0].image.contentUrl), fid];
  } catch (e) {
    await del(fid);
    throw e;
  }
}
