// Google のデッキを白紙から作る（kumu new）。白紙の pptx を変換して上げ、マスター・Blank・ページ番号の枠をテーマ（テーマのファイル、kind theme）の値にする。
// 設定のファイルは読まない: 作る先のフォルダ・テーマのファイルは呼ぶ側が渡す。
import type { LoadedDeck } from "../prepare-deck.ts";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { BLANK } from "@kumu/slides-core/layout/constants";
import { layoutDefs } from "@kumu/elements/layouts";
import { build, type BuildResult } from "./build.ts";
import { folderId, needBrand, GSLIDES, PPTX, SLIDES, trash, upload, type GoogleClient } from "@kumu/google";
import { isBlank, placeholders, themeFrom } from "@kumu/slides-core/theme";
import { type Dict, type Theme } from "@kumu/elements/theme";
import { numberStyle, numberTransform, themeReqs } from "../presentation/theme.ts";
import { BLANK_PPTX } from "../assets.ts";

const counter = () => {
  const m = new Map<unknown, number>();
  return { add: (k: unknown) => m.set(k, (m.get(k) ?? 0) + 1), get: (k: unknown) => m.get(k) ?? 0 };
};

/** 残すマスター（いちばん多くのページが使うもの。同じなら先のもの）と、build が使うレイアウト（そのマスターの、プレースホルダーがページ番号の枠だけのもの。
 * 名前が BLANK のもの、型が BLANK のものの順に先）。 */
export function selectMasterAndLayout(p: Dict): [Dict, Dict] {
  const used = counter();
  for (const s of p.slides ?? []) used.add(s.slideProperties?.masterObjectId);
  const master = p.masters.reduce((a: Dict, m: Dict) => (used.get(m.objectId) > used.get(a.objectId) ? m : a));
  const key = (l: Dict) => Number(l.layoutProperties.displayName !== BLANK) * 2 + Number(l.layoutProperties.name !== "BLANK");
  const cands = p.layouts.filter((l: Dict) => l.layoutProperties.masterObjectId === master.objectId && isBlank(l)).sort((a: Dict, b: Dict) => key(a) - key(b));
  if (!cands.length) throw new KumuError(`Master "${master.masterProperties.displayName}" lacks a layout with only a page number placeholder. Check the blank PPTX file`);
  return [master, cands[0]!];
}

/** 上げた白紙のデッキから、残すマスターとレイアウト（selectMasterAndLayout）のほかを消す。 */
async function removeUnusedLayouts(pid: string, p: Dict, master: Dict, blank: Dict, client: GoogleClient): Promise<void> {
  // 見本のページを消す前に 1 枚作っておく（0 枚になると、使われていないマスターごと消える）。残すマスターのページの直後に足す（末尾が別のマスターだと 400）
  const i = (p.slides ?? []).findIndex((s: Dict) => s.slideProperties?.masterObjectId === master.objectId);
  await client.batch(pid, [{ createSlide: { objectId: "keep_slide", slideLayoutReference: { layoutId: blank.objectId }, ...(i >= 0 ? { insertionIndex: i + 1 } : {}) } },
    ...(p.slides ?? []).map((s: Dict) => ({ deleteObject: { objectId: s.objectId } }))]);
  // ページを消すと、そのページだけが使っていたマスターとレイアウトを Google が消すことがある。読み直して、残っているものだけを消す
  const now = await client.request("GET", `${SLIDES}/${pid}?fields=masters.objectId,layouts.objectId,slides(objectId,pageElements.shape.placeholder.type)`);
  const slide = now.slides.find((s: Dict) => s.objectId === "keep_slide");
  if (!(slide.pageElements ?? []).some((e: Dict) => e.shape?.placeholder?.type === "SLIDE_NUMBER"))
    // ファイルの「スライド番号」の設定がオフだと、API で足したページにページ番号の枠ができない。API では変えられない
    throw new KumuError("The new slide in the blank deck has no page number placeholder. Enable slide numbers in the blank PPTX file");
  const dels: string[] = [...now.layouts.filter((l: Dict) => l.objectId !== blank.objectId).map((l: Dict) => l.objectId),
    ...now.masters.filter((m: Dict) => m.objectId !== master.objectId).map((m: Dict) => m.objectId)];
  for (const pg of [master, blank]) for (const e of pg.pageElements ?? []) if (!Object.hasOwn(e.shape ?? {}, "placeholder")) dels.push(e.objectId); // フッターは build が書く
  await client.batch(pid, dels.map((o) => ({ deleteObject: { objectId: o } })));
}

/** 配色・プレースホルダーの書体・目印（themeReqs）と、ページ番号の枠（文字は numberStyle。右端を本文の右端に、上端を著作権表示の文字にそろえる。この枠は内側の余白が 0）。 */
export function initialThemeRequests(name: string, t: Theme, master: Dict, blank: Dict): Dict[] {
  const reqs = themeReqs(name, t, master, blank);
  for (const pg of [master, blank])
    for (const e of pg?.pageElements ?? []) {
      if (!isDeepStrictEqual(placeholders({ pageElements: [e] }), ["SLIDE_NUMBER"])) continue;
      reqs.push(numberTransform(e, layoutDefs(t).footer),
      { updateShapeProperties: { objectId: e.objectId, shapeProperties: { contentAlignment: "TOP" }, fields: "contentAlignment" } },
      ...numberStyle(e.objectId));
    }
  return reqs;
}

/** 白紙の pptx（BLANK_PPTX）を、Drive のフォルダ parent に title で上げる。Google Slides に変換して上げる（変換しないと Office のファイルのままで、Slides API が使えない。
 * presentations.create はページの大きさを選べず、作ったあとにも変えられないので、13.333 × 7.5 in のページはこの変換でしか作れない）。戻りは ID。 */
async function uploadBlank(title: string, parent: string, client: GoogleClient): Promise<string> {
  return (await upload(new Uint8Array(readFileSync(BLANK_PPTX)), PPTX, { name: title, parent, convert: GSLIDES, client })).id;
}

/** Drive のフォルダ folder（URL か ID）に、title の Google のデッキを作って loaded を組む（kumu new）。loadDeck が確かめた同じテーマの配色・書体・目印にしてから組む。
 * 組めなければ、作ったデッキをゴミ箱に移す。loaded は loadDeckWithFonts で行の切れ目を入れたもの。checkedIcons は確かめ済みのアイコンの名前。 */
export async function createDeck(folder: string, title: string, loaded: LoadedDeck, o: { checkedIcons?: ReadonlySet<string>; iconsCacheFile?: string; client: GoogleClient }): Promise<BuildResult> {
  const client = o.client;
  const { deck, theme: name, pages } = loaded;
  const t = themeFrom(pages), theme: [string, Theme] = [name, t];
  needBrand(deck.copyright); // 作る前に止める
  const pid = await uploadBlank(title, folderId(folder), client);
  try {
    const p = await client.request("GET", `${SLIDES}/${pid}`);
    const [master, blank] = selectMasterAndLayout(p);
    await removeUnusedLayouts(pid, p, master, blank, client);
    await client.batch(pid, initialThemeRequests(name, t, master, blank));
    return await build(pid, deck, { force: true, theme, checkedIcons: o.checkedIcons, iconsCacheFile: o.iconsCacheFile, client }); // 作ったばかりなので、画面での修正もコメントもない
  } catch (e) {
    try {
      await trash(pid, client);
      client.err(`Build failed. Moved the new deck ${pid} to trash`);
    } catch (cleanup) {
      client.err(`Could not move failed deck ${pid} to trash. Remove it manually in Drive (${cleanup instanceof Error ? cleanup.message : String(cleanup)})`);
    }
    throw e;
  }
}
