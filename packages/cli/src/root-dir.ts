import { mkdirSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { KumuError } from "@kumu/core/errors";
import { inputFile } from "@kumu/core/fs";
import { canonicalFile } from "@kumu/core/fs-node";
import { one, type Args } from "./args.ts";

export function resolveRootDir(a: Args, env = process.env, cwd = process.cwd()) {
  const root = one(a, "--root-dir") ?? env.KUMU_ROOT_DIR ?? cwd;
  return resolveProjectRoot(root, cwd, a);
}

export function resolveProjectRoot(root: string, cwd: string, a?: Args) {
  const path = root === "~" || root.startsWith("~/") ? homedir() + root.slice(1) : resolve(cwd, root);
  if (!root.trim() || (a?.flags.get("--root-dir")?.length ?? 0) > 1) throw new KumuError("Pass one directory to --root-dir");
  return inputFile(path, () => {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st && a?.pos[0] === "live" && a.flags.has("--root-dir")) {
      mkdirSync(path, { recursive: true });
      return realpathSync.native(path);
    }
    if (!st && a && (a.bools.has("--status") || a.bools.has("--remove"))) return canonicalFile(path);
    if (!st?.isDirectory()) throw new KumuError(`${path} is not a directory. Pass an existing directory to --root-dir`);
    return realpathSync.native(path);
  });
}
