// deck.json・doc.json の remote（書き出し先）を読み、new が作ったファイルの ID を書き戻す。
import { readFileSync, realpathSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { writeFileAtomic } from "@kumu/core/home";
import { fileId, remoteType, type Remote } from "@kumu/core/remote";

/** 既存 JSON ファイルのインデントと末尾改行を検出する。 */
function detectFormat(raw: string): { indent: string | number; trailingNewline: boolean } {
  const trailingNewline = raw.endsWith("\n");
  for (const line of raw.split(/\r?\n/)) {
    const m = /^(\t+| +)\S/.exec(line);
    if (m) return { indent: m[1]!.startsWith("\t") ? "\t" : m[1]!.length, trailingNewline };
  }
  return { indent: 2, trailingNewline: true };
}

export function formatJsonLike(value: unknown, raw: string): string {
  const { indent, trailingNewline } = detectFormat(raw);
  return JSON.stringify(value, null, indent) + (trailingNewline ? "\n" : "");
}

const isDict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const manual = (id: string) => `"remote": {"google": {"fileId": "${id}"}}`;

/** 読んだ JSON の remote。形が合わなければ、組む前に直し方を付けて止める（ほかのキーは読み込みのときに確かめる）。 */
function remoteOf(file: string, data: unknown): Remote | undefined {
  if (!isDict(data)) throw new KumuError(`${file}: JSON のオブジェクトで書く`, { file, pointer: "" });
  if (Object.hasOwn(data, "publish")) throw new KumuError(`${file}: 知らないキー publish。書き出し先は remote.google.fileId に書く`, { file, pointer: "/publish" });
  const v = data.remote;
  if (v === undefined) return undefined;
  if (!remoteType.check(v)) throw new KumuError(`${file}.remote: ${remoteType.explain!(v)}`, { file, pointer: "/remote" });
  return v;
}

/** plan・apply が参照する Google のファイルの ID。kind は「デッキ」か「文書」。 */
export function requireRemoteFileId(file: string, data: unknown, kind: string, create: string): string {
  const id = remoteOf(file, data)?.google?.fileId;
  if (id === undefined) throw new KumuError(`${file} に remote.google.fileId がない。${kind}を ${create} で作る（作った${kind}の ID を書き込む）か、組む${kind}の ID を ${manual("<ID>")} と書く`);
  return id;
}

/** 旧形（ID・URL を位置引数で渡す）で呼んだときの止め方。 */
export function oldTarget(arg: string, file: string, cmd: string): KumuError {
  return new KumuError(`${cmd} は Google の ID・URL を引数で受けない。${file} に ${manual(fileId(arg))} と書いて、ID・URL の位置引数だけを外す。オプションはそのままにして、原稿のパスを指定する`);
}

/** new の前に、すでに書き出し先があれば止める（2 つ目のファイルを作って、ID を差し替えないように）。 */
export function refuseNew(file: string, data: unknown, applyCommand: string): void {
  const id = remoteOf(file, data)?.google?.fileId;
  if (id !== undefined) throw new KumuError(`${file} にはもう remote.google.fileId（${id}）がある。そのファイルを組み直すなら ${applyCommand}。別に作るなら remote.google を消してから new する`);
}

/** new が作ったファイルの ID を remote.google.fileId に書き戻す。作っているあいだの編集を消さないよう、書く直前に読み直す。
 * 書けなくても作ったものは消さず、手で足す値を警告に出す。 */
export function writeRemoteFileId(file: string, id: string): void {
  try {
    const target = realpathSync.native(file), raw = readFileSync(target, "utf8"), doc = JSON.parse(raw);
    const remote = remoteOf(file, doc), saved = remote?.google?.fileId;
    if (saved !== undefined) {
      process.stderr.write(`警告: ${file} に追加された remote.google.fileId（${saved}）を保った。作ったファイル（${id}）を管理するには、別の原稿の remote.google.fileId に ${id} を設定する\n`);
      return;
    }
    writeFileAtomic(target, formatJsonLike({ ...doc, remote: { ...remote, google: { fileId: id } } }, raw));
  } catch (e) {
    process.stderr.write(`警告: ${file} に remote を書き込めなかった（${e instanceof Error ? e.message : String(e)}）。作ったファイルはそのまま。書き出し先が未設定なら remote.google.fileId に ${id} を設定する\n`);
  }
}
