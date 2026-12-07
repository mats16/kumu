// 組むときに読むファイル（ページの JSON、コード、手元の画像、テーマ（とその画像）、asset）。
// モジュールグローバル状態を持たず、VirtualFS を引数で受け取る。
import { basename, cwd, dirname, isAbsolute, join, readFilePath, readFileSync, realpathSync, resolve, statSync } from "#host";
import { KumuError } from "@kumu/core/errors";

export type FileIdentity = { entry: string; target: string };

export interface VirtualFS {
  cwd(): string;
  resolve(...paths: string[]): string;
  join(...paths: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
  isAbsolute(path: string): boolean;
  exists(path: string): boolean;
  readText(path: string): string;
  readBytes(path: string): Uint8Array;
  textSource(path: string): { file: string; read(): string };
  identity(path: string): FileIdentity;
}

export class FileInputError extends KumuError {
  readonly file: string;
  readonly where: string;
  constructor(message: string, file: string, where = file) {
    super(message, { file, pointer: "" });
    this.file = file;
    this.where = where;
  }
}

const noFile = (p: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: "ENOENT" });
};

const normPosix = (p: string): string => {
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (s === "..") out.pop();
    else if (s && s !== ".") out.push(s);
  }
  return out.join("/");
};

/** ホストのファイルシステム（#host 経由。ブラウザー向けバンドルでは host-browser.ts に解決され常に ENOENT）。 */
export function nodeFs(): VirtualFS {
  return {
    cwd,
    resolve,
    join,
    dirname,
    basename,
    isAbsolute,
    exists(p: string): boolean {
      try {
        return statSync(p).isFile();
      } catch {
        return false;
      }
    },
    readText(p: string): string {
      return readFileSync(p, "utf8");
    },
    readBytes(p: string): Uint8Array {
      return readFileSync(p);
    },
    textSource(p: string): { file: string; read(): string } {
      return { file: readFilePath(p), read: () => readFileSync(p, "utf8") };
    },
    identity(p: string): FileIdentity {
      return {
        entry: `host:${join(realpathSync.native(dirname(p)), basename(p))}`,
        target: `host:${realpathSync.native(p)}`,
      };
    },
  };
}

/** メモリ上の仮想ファイルシステム（POSIX パス、ホスト FS には一切触れない）。 */
export function memoryFs(files: Record<string, string | Uint8Array> = {}, root = "/"): VirtualFS {
  const baseDir = root.startsWith("/") ? "/" + normPosix(root) : "/" + normPosix(root);
  const abs = (p: string) => p.startsWith("/");
  const res = (...ps: string[]): string => "/" + normPosix(ps.reduce((a, p) => (abs(p) ? p : `${a}/${p}`), baseDir));
  const map = new Map(Object.entries(files).map(([k, v]) => [res(k), v]));
  return {
    cwd: () => baseDir,
    resolve: res,
    join: (...ps: string[]): string => {
      const p = ps.filter(Boolean).join("/"), n = normPosix(p);
      return abs(p) ? `/${n}` : n || ".";
    },
    dirname: (p: string): string => {
      const i = p.replace(/\/+$/, "").lastIndexOf("/");
      return i > 0 ? p.slice(0, i) : i === 0 ? "/" : ".";
    },
    basename: (p: string): string => {
      const s = p.replace(/\/+$/, "");
      return s.slice(s.lastIndexOf("/") + 1);
    },
    isAbsolute: abs,
    exists: (p: string): boolean => map.has(res(p)),
    readText: (p: string): string => {
      const key = res(p), v = map.get(key);
      if (v === undefined) return noFile(p);
      return typeof v === "string" ? v : new TextDecoder().decode(v);
    },
    readBytes: (p: string): Uint8Array => {
      const key = res(p), v = map.get(key);
      if (v === undefined) return noFile(p);
      return typeof v === "string" ? new TextEncoder().encode(v) : v;
    },
    textSource(p: string): { file: string; read(): string } {
      const key = res(p);
      return { file: key, read: () => this.readText(p) };
    },
    identity(p: string): FileIdentity {
      const key = res(p);
      return { entry: `files:${key}`, target: `files:${key}` };
    },
  };
}

/** 仮想ファイルを base より先に読む FS。attempted を渡すと読み込みを試した正規化パスを記録する。 */
export function overlayFs(base: VirtualFS, files?: Record<string, string | Uint8Array>, attempted?: Set<string>): VirtualFS {
  const map = new Map(Object.entries(files ?? {}).map(([k, v]) => [base.resolve(k), v]));
  if (!map.size && !attempted) return base;
  return {
    cwd: () => base.cwd(),
    resolve: (...ps) => base.resolve(...ps),
    join: (...ps) => base.join(...ps),
    dirname: (p) => base.dirname(p),
    basename: (p) => base.basename(p),
    isAbsolute: (p) => base.isAbsolute(p),
    exists(p: string): boolean {
      return map.has(base.resolve(p)) || base.exists(p);
    },
    textSource(p: string): { file: string; read(): string } {
      const key = base.resolve(p), v = map.get(key);
      if (v !== undefined) {
        return {
          file: key,
          read: () => {
            attempted?.add(key);
            return typeof v === "string" ? v : new TextDecoder().decode(v);
          },
        };
      }
      const src = base.textSource(p);
      return {
        file: src.file,
        read: () => {
          attempted?.add(key);
          return src.read();
        },
      };
    },
    readText(p: string): string {
      return this.textSource(p).read();
    },
    readBytes(p: string): Uint8Array {
      const key = base.resolve(p);
      attempted?.add(key);
      const v = map.get(key);
      if (v === undefined) return base.readBytes(p);
      return typeof v === "string" ? new TextEncoder().encode(v) : v;
    },
    identity(p: string): FileIdentity {
      const key = base.resolve(p);
      if (map.has(key)) return { entry: `files:${key}`, target: `files:${key}` };
      return base.identity(p);
    },
  };
}

/** 読み込みを試したパスを記録するラッパー FS（serve 用）。 */
export function trackingFs(base: VirtualFS, attempted: Set<string>): VirtualFS {
  return overlayFs(base, undefined, attempted);
}

/** 既定のホスト FS（不変・状態なし）。 */
export const defaultFs: VirtualFS = nodeFs();

/** 仮想ファイルは正規化したキー、ディスクは symlink/.. を含む読込パスを保ち、同じ選択で中身を読む。 */
export function textSource(p: string, fs: VirtualFS = defaultFs): { file: string; read(): string } {
  return fs.textSource(p);
}

export function readText(p: string, fs: VirtualFS = defaultFs): string {
  return fs.readText(p);
}

/** 読込済みの出典を比べる。親は OS が解き、末尾のファイル別名とその実体を区別する。診断用のパスは変えない。 */
export function fileIdentity(p: string, fs: VirtualFS = defaultFs): FileIdentity {
  return fs.identity(p);
}

export function readJson(p: string, fs: VirtualFS = defaultFs): any {
  return inputFile(p, () => JSON.parse(fs.readText(p)));
}

/** 読み込みだけでなく、そのファイルの検証で止まっても発生元を保つ。 */
export function inputFile<T>(file: string, read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof FileInputError) throw e;
    throw new FileInputError(e instanceof KumuError ? e.message : `${file}: 読めない（${e instanceof Error ? e.message : String(e)}）`, file);
  }
}

export function readBytes(p: string, fs: VirtualFS = defaultFs): Uint8Array {
  return fs.readBytes(p);
}

export function isFile(p: string, fs: VirtualFS = defaultFs): boolean {
  return fs.exists(p);
}
