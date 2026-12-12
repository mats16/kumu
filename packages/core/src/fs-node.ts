// Node.js の実ファイルシステムを VirtualFS として提供するアダプター（ブラウザー向けバンドルには入れない）。
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse as parsePath, resolve, sep } from "node:path";
import type { FileIdentity, VirtualFS } from "./fs.ts";

export function nodeFs(): VirtualFS {
  return {
    cwd: () => process.cwd(),
    resolve,
    realpath: realpathSync.native,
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
      return { file: p, read: () => readFileSync(p, "utf8") };
    },
    identity(p: string): FileIdentity {
      return {
        entry: `host:${join(realpathSync.native(dirname(p)), basename(p))}`,
        target: `host:${realpathSync.native(p)}`,
      };
    },
  };
}

/** 未作成の親も扱い、.. より先に既存のリンクを OS で解く。字面での絶対化はしない。 */
export function canonicalFile(path: string): string {
  const absolute = isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`;
  let current = parsePath(absolute).root;
  for (const part of absolute.slice(current.length).split(sep).filter(Boolean)) {
    const candidate = `${current}${sep}${part}`;
    try { current = realpathSync.native(candidate); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      current = resolve(current, part);
    }
  }
  return current;
}
