import { assertPageRange } from "@kumu/slides-google/presentation/page-selection";
import { writeFileAtomic } from "@kumu/core/home";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { inputFile, readJson } from "@kumu/core/fs";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { fileURLToPath } from "node:url";
import { refsDump } from "@kumu/core/refs-dump";
import { refsSearch } from "@kumu/core/refs-search";
import { refsMerge } from "@kumu/core/refs-merge";
import { isRefsFile, validateReferences, type ReferenceScope } from "@kumu/core/references";
import { sameLink } from "@kumu/core/reference-lint";
import { attachOrigins } from "@kumu/core/origin";
import { resolveReferences } from "@kumu/slides-core/spec/references";
import type { Dict } from "@kumu/elements/theme";
import { one, type Args } from "./args.ts";
import { today, out } from "./runtime.ts";
import { need, pages } from "./slide-options.ts";
import { readDeckPages } from "./slide-pages.ts";

/** 台帳のファイル（refs/v1）を読んで確かめる。資料など台帳でないファイルは、台帳を渡すように止める */
export function readLedger(file: string): { file: string; scope: ReferenceScope } {
  // リンクの後の .. を字面で縮めず、読み込む実体を location の基準と一緒に保持する。
  const canonical = inputFile(file, () => realpathSync.native(file));
  const data = readJson(canonical, nodeFs());
  if (!isRefsFile(data)) throw new KumuError(`${file} は台帳（apiVersion: refs/v1）ではない。資料が refs で指している台帳のファイルを渡す`);
  attachOrigins(data, canonical);
  return { file: canonical, scope: validateReferences(data, { file: canonical, pointer: "" }, file) };
}

/** 出典の location が指す手元のファイル（refs-search で台帳をまたいでまとめる鍵）。絶対パス・~/・file:// は在るかによらずファイルとみなし、
 *  相対パスは台帳のフォルダから辿れるときだけ（会話のメモなどを同じ名前のファイルと取り違えないため） */
function localFile(location: string, ledger: string): string | undefined {
  let p: string;
  if (/^file:\/\//i.test(location)) { try { p = fileURLToPath(location); } catch { return undefined; } }
  else if (location.startsWith("~/")) p = `${homedir()}/${location.slice(2)}`;
  else if (isAbsolute(location)) p = location;
  else { p = `${dirname(realpathSync.native(ledger))}/${location}`; if (!existsSync(p)) return undefined; }
  return canonicalFile(p);
}

/** dir の下の .json（名前順）。. で始まるフォルダ（.git・.kumu-render）と node_modules は台帳を置く場所ではないので読まない。シンボリックリンクはたどらない */
function jsonFiles(dir: string, unreadable: { file: string; message: string }[]): string[] {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch (e) { unreadable.push({ file: dir, message: `フォルダを読めない（${(e as Error).message}）` }); return []; }
  return entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap((d) =>
    d.name.startsWith(".") || d.name === "node_modules" ? [] : d.isDirectory() ? jsonFiles(join(dir, d.name), unreadable) : d.isFile() && d.name.endsWith(".json") ? [join(dir, d.name)] : []);
}

export function dumpReferences(a: Args): void {
  need(a, 2);
  const sel = pages(a), input = readJson(a.pos[1]!, nodeFs());
  if (isRefsFile(input)) {
    if (sel) throw new KumuError("--pages は deck.json のページを選ぶオプション。台帳だけのダンプでは使えない");
    return out(refsDump(null, { file: a.pos[1]!, today: today(), ledgers: [readLedger(a.pos[1]!)] }));
  }
  const { rows, referenceScopes: ledgers } = readDeckPages(a.pos[1]!), root = realpathSync.native(dirname(resolve(a.pos[1]!)));
  assertPageRange(sel, rows.length);
  const written = (json: Dict) => JSON.stringify(Object.fromEntries(Object.entries(json).filter(([k]) => !["apiVersion", "kind", "$schema"].includes(k))), null, 2);
  const units = rows.filter((r) => !sel || sel.includes(r.json.page)).map((r) => {
    const meta = resolveReferences(r.page, r.references).meta; // 組むときと同じ検証（型・未知の ID）で止める
    // spotlight は自分の JSON（text・authorNotes）と、事実と出典を持つ元のページの JSON を並べる
    const own = r.spot?.source;
    const base = { label: own?.file ? `覆う前の元のページ（${r.baseFile}。factIds と citation はこちら）:` : undefined, lang: "json", text: written(readJson(resolve(root, r.baseFile), nodeFs())) };
    return { name: `p${r.json.page}`, title: own?.file ? `${r.json.file}・spotlight` : r.json.file, factIds: meta?.factIds ?? [],
      parts: own?.file ? [{ lang: "json", text: written(own.json as Dict) }, base] : [{ ...base, label: undefined }] };
  });
  return out(refsDump(units, { file: a.pos[1]!, today: today(), filtered: !!sel, ledgers: ledgers.flatMap((l) => l.scope ? [{ scope: l.scope, origin: l.origin }] : []) }));
}

export function mergeReferences(a: Args): void {
  need(a, 2);
  const target = one(a, "--out");
  if (!target) throw new KumuError("refs-merge は書き出す台帳を --out <refs.json> で渡す（入力のどれかと同じでよい）");
  // 出力先のフォルダーも、location と同じく実体（リンクを解いた場所）で比べて相対にする
  const files = a.pos.slice(1), outDir = inputFile(target, () => canonicalFile(dirname(target))), destination = join(outDir, basename(target));
  // 読めない入力が 1 つでもあれば、書き出す前に止める
  const inputs = files.map(readLedger);
  const dup = inputs.find((f, i) => inputs.findIndex((g) => g.file === f.file) !== i);
  if (dup) throw new KumuError(`${dup.file} を 2 回渡している。1 回だけ渡す`);
  const { refs, warnings } = refsMerge(inputs, (location, ledger) => {
    const url = /^[a-z][a-z\d+.-]*:\/\//i.test(location) && URL.canParse(location) ? new URL(location) : undefined;
    if (url && url.protocol !== "file:") return { location, key: `url:${sameLink(location)}` };
    const path = localFile(location, ledger);
    if (path) return { location: url || location.startsWith("~/") || isAbsolute(location) ? location : relative(outDir, path) || ".", key: `file:${path}` };
    // shortcut: / か拡張子があればパスとみなして警告する。会話のメモ（Interview: 定例）と見分けられない書き方が出たら、location の種類を台帳に持たせる
    return { location, key: `text:${location}`, unresolved: /[\\/]|\.[A-Za-z0-9]{1,5}$/.test(location) && dirname(realpathSync.native(ledger)) !== outDir };
  });
  writeFileAtomic(destination, JSON.stringify(refs, null, 2) + "\n");
  for (const w of warnings) console.error(`警告: ${w}`);
  return out({ file: target, inputs: files, sources: Object.keys(refs.sources).length, facts: Object.keys(refs.facts ?? {}).length, warnings });
}

export function searchReferences(a: Args): void {
  need(a, 3);
  const [, query, ...paths] = a.pos as [string, string, ...string[]];
  if (!query.trim()) throw new KumuError("refs-search の語が空。探す語を 1 つ目の引数に書く（例: kumu refs-search \"Unity Catalog\" Customers Research）");
  const ledgers: { file: string; scope: ReferenceScope }[] = [], unreadable: { file: string; message: string }[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    if (!existsSync(p)) throw new KumuError(`${p} がない。台帳のファイルか、台帳を探すフォルダを渡す`);
    const named = !statSync(p).isDirectory();
    for (const file of named ? [p] : jsonFiles(p, unreadable)) {
      let text: string, canonical: string;
      try {
        canonical = realpathSync.native(file);
        if (seen.has(canonical)) continue;
        text = readFileSync(file, "utf8");
      }
      catch (e) { unreadable.push({ file, message: `ファイルを読めない（${(e as Error).message}）` }); continue; }
      let v: Dict | undefined;
      try { v = JSON.parse(text); } catch (e) {
        if (named || /refs\/v1|references\/v1|"kind"\s*:\s*"(?:refs|references)"/.test(text)) {
          seen.add(canonical);
          unreadable.push({ file, message: `JSON として読めない（${(e as Error).message}）` });
        }
        continue;
      }
      if (!isRefsFile(v)) {
        if (named) throw new KumuError(`${file} は台帳ではない。apiVersion: refs/v1 のファイルを渡す（資料が refs で指している台帳のファイル）`);
        continue;
      }
      seen.add(canonical);
      try {
        attachOrigins(v, resolve(file));
        ledgers.push({ file, scope: validateReferences(v, { file: resolve(file), pointer: "" }, file) });
      } catch (e) { unreadable.push({ file, message: (e as Error).message }); }
    }
  }
  return out(refsSearch({ query, ledgers, unreadable, localFile }));
}
