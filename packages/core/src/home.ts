// Node 専用。文書の設定とは別に、ツールのキャッシュと実行状態の保存先を決める。
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { KumuError } from "./errors.ts";

export function kumuHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.KUMU_HOME ? resolve(env.KUMU_HOME) : join(homedir(), ".kumu");
}
export const fontsCacheDir = (home = kumuHome()): string => join(home, "cache", "fonts");
export const iconsCacheDir = (home = kumuHome()): string => join(home, "cache", "icons");
export const iconsVerifiedPath = (home = kumuHome()): string => join(iconsCacheDir(home), "verified.txt");
export const fitCacheDir = (home = kumuHome()): string => join(home, "cache", "fit");
export const thumbnailsPacePath = (home = kumuHome()): string => join(home, "state", "thumbnails-pace");
export function slidesPlacedPath(pid: string, home = kumuHome()): string {
  if (!/^[A-Za-z0-9_-]+$/.test(pid)) throw new KumuError(`Invalid presentation ID ${pid}. Use only letters, digits, hyphens and underscores.`);
  return join(home, "cache", "slides", pid, "images.json");
}

/** 同じフォルダで置き換え、並列取得の途中のファイルを読ませない。 */
export function writeFileAtomic(file: string, data: string | Uint8Array, beforeRename?: () => void): void {
  mkdirSync(dirname(file), { recursive: true });
  let mode: number | undefined;
  try { mode = statSync(file).mode & 0o7777; }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, data, { flag: "wx", ...(mode === undefined ? {} : { mode }) });
    if (mode !== undefined) chmodSync(tmp, mode);
    beforeRename?.();
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
