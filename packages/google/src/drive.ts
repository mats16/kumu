// Drive のファイル操作と、Docs・Slides 共通の上書き前の確認。
import { randomUUID } from "node:crypto";
import { KumuError } from "@kumu/core/errors";
import { DRIVE, UPLOAD, type GoogleClient } from "./request.ts";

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
export async function listComments(fid: string, client: GoogleClient, threads = false): Promise<any[]> {
  const details = threads ? ",anchor,author(displayName),createdTime,replies(id,deleted,author(displayName),createdTime,content,action)" : "";
  const comments: any[] = [];
  let page: string | undefined;
  do {
    const r = await client.request("GET", `${DRIVE}/files/${fid}/comments?pageSize=100&fields=nextPageToken,comments(id,resolved,deleted,content,quotedFileContent(value)${details})` + (page ? `&pageToken=${encodeURIComponent(page)}` : ""));
    comments.push(...(r.comments ?? []));
    page = r.nextPageToken;
  } while (page);
  return comments;
}

export class DriveConflictError extends KumuError {}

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
  for (const c of comments.slice(0, 5)) client.err(`Comment on "${cut(c.quotedFileContent?.value ?? "", 30)}": "${cut(c.content ?? "", 60)}"`); // どの文に付いた、どんなコメントか
  const why = [...(last && last !== r ? ["manual edits since the last build"] : []), ...(comments.length ? [`unresolved comments: ${comments.length}`] : [])];
  if (why.length && !stop) return why;
  if (why.length) {
    throw new DriveConflictError("Rebuilding would overwrite manual edits and detach comments: " + why.join(", ")
      + `. Incorporate the edits and address the comments in ${src} before rebuilding with --force`);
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
    throw new KumuError(`Saved the edit tracking record, but could not update public Drive metadata: ${(e as Error).message}`);
  }
}
