import { assertPageRange } from "@kumu/slides-google/presentation/page-selection";
import { writeFileAtomic } from "@kumu/core/home";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { inputFile, readJson } from "@kumu/core/fs";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { resolveReferenceFile } from "./reference-file.ts";
import { refsDump } from "@kumu/core/refs-dump";
import { refsMerge, selectFacts } from "@kumu/core/refs-merge";
import { isRefsFile, referenceLinkKey, validateReferences, type ReferenceScope } from "@kumu/core/references";
import { attachOrigins } from "@kumu/core/origin";
import { resolveReferences } from "@kumu/slides-core/spec/references";
import type { Dict } from "@kumu/elements/theme";
import { one, type Args } from "./args.ts";
import { today, out } from "./runtime.ts";
import { need } from "./commands.ts";
import { pages } from "./slide-options.ts";
import { readDeckPages } from "./slide-pages.ts";

/** 台帳のファイル（refs/v1）を読んで確かめる。資料など台帳でないファイルは、台帳を渡すように止める */
export function readLedger(file: string): { file: string; scope: ReferenceScope } {
  // リンクの後の .. を字面で縮めず、読み込む実体を location の基準と一緒に保持する。
  const canonical = inputFile(file, () => realpathSync.native(file));
  const data = readJson(canonical, nodeFs());
  if (!isRefsFile(data)) throw new KumuError(`${file} is not a refs/v1 ledger. Pass the ledger file referenced by refs in the source.`);
  attachOrigins(data, canonical);
  return { file: canonical, scope: validateReferences(data, { file: canonical, pointer: "" }, file) };
}

export function dumpReferences(a: Args): void {
  need(a, 2);
  const sel = pages(a), input = readJson(a.pos[1]!, nodeFs());
  if (isRefsFile(input)) {
    if (sel) throw new KumuError("--pages selects pages from deck.json. Omit it when dumping a ledger alone.");
    return out(refsDump(null, { file: a.pos[1]!, today: today(), ledgers: [readLedger(a.pos[1]!)] }));
  }
  const { rows, referenceScopes: ledgers } = readDeckPages(a.pos[1]!), root = realpathSync.native(dirname(resolve(a.pos[1]!)));
  assertPageRange(sel, rows.length);
  const written = (json: Dict) => JSON.stringify(Object.fromEntries(Object.entries(json).filter(([k]) => !["apiVersion", "kind", "$schema"].includes(k))), null, 2);
  const units = rows.filter((r) => !sel || sel.includes(r.json.page)).map((r) => {
    const meta = resolveReferences(r.page, r.references).meta; // 組むときと同じ検証（型・未知の ID）で止める
    // spotlight は自分の JSON（text・authorNotes）と、事実と出典を持つ元のページの JSON を並べる
    const own = r.spot?.source;
    const base = { label: own?.file ? `Original page before overlay (${r.baseFile}, including factIds and citation):` : undefined, lang: "json", text: written(readJson(resolve(root, r.baseFile), nodeFs())) };
    return { name: `p${r.json.page}`, title: own?.file ? `${r.json.file}, spotlight` : r.json.file, factIds: meta?.factIds ?? [],
      parts: own?.file ? [{ lang: "json", text: written(own.json as Dict) }, base] : [{ ...base, label: undefined }] };
  });
  return out(refsDump(units, { file: a.pos[1]!, today: today(), filtered: !!sel, ledgers: ledgers.flatMap((l) => l.scope ? [{ scope: l.scope, origin: l.origin }] : []) }));
}

export function mergeReferences(a: Args): void {
  need(a, 2);
  const target = one(a, "--out");
  if (!target) throw new KumuError("Specify the output ledger with refs-merge --out <refs.json>. It can be one of the inputs.");
  // 出力先のフォルダーも、location と同じく実体（リンクを解いた場所）で比べて相対にする
  const files = a.pos.slice(1), outDir = inputFile(target, () => canonicalFile(dirname(target))), destination = join(outDir, basename(target));
  // 読めない入力が 1 つでもあれば、書き出す前に止める
  const inputs = files.map(readLedger);
  const dup = inputs.find((f, i) => inputs.findIndex((g) => g.file === f.file) !== i);
  if (dup) throw new KumuError(`Duplicate input: ${dup.file}. Pass it only once.`);
  const selection = one(a, "--facts"), rename = a.bools.has("--rename-conflicts");
  if (selection !== undefined) {
    if (inputs.length > 2) throw new KumuError("With --facts, pass one source ledger and optionally one base ledger before it.");
    const ids = selection.split(",").map(id => id.trim());
    if (ids.includes("") || a.flags.get("--facts")!.length > 1) throw new KumuError("Pass --facts once with comma-separated fact IDs, e.g. --facts F1,F2.");
    const source = inputs.at(-1)!;
    source.scope = selectFacts(source.scope, ids, source.file);
  }
  if ((rename || selection !== undefined) && lstatSync(destination, { throwIfNoEntry: false }) &&
      (destination !== inputs[0]!.file || (selection !== undefined && inputs.length === 1)))
    throw new KumuError(`Cannot replace "${target}". Use a new --out path or specify the same real file path as the first unfiltered input and --out. A symbolic link cannot be the output.`);
  const { refs, warnings, renamed } = refsMerge(inputs, (location, ledger) => {
    const url = /^[a-z][a-z\d+.-]*:\/\//i.test(location) && URL.canParse(location) ? new URL(location) : undefined;
    if (url && url.protocol !== "file:") return { location, key: `url:${referenceLinkKey(location)}` };
    const path = resolveReferenceFile(location, ledger);
    if (path) return { location: url || location.startsWith("~/") || isAbsolute(location) ? location : relative(outDir, path) || ".", key: `file:${path}` };
    // shortcut: / か拡張子があればパスとみなして警告する。会話のメモ（Interview: 定例）と見分けられない書き方が出たら、location の種類を台帳に持たせる
    return { location, key: `text:${location}`, unresolved: /[\\/]|\.[A-Za-z0-9]{1,5}$/.test(location) && dirname(ledger) !== outDir };
  }, rename);
  writeFileAtomic(destination, JSON.stringify(refs, null, 2) + "\n");
  for (const w of warnings) console.error(`Warning: ${w}`);
  return out({ file: target, inputs: files, sources: Object.keys(refs.sources).length, facts: Object.keys(refs.facts ?? {}).length, warnings, ...(rename && { renamed }) });
}
