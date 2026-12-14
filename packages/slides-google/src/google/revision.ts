import { KumuError } from "@kumu/core/errors";
import { DRIVE, DriveConflictError, SLIDES, type GoogleClient } from "@kumu/google";

export const STAMP = "kumu_slide_revision"; // 組んだときのリビジョン（revision）を、Drive のファイルの appProperties に残す（guard が比べる）

/** 途中で読み直したデータを使う前に、その応答の版を確かめる。 */
export async function readAtRevision(pid: string, client: GoogleClient, expected: string | undefined, fields = "") {
  const p = await client.request("GET", `${SLIDES}/${pid}?fields=revisionId${fields && "," + fields}`);
  if (expected && p.revisionId !== expected) throw new DriveConflictError("Concurrent edits detected during the build. Stopped without recording the revision");
  return p;
}

/** URL のクエリの値にする（"/" は残す）。 */
export const encodeQueryValue = (s: string): string =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replaceAll("%2F", "/");

/** Drive のリビジョンの一覧の最後の ID。中身を直すと進み、コメント・返信・解決と appProperties の書き込みでは進まない（presentations の revisionId は
 * コメントでも進むので使わない。2026-10-19 に確かめた）。 */
export async function revision(pid: string, client: GoogleClient): Promise<string | null> {
  let last: string | null = null, page: string | undefined;
  for (;;) { // 古い順に並ぶ
    const r = await client.request("GET", `${DRIVE}/files/${pid}/revisions?pageSize=1000&fields=nextPageToken,revisions(id)` + (page ? `&pageToken=${encodeQueryValue(page)}` : ""));
    const revs: { id: string | null }[] = r.revisions?.length ? r.revisions : [{ id: last }];
    last = revs[revs.length - 1]!.id;
    if (!(page = r.nextPageToken)) return last;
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
  const was = last.startsWith("!") ? `The switch to composer "${last.slice(1)}" was interrupted` : `This deck was built with composer "${last}"`;
  if (!o.force) throw new KumuError(`${was}. Switching to composer "${want}" rebuilds every page and detaches comments. `
    + "To switch, pass the module path or built-in name to --composer and rebuild the entire deck with --force");
  if (o.only) throw new KumuError(`${was}. Switching to composer "${want}" for selected pages would leave the original composer on other pages. Rebuild the entire deck without selecting pages`);
  return true;
}
