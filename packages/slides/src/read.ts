// 組むときに読むファイル（ページの JSON、コード、手元の画像、テーマ（とその画像）、asset）。
// 呼ぶ側が中身を渡せば（useFiles）、ホストのファイルより先にそれを読む。ブラウザーでは渡したものしか読まない（host-browser.ts）。
import { basename, dirname, join, readFilePath, readFileSync, realpathSync, resolve, statSync } from "#host";
import { OdError } from "kumu-core/errors";

let files = new Map<string, string | Uint8Array>();
let reads: Set<string> | undefined;

export class FileInputError extends OdError {
  readonly file: string;
  readonly where: string;
  constructor(message: string, file: string, where = file) {
    super(message);
    this.file = file;
    this.where = where;
  }
}

/** パス → 中身。相対のパスはカレントディレクトリ（ブラウザーでは /）から解く。compile の中で組み始めに置き、組み終わったら空にする */
export function useFiles(f: Record<string, string | Uint8Array> = {}, attempted?: Set<string>): void {
  files = new Map(Object.entries(f).map(([k, v]) => [resolve(k), v]));
  reads = attempted;
}

/** 仮想ファイルは正規化したキー、ディスクは symlink/.. を含む読込パスを保ち、同じ選択で中身を読む。 */
export function textSource(p: string): { file: string; read(): string } {
  const key = resolve(p), v = files.get(key);
  return {
    file: v === undefined ? readFilePath(p) : key,
    read: () => {
      reads?.add(key);
      return v === undefined ? readFileSync(p, "utf8") : typeof v === "string" ? v : new TextDecoder().decode(v);
    },
  };
}

export function readText(p: string): string {
  return textSource(p).read();
}

export type FileIdentity = { entry: string; target: string };

/** 読込済みの出典を比べる。親は OS が解き、末尾のファイル別名とその実体を区別する。診断用のパスは変えない。 */
export function fileIdentity(p: string): FileIdentity {
  const key = resolve(p);
  if (files.has(key)) return { entry: `files:${key}`, target: `files:${key}` };
  return {
    entry: `host:${join(realpathSync.native(dirname(p)), basename(p))}`,
    target: `host:${realpathSync.native(p)}`,
  };
}

export function readJson(p: string): any {
  return inputFile(p, () => JSON.parse(readText(p)));
}

/** 読み込みだけでなく、そのファイルの検証で止まっても発生元を保つ。 */
export function inputFile<T>(file: string, read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof FileInputError) throw e;
    throw new FileInputError(e instanceof OdError ? e.message : `${file}: 読めない（${e instanceof Error ? e.message : String(e)}）`, file);
  }
}

export function readBytes(p: string): Uint8Array {
  reads?.add(resolve(p));
  const v = files.get(resolve(p));
  if (v === undefined) return readFileSync(p);
  return typeof v === "string" ? new TextEncoder().encode(v) : v;
}

export function isFile(p: string): boolean {
  if (files.has(resolve(p))) return true;
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}
