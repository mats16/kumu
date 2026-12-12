// deck.json・doc.json の publish（書き出し先）を読み、new が作ったファイルの ID を書き戻す。
import { readFileSync, realpathSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { writeFileAtomic } from "@kumu/core/home";
import { fileId, publishType, type Publish } from "@kumu/core/publish";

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
const manual = (id: string) => `"publish": {"google": {"fileId": "${id}"}}`;

/** 読んだ JSON の publish。形が合わなければ、組む前に直し方を付けて止める（ほかのキーは読み込みのときに確かめる）。 */
export function publishOf(file: string, data: unknown): Publish | undefined {
  const v = isDict(data) ? data.publish : undefined;
  if (v === undefined) return undefined;
  if (!publishType.check(v)) throw new KumuError(`${file}.publish: ${publishType.explain!(v)}`, { file, pointer: "/publish" });
  return v;
}

/** build・plan が書き換える Google のファイルの ID。kind は「デッキ」か「文書」。 */
export function publishedId(file: string, publish: Publish | undefined, kind: string, create: string): string {
  const id = publish?.google?.fileId;
  if (id === undefined) throw new KumuError(`${file} に publish.google.fileId がない。${kind}を ${create} で作る（作った${kind}の ID を書き込む）か、組む${kind}の ID を ${manual("<ID>")} と書く`);
  return id;
}

/** 旧形（ID・URL を位置引数で渡す）で呼んだときの止め方。 */
export function oldTarget(arg: string, file: string, cmd: string): KumuError {
  return new KumuError(`${cmd} は Google の ID・URL を引数で受けない。${file} に ${manual(fileId(arg))} と書いて、${cmd} ${file} で組む`);
}

/** new の前に、すでに書き出し先があれば止める（2 つ目のファイルを作って、ID を差し替えないように）。 */
export function refuseNew(file: string, publish: Publish | undefined, build: string): void {
  const id = publish?.google?.fileId;
  if (id !== undefined) throw new KumuError(`${file} にはもう publish.google.fileId（${id}）がある。そのファイルを組み直すなら ${build}。別に作るなら publish.google を消してから new する`);
}

/** new が作ったファイルの ID を publish.google.fileId に書き戻す。作っているあいだの編集を消さないよう、書く直前に読み直す。
 * 書けなくても作ったものは消さず、手で足す値を警告に出す。 */
export function writePublish(file: string, id: string): void {
  try {
    const target = realpathSync.native(file), raw = readFileSync(target, "utf8"), doc = JSON.parse(raw);
    if (!isDict(doc)) throw new Error("JSON のオブジェクトでない");
    const saved = isDict(doc.publish) && isDict(doc.publish.google) ? doc.publish.google.fileId : undefined;
    if (saved !== undefined) throw new Error(`publish.google.fileId（${saved}）が追加されているため、既存の書き出し先を保った`);
    writeFileAtomic(target, formatJsonLike({ ...doc, publish: { ...(isDict(doc.publish) ? doc.publish : {}), google: { fileId: id } } }, raw));
  } catch (e) {
    process.stderr.write(`警告: ${file} に publish を書き込めなかった（${e instanceof Error ? e.message : String(e)}）。作ったファイルはそのまま。手で ${manual(id)} を足す\n`);
  }
}
