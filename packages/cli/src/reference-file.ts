import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalFile } from "@kumu/core/fs-node";

/** 出典の location が指す手元のファイル（search で台帳をまたいでまとめる鍵）。絶対パス・~/・file:// は在るかによらずファイルとみなし、
 *  相対パスは台帳の実体のフォルダから辿れるときだけ（会話のメモなどを同じ名前のファイルと取り違えないため） */
export function resolveReferenceFile(location: string, ledgerPath: string): string | undefined {
  let p: string;
  if (/^file:\/\//i.test(location)) { try { p = fileURLToPath(location); } catch { return undefined; } }
  else if (location.startsWith("~/")) p = `${homedir()}/${location.slice(2)}`;
  else if (isAbsolute(location)) p = location;
  else { p = `${dirname(ledgerPath)}/${location}`; if (!existsSync(p)) return undefined; }
  return canonicalFile(p);
}
