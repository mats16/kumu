// スピーカーノートを読み書きする部品と、リビジョン・ページの印。
// テーマの目印・書体（THEME_MARK・deck_mark・deck_theme・deck_font）は deck の作業（../theme.ts）が持つ。
import { createHash } from "node:crypto";
import { defaultGoogleClient, DRIVE, type GoogleClient } from "./request.ts";

export const DECK_FIELDS = "masters(objectId,pageProperties,pageElements(objectId,description,shape,transform,size)),"
  + "layouts(objectId,layoutProperties,pageElements(objectId,description,shape(placeholder),transform,size))"; // テーマを読む・当てるのに要るもの（theme_from・theme_reqs）と、ページ番号の枠の位置（numberReqs）

export const STAMP = "kumu_slide_revision"; // 組んだときのリビジョン（revision）を、Drive のファイルの appProperties に残す（guard が比べる）

/** URL のクエリの値にする（"/" は残す）。 */
export const pyQuote = (s: string): string =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replaceAll("%2F", "/");

/** Drive のリビジョンの一覧の最後の ID。中身を直すと進み、コメント・返信・解決と appProperties の書き込みでは進まない（presentations の revisionId は
 * コメントでも進むので使わない。2026-10-19 に確かめた）。 */
export async function revision(pid: string, client: GoogleClient = defaultGoogleClient): Promise<string | null> {
  let last: string | null = null, page: string | undefined;
  for (;;) { // 古い順に並ぶ
    const r = await client.request("GET", `${DRIVE}/files/${pid}/revisions?pageSize=1000&fields=nextPageToken,revisions(id)` + (page ? `&pageToken=${pyQuote(page)}` : ""));
    const revs: { id: string | null }[] = r.revisions?.length ? r.revisions : [{ id: last }];
    last = revs[revs.length - 1]!.id;
    if (!(page = r.nextPageToken)) return last;
  }
}

type Dim = { magnitude?: number; unit?: string };
export const mag = (d: Dim): number => (d.magnitude ?? 0) * (d.unit === "PT" ? 12700 : 1);

/** グループをほどき、[要素, [x, y, w, h]] を重なりの順に返す（EMU）。グループの変形は縮尺と移動だけを合成する。 */
export function* flatten(els: any[], g: [number, number, number, number] = [1, 1, 0, 0]): Generator<[any, number[]]> {
  for (const e of els) {
    const t = e.transform ?? {};
    const one = Object.keys(t).length ? 0 : 1; // API の JSON は 0 の値を省く（横の線は scaleY、縦の線は scaleX がない）
    const sx = (t.scaleX ?? one) * g[0], sy = (t.scaleY ?? one) * g[1];
    const tx = g[0] * (t.translateX ?? 0) + g[2], ty = g[1] * (t.translateY ?? 0) + g[3];
    if ("elementGroup" in e) {
      yield* flatten(e.elementGroup.children ?? [], [sx, sy, tx, ty]);
      continue;
    }
    const w = mag(e.size?.width ?? {}) * sx, h = mag(e.size?.height ?? {}) * sy;
    yield [e, [Math.min(tx, tx + w), Math.min(ty, ty + h), Math.abs(w), Math.abs(h)]];
  }
}

export type Para = [Record<string, unknown>, [string, Record<string, unknown>][]];

/** 段落ごとに [段落の書式, [[文字, 書式], …]] を返す。段落の中の改行（\v）は文字に残す。箇条書きの段落は書式に bullet: true を足す。 */
export function paras(text: any): Para[] {
  const out: Para[] = [];
  for (const te of text?.textElements ?? []) {
    if ("paragraphMarker" in te) out.push([{ ...(te.paragraphMarker.style ?? {}), ...("bullet" in te.paragraphMarker ? { bullet: true } : {}) }, []]);
    else if ("textRun" in te && out.length) out[out.length - 1]![1].push([te.textRun.content.replaceAll("\n", ""), te.textRun.style ?? {}]);
  }
  return out;
}

/** 段落の文字。段落の中の改行（\v）は、英数字の語と語の間なら空白にし、ほかは詰める（文節の切れ目に入れる改行で、和文に空白を入れない）。 */
export const ptext = (para: Para): string => para[1].map(([c]) => c).join("").replace(/(?<=[!-~])\v(?=[!-~])/g, " ").replaceAll("\v", "");

/** ページのスピーカーノートの文字。 */
export function noteText(s: any): string {
  const notes = s.slideProperties?.notesPage ?? {};
  const spk = notes.notesProperties?.speakerNotesObjectId;
  const out: string[] = [];
  for (const [e] of flatten(notes.pageElements ?? [])) if (e.objectId === spk) for (const x of paras(e.shape?.text)) out.push(ptext(x));
  return out.join("\n");
}

const rstripNl = (s: string) => s.replace(/\n+$/, "");

/** ページの番号（"1" から）→ スピーカーノートの文字（末尾の改行は落とす。Slides が読み返すときに付ける）。 */
export const notesOf = (slides: any[]): Record<string, string> => Object.fromEntries(slides.map((s, i) => [String(i + 1), rstripNl(noteText(s))]));

/** ノートを script（ページの番号 → 文字。null のページは触らない）に書き換える要求。変わらないページは書かない。 */
export function noteReqs(slides: any[], script: Record<string, string | null>, font: string): any[] {
  const reqs: any[] = [], before = notesOf(slides);
  slides.forEach((s, k) => {
    const i = String(k + 1), t = script[i];
    if (t === undefined) throw new Error(`ノートの台本に ${i} 枚目がない`);
    if (t === null || t === before[i]) return;
    const nid = s.slideProperties.notesPage.notesProperties.speakerNotesObjectId; // 枠がまだなくても、insertText が作る
    if (before[i]) reqs.push({ deleteText: { objectId: nid, textRange: { type: "ALL" } } });
    if (t) reqs.push({ insertText: { objectId: nid, insertionIndex: 0, text: t } },
      { updateTextStyle: { objectId: nid, textRange: { type: "ALL" }, style: { fontFamily: font }, fields: "fontFamily" } });
  });
  return reqs;
}

export const PAGE_KEY = /k([0-9a-f]{8})h[0-9a-f]{16}$/; // JSON のページのファイル名の印（pageKey）。中身のハッシュの前に入れる

/** JSON のページのファイル名 name の印（8 けた）。並べ替えても中身が変わっても、前に組んだ同じページのスライドを探せる（ファイルを選んで組むとき）。 */
export const pageKey = (name: string): string => createHash("sha1").update(name, "utf8").digest("hex").slice(0, 8);
