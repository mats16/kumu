// JSON・Markdown・HTML の保存先を検証し、new で作ったファイルの ID を元の形式で書き戻す。
import { readFileSync, realpathSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import type { VirtualFS } from "@kumu/core/fs";
import { writeFileAtomic } from "@kumu/core/home";
import { fileId, remoteType, type Remote } from "@kumu/core/remote";
import { frontmatter } from "@kumu/docs-core/frontmatter";
import { formatJsonLike } from "./source-file.ts";

const isDict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const manual = (file: string, id: string) => /\.html$/i.test(file) ? `<meta name="kumu-google-file-id" content="${id}">` : `"remote": {"google": {"fileId": "${id}"}}`;

/** 読んだ JSON の remote。形が合わなければ、組む前に直し方を付けて止める（ほかのキーは読み込みのときに確かめる）。 */
export function remoteOf(file: string, data: unknown): Remote | undefined {
  if (!isDict(data)) throw new KumuError(`${file}: Expected a JSON object`, { file, pointer: "" });
  if (Object.hasOwn(data, "publish")) throw new KumuError(`${file}: Unknown key publish. Set the destination in remote.google.fileId`, { file, pointer: "/publish" });
  const v = data.remote;
  if (v === undefined) return undefined;
  if (!remoteType.check(v)) throw new KumuError(`${file}.remote: ${remoteType.explain!(v)}`, { file, pointer: "/remote" });
  return v;
}

/** plan・apply が参照する Google のファイルの ID。kind は「デッキ」か「文書」。 */
export function requireRemoteFileId(file: string, data: unknown, kind: string, create: string): string {
  const id = remoteOf(file, data)?.google?.fileId;
  if (id === undefined) throw new KumuError(`${file} is missing ${/\.html$/i.test(file) ? "kumu-google-file-id" : "remote.google.fileId"}. Create a ${kind} with ${create} to save its ID automatically, or set the existing ${kind} ID using ${manual(file, "<ID>")}`);
  return id;
}

/** 旧形（ID・URL を位置引数で渡す）で呼んだときの止め方。 */
export function oldTarget(arg: string, file: string, cmd: string): KumuError {
  return new KumuError(`${cmd} does not accept a Google ID or URL as an argument. Set ${manual(file, fileId(arg))} in ${file}, remove the ID or URL argument and keep the source path and options.`);
}

/** new の前に、すでに書き出し先があれば止める（2 つ目のファイルを作って、ID を差し替えないように）。 */
export function refuseNew(file: string, data: unknown, applyCommand: string): void {
  const id = remoteOf(file, data)?.google?.fileId;
  if (id !== undefined && /\.html$/i.test(file)) throw new KumuError(`${file} already has kumu-google-file-id (${id}). Run ${applyCommand} to update it. Remove the tag to create another file.`);
  if (id !== undefined) throw new KumuError(`${file} already has remote.google.fileId (${id}). Run ${applyCommand} to rebuild that file. Remove remote.google before running new to create another file.`);
}

/** new が作ったファイルの ID を remote.google.fileId に書き戻す。作っているあいだの編集を消さないよう、書く直前に読み直す。
 * 書けなくても作ったものは消さず、手で足す値を警告に出す。 */
export function writeRemoteFileId(file: string, id: string, preview?: { fs: VirtualFS; checkSource(): void }, insertion?: { raw: string; at: number }): boolean {
  try {
    preview?.checkSource();
    const target = realpathSync.native(file);
    if (preview && target !== preview.fs.realpath(file)) throw new KumuError("The published source symlink target changed");
    const source = preview?.fs.readBytes(file);
    if (insertion) {
      const raw = insertion.raw, original = Buffer.from(raw);
      if (!original.equals(source ?? readFileSync(target)) || !remoteType.check({ google: { fileId: id } })) throw new KumuError("The HTML source changed or the file ID is invalid");
      const { at } = insertion, newline = raw.includes("\r\n") ? "\r\n" : "\n";
      const updated = raw.slice(0, at) + manual(file, id) + newline + raw.slice(at);
      writeFileAtomic(target, updated, () => {
        if (realpathSync.native(file) !== target || !readFileSync(target).equals(original)) throw new KumuError("The published source was replaced");
      });
      return true;
    }
    const raw = source ? Buffer.from(source).toString("utf8") : readFileSync(target, "utf8");
    const md = /\.md$/i.test(file) ? frontmatter(raw, file) : undefined;
    const doc = md?.data ?? JSON.parse(raw);
    const remote = remoteOf(file, doc), saved = remote?.google?.fileId;
    if (saved !== undefined) {
      process.stderr.write(`Warning: Preserved remote.google.fileId (${saved}) added to ${file}. To manage the new file (${id}), set remote.google.fileId to ${id} in another source.\n`);
      return false;
    }
    const fields = { remote: { ...remote, google: { fileId: id } } };
    const updated = md ? md.update(fields) : formatJsonLike({ ...doc, ...fields }, raw);
    // 全ページの検査や一時ファイルの作成中にも、原稿やリンク先が変わりうる。
    writeFileAtomic(target, updated, () => {
      if (realpathSync.native(file) !== target || !readFileSync(target).equals(source ?? Buffer.from(raw)))
        throw new KumuError("The published source was replaced");
    });
    return true;
  } catch (e) {
    process.stderr.write(`Warning: Could not write remote to ${file} (${e instanceof Error ? e.message : String(e)}). The new file still exists. If no destination is set, ${insertion ? `add ${manual(file, id)}` : `set remote.google.fileId to ${id}`}\n`);
    return false;
  }
}
