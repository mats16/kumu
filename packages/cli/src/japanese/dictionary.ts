import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { KumuError } from "@kumu/core/errors";
import { kumuHome, writeFileAtomic } from "@kumu/core/home";

const version = "7.4.0", name = `lindera-ipadic-${version}.zip`;
const url = `https://github.com/lindera/lindera/releases/download/v${version}/${name}`;
const sha256 = "d8be5914eec88b9eb887a23f4084bb5f64c925ce809f828c9f1ecb2bf4a7aa1c";
export const dictionaryFile = () => join(kumuHome(), "dictionaries", name);
const valid = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") === sha256;

export async function downloadDictionary() {
  const file = dictionaryFile();
  try {
    if (existsSync(file) && valid(readFileSync(file))) return { file, sha256, downloaded: false };
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (!valid(data)) throw new Error("SHA-256 mismatch");
    writeFileAtomic(file, data);
    return { file, sha256, downloaded: true };
  } catch (e) {
    throw new KumuError(`Cannot download dictionary (${(e as Error).message}). Check connectivity to ${url} and write permissions for ${file}`);
  }
}

export function readDictionary(file: string) {
  const bytes = readFileSync(file);
  if (!valid(bytes)) throw new KumuError(`SHA-256 mismatch for ${file}. Download the dictionary again with kumu dict download`);
  return unzipSync(bytes);
}
