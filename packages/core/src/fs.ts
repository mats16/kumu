// 組むときに読むファイル（ページの JSON、コード、手元の画像、テーマ（とその画像）、asset）。
// モジュールグローバル状態を持たず、VirtualFS を引数で受け取る。Node API（node:fs 等）は持たない（Node 用は fs-node.ts）。
import { KumuError } from "@kumu/core/errors";

export type FileIdentity = { entry: string; target: string };

export interface VirtualFS {
  cwd(): string;
  resolve(...paths: string[]): string;
  realpath(path: string): string;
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

/** 環境非依存の basename（POSIX・Windows 区切り両対応）。 */
export function pathBasename(p: string): string {
  const s = p.replace(/[\\/]+$/, "");
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return i >= 0 ? s.slice(i + 1) : s;
}

/** 環境非依存の深い等価比較（JSON 値用）。 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** メモリ上の仮想ファイルシステム（POSIX パス、ホスト FS には一切触れない）。 */
export function memoryFs(files: Record<string, string | Uint8Array> = {}, root = "/"): VirtualFS {
  const baseDir = "/" + normPosix(root);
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
    basename: pathBasename,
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
    realpath: res,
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
      const key = base.resolve(p);
      attempted?.add(key);
      return map.has(key) || base.exists(p);
    },
    realpath(p: string): string {
      const key = base.resolve(p);
      attempted?.add(key);
      const path = map.has(key) ? key : base.realpath(p);
      attempted?.add(path);
      return path;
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

/** 存在照会・読み込みを試したパスを記録するラッパー FS（serve 用）。 */
export function trackingFs(base: VirtualFS, attempted: Set<string>): VirtualFS {
  return overlayFs(base, undefined, attempted);
}

/** 既定の空仮想 FS（ホスト FS を読む場合は nodeFs() を明示的に渡す）。 */
export const defaultFs: VirtualFS = memoryFs();

export function textSource(p: string, fs: VirtualFS = defaultFs): { file: string; read(): string } {
  return fs.textSource(p);
}

export function readText(p: string, fs: VirtualFS = defaultFs): string {
  return fs.readText(p);
}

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
    throw new FileInputError(e instanceof KumuError ? e.message : `${file}: Could not read file (${e instanceof Error ? e.message : String(e)})`, file);
  }
}

export function readBytes(p: string, fs: VirtualFS = defaultFs): Uint8Array {
  return fs.readBytes(p);
}

export function isFile(p: string, fs: VirtualFS = defaultFs): boolean {
  return fs.exists(p);
}
