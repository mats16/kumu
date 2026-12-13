import { KumuError } from "@kumu/core/errors";
import type { Args } from "./args.ts";
import { resolveRootDir } from "./root-dir.ts";
import { out } from "./runtime.ts";
import { createCatalog } from "./search/catalog.ts";

export function indexCommand(a: Args) {
  if (a.pos.length > 1 || a.bools.size > 1) throw new KumuError("index の範囲は --root-dir で指定する。--status・--rebuild・--remove は併用できない");
  const dir = resolveRootDir(a), catalog = createCatalog();
  const report = a.bools.has("--status") ? catalog.indexStatus(dir)
    : a.bools.has("--remove") ? catalog.removeFromIndex(dir) : catalog.syncIndex(dir, a.bools.has("--rebuild"));
  if (report.errors.length) process.exitCode = 1;
  out(report);
}
