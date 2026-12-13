import { mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { KumuError } from "@kumu/core/errors";
import { inputFile } from "@kumu/core/fs";
import { canonicalFile } from "@kumu/core/fs-node";
import { one, type Args } from "./args.ts";

export function resolveRootDir(a: Args) {
  const root = one(a, "--root-dir") ?? process.env.KUMU_ROOT_DIR ?? process.cwd();
  const path = root === "~" || root.startsWith("~/") ? homedir() + root.slice(1) : root;
  if (!path.trim() || (a.flags.get("--root-dir")?.length ?? 0) > 1) throw new KumuError("--root-dir にフォルダを 1 つ指定する");
  return inputFile(path, () => {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st && a.pos[0] === "live" && a.flags.has("--root-dir")) {
      mkdirSync(path, { recursive: true });
      return realpathSync.native(path);
    }
    if (!st && (a.bools.has("--status") || a.bools.has("--remove"))) return canonicalFile(path);
    if (!st?.isDirectory()) throw new KumuError(`${path} はフォルダではない。--root-dir に存在するフォルダを指定する`);
    return realpathSync.native(path);
  });
}
