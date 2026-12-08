// Node.js の実ファイルシステムを VirtualFS として提供するアダプター（ブラウザー向けバンドルには入れない）。
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { FileIdentity, VirtualFS } from "./read.ts";

export function nodeFs(): VirtualFS {
  return {
    cwd: () => process.cwd(),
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
