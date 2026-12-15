import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import type { VirtualFS } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { KumuError } from "@kumu/core/errors";

export class ConflictError extends KumuError {}
export class ForbiddenError extends KumuError {}

export const sha256 = (text: string | Uint8Array): string => `sha256:${createHash("sha256").update(text).digest("hex")}`;

export function importLocalModule(f: string): Promise<Record<string, unknown>> {
  // 共有ホストではプレビューを開き直しても ESM のキャッシュが残る。
  const url = pathToFileURL(f);
  url.searchParams.set("revision", sha256(readFileSync(f)));
  // Node の CommonJS キャッシュはクエリを含まない実パスがキー。
  if (!process.versions.bun) delete createRequire(import.meta.url).cache[realpathSync(f)];
  // Bun は file: URL のクエリをモジュールの識別に使わない。
  return import(process.versions.bun ? f + url.search : url.href);
}

// 同じ組版の中で原稿を読み直すときは、保存をまたいでも最初の内容と実体パスでそろえる。
export function snapshotFs(base = nodeFs()): VirtualFS {
  const files = new Map<string, { target: string; bytes: Uint8Array } | { error: unknown }>();
  const readBytes = (file: string) => {
    // link/.. はリンク先の親を指すので、字面で正規化しない。
    let entry = files.get(file);
    if (!entry) {
      try {
        const target = base.realpath(file);
        entry = { target, bytes: base.readBytes(target) };
      } catch (error) { entry = { error }; }
      files.set(file, entry);
    }
    if ("error" in entry) throw entry.error;
    return entry.bytes;
  };
  const readText = (file: string) => Buffer.from(readBytes(file)).toString("utf8");
  return {
    ...base, readBytes, readText,
    textSource: file => ({ file, read: () => readText(file) }),
    realpath(file) {
      const entry = files.get(file);
      return entry && "target" in entry ? entry.target : base.realpath(file);
    },
  };
}

/** 同じパスの差し替えと、探索先に後からファイルができた場合の両方を検出する。 */
export class SourceInputs extends Map<string, string | null> {
  private stamp(file: string) {
    try { return realpathSync.native(file) + "\0" + sha256(readFileSync(file)); }
    catch { return null; }
  }
  record(file: string) {
    if (!this.has(file)) this.set(file, this.stamp(file));
  }
  /** 非同期の描画中に参照先が変わっても、最初に読んだ版と比較する。 */
  tracking(read: Set<string>) {
    const inputs = this;
    return new class extends Set<string> {
      override add(path: string) {
        read.add(path);
        inputs.record(path);
        return this;
      }
    }();
  }
  changed() {
    for (const [path, stamp] of this) if (this.stamp(path) !== stamp) return true;
    return false;
  }
}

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
