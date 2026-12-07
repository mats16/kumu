// 既存の Google のデッキを手元に読み出す（kumu inspect）。テーマを書くエージェントが、配色・書体・表紙と扉の置き物を見て theme.json に写すため。
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OdError } from "kumu-core/errors";
import { TIMEOUT } from "./net.ts";
import { defaultGoogleClient, SLIDES, type GoogleClient } from "./request.ts";
import { thumbnails } from "./thumbs.ts";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif" };
export const PRESENTATION_FILE = "presentation.json";

/** デッキ pid の pageSize・masters・layouts・slides を dir/presentation.json に、画像を dir/img-N.<拡張子> に、ページの画像を dir/p-NN.png に書く。
 * JSON の画像の参照（contentUrl）は、書いた画像のファイルの名前にする（30 分で切れ、知っていれば誰でも開ける一時 URL は残さない）。戻りは presentation.json のパス */
export async function inspect(pid: string, dir: string, client: GoogleClient = defaultGoogleClient): Promise<string> {
  const p = await client.request("GET", `${SLIDES}/${pid}?fields=presentationId,revisionId,title,pageSize,masters,layouts,slides`);
  const refs: [Record<string, unknown>, string][] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (k === "contentUrl" && typeof x === "string" ? refs.push([v as Record<string, unknown>, x]) : walk(x));
  };
  walk([p.masters, p.layouts, p.slides]);
  const files = new Map<string, string>();
  const images: [string, Uint8Array][] = [];
  for (const [node, url] of refs) {
    if (!files.has(url)) {
      const r = await client.fetch(url, { timeout: TIMEOUT });
      const ext = EXT[r.headers.get("content-type")?.split(";")[0]?.trim() ?? ""];
      if (!r.ok || !ext) throw new OdError(`デッキの画像を取れなかった（HTTP ${r.status}、${r.headers.get("content-type") ?? "形式が分からない"}）`);
      const name = `img-${files.size + 1}.${ext}`;
      files.set(url, name);
      images.push([name, new Uint8Array(await r.arrayBuffer())]);
    }
    node.contentUrl = files.get(url);
  }
  mkdirSync(dir, { recursive: true });
  const file = join(dir, PRESENTATION_FILE);
  rmSync(file, { force: true }); // 画像を書き終えるまで、前の presentation.json を使わせない
  for (const [name, data] of images) writeFileSync(join(dir, name), data);
  if ((p.slides ?? []).length) await thumbnails(pid, { size: "large", lossless: true, out: dir, client });
  writeFileSync(file, JSON.stringify({ presentationId: pid, revisionId: p.revisionId, title: p.title, pageSize: p.pageSize, masters: p.masters ?? [], layouts: p.layouts ?? [], slides: p.slides ?? [] }, null, 1));
  return file;
}
