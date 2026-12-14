import PptxGenJS from "pptxgenjs";
import { readFileSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { GSLIDES, PPTX, SLIDES, type GoogleClient } from "./request.ts";
import { del, upload } from "./drive.ts";

export type RasterizeSvg = (svg: string) => Uint8Array | Promise<Uint8Array>;

/** 画像を 1 枚ずつ載せた pptx をメモリー上で作る。SVG の変換は rasterizeSvg コールバックで注入する（レンダラ非依存）。 */
export async function imagePptx(paths: string[], o: { rasterizeSvg?: RasterizeSvg } = {}): Promise<Uint8Array> {
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE";
  for (const f of paths) {
    if (/\.svg$/i.test(f)) {
      if (!o.rasterizeSvg) throw new KumuError(`Provide rasterizeSvg to upload SVG image ${f}`);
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

/** 画像の取り込みや公開の結果を、仮ファイルの削除エラーで上書きしない。 */
export async function discardImageCarrier(fid: string, client: GoogleClient): Promise<void> {
  try { await del(fid, client); }
  catch { client.err(`Warning: could not remove temporary image files. Delete tmp_images (${fid}) from the root of My Drive`); }
}

/** [deck-google-010] 手元の画像（PNG・JPG・GIF・SVG）を Slides API が読める URL にする。API は公開された URL の画像しか読めないので、1 枚に 1 つずつ入れた pptx を
 * Drive で Google Slides に変換し、その画像の URL（30 分で切れる）を取る。戻り: [URL の並び, あとで消す仮のファイルの ID]。 */
export async function uploadForImageUrls(paths: string[], o: CarryOptions): Promise<[string[], string]> {
  const client = o.client;
  const data = o.make ? await o.make(paths) : await imagePptx(paths, { rasterizeSvg: o.rasterizeSvg });
  // [deck-google-011] 仮のファイルは My Drive の直下に置く（フォルダの ID を持つと、スクリプトをほかの人に渡したときに動かない）
  const fid: string = (await upload(data, PPTX, { name: "tmp_images", convert: GSLIDES, client })).id;
  try {
    const p = await client.request("GET", `${SLIDES}/${fid}?fields=slides(pageElements(image(contentUrl)))`);
    return [p.slides.map((s: any) => s.pageElements[0].image.contentUrl), fid];
  } catch (e) {
    await discardImageCarrier(fid, client);
    throw e;
  }
}
