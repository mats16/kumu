// npm と単体バイナリで同じ依存の表示を使う。npm に許諾がない依存だけ、版を固定した原文で補う（docs/licenses.md）。
// 補いのファイルの先頭の `SPDX-License-Expression[ <target>]: <式>` は、その依存が持ち込む許諾全部の式で、package.json の license より優先する。
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import { NOT_SHIPPED, NoticeBook, sourceNotices } from "./source_notices.ts";

const root = join(import.meta.dir, "..");

// 深さ 0 の sep で切る
function split(e: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < e.length; i++) {
    if (e[i] === "(") depth++;
    else if (e[i] === ")") depth--;
    else if (depth === 0 && e.startsWith(sep, i)) { out.push(e.slice(start, i).trim()); start = i + sep.length; }
  }
  return [...out, e.slice(start).trim()];
}
// 全体が 1 組の括弧に入っているか
function wrapped(e: string): boolean {
  if (!e.startsWith("(")) return false;
  let depth = 0;
  for (let i = 0; i < e.length; i++) {
    if (e[i] === "(") depth++;
    else if (e[i] === ")" && --depth === 0) return i === e.length - 1;
  }
  return false;
}

// SPDX の式を AND でつなぎ、括弧を外して平らにし、同じ項（OR の並びが違うだけのものも）を 1 つにする
export function spdxAnd(...exprs: string[]): string {
  const terms = new Map<string, string>();
  const add = (e: string): void => {
    e = e.trim();
    while (wrapped(e)) e = e.slice(1, -1).trim();
    // OR の方が弱く結び付くので、その内側の AND は分解しない。
    const ors = split(e, " OR ");
    if (ors.length > 1) {
      const key = [...ors].sort().join(" OR ");
      if (!terms.has(key)) terms.set(key, `(${e})`);
      return;
    }
    const ands = split(e, " AND ");
    if (ands.length > 1) return ands.forEach(add);
    if (!terms.has(e)) terms.set(e, e);
  };
  exprs.forEach(add);
  return [...terms.values()].join(" AND ");
}

const SPDX_LINE = /^SPDX-License-Expression(?: (\S+))?: (.+)\n+/gm;
function supplementOf(file: string): { text: string; spdx: Map<string, string> } {
  const s = readFileSync(file, "utf8");
  return { text: s.replace(SPDX_LINE, "").trim(), spdx: new Map([...s.matchAll(SPDX_LINE)].map((m) => [m[1] ?? "", m[2]!])) };
}

// 書いたファイルの式を返す（npm は ""、バイナリは target ごと）
export function writeLicenses(output: string, binary = false): Map<string, string> {
  const seen = new Set<string>(), notices = new Map<string, string>(), exprs: string[] = ["MIT"], book = new NoticeBook("N");
  const deps = (p: { dependencies?: Record<string, string> }) => Object.keys(p.dependencies ?? {}).filter((d) => !d.startsWith("@kumu/") && !isBuiltin(d));
  function walk(name: string, from: string): void {
    let dir = from;
    while (!existsSync(join(dir, "node_modules", name, "package.json"))) {
      if (dir === dirname(dir)) throw new Error(`${name} が node_modules にない（bun install）`);
      dir = dirname(dir);
    }
    const at = join(dir, "node_modules", name);
    if (seen.has(at)) return;
    seen.add(at);
    const p = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
    const files = readdirSync(at, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice)([._-]|$)/i.test(f.name) && !f.parentPath.split(/[\\/]/).slice(at.split(/[\\/]/).length).includes("node_modules"))
      .map((f) => join(f.parentPath, f.name)).sort();
    const file = join(root, "tools/licenses", `${name.split("/").pop()}-${p.version}.txt`);
    if (["@resvg/resvg-wasm", "@jsquash/webp", "lindera-wasm", "@anthropic-ai/claude-agent-sdk"].includes(name) && !existsSync(file)) throw new Error(`${name}@${p.version} の組み込みコードの許諾を tools/licenses に補う必要がある（docs/licenses.md を参照）`);
    const supplement = existsSync(file) ? supplementOf(file) : undefined;
    const texts = files.map((f) => readFileSync(f, "utf8"));
    // 見出しのない補い（npm に入っていない LICENSE）は本文として扱い、gen_notices.ts の補いは書いたまま後ろに付ける
    const plain = supplement && !/^## /m.test(supplement.text);
    if (plain) texts.push(supplement.text);
    if (!texts.length) {
      const readme = readdirSync(at).find((f) => /^readme/i.test(f));
      const license = readme && readFileSync(join(at, readme), "utf8").match(/^## License\s*\n([\s\S]*)/im)?.[1]?.trim();
      if (license) texts.push(license);
    }
    if (!texts.length) throw new Error(`${name}@${p.version} の許諾を tools/licenses に補う必要がある`);
    const expr = supplement?.spdx.get("") ?? p.license;
    if (!expr) throw new Error(`${name}@${p.version} の SPDX の式を tools/licenses に補う必要がある`);
    exprs.push(expr);
    // まとめる JS の各ファイルにある著作権の表示も残す（型・source map は tarball に入らない）
    const sources = readdirSync(at, { recursive: true, encoding: "utf8" })
      .filter((f) => !/(^|[\\/])node_modules([\\/]|$)/.test(f) && !NOT_SHIPPED.test(f) && !/\.(map|d\.[cm]?ts)$/.test(f) && existsSync(join(at, f)) && !statSync(join(at, f)).isDirectory());
    texts.push(...sourceNotices(at, sources));
    notices.set(`${p.name}@${p.version}`, book.entries("##", [{ title: `${p.name}@${p.version} (${expr})`, texts }]) + (supplement && !plain ? `\n${supplement.text}\n` : ""));
    for (const d of deps(p)) walk(d, at);
  }
  for (const pkg of ["cli", "viewer", "ui", "elements", "canvas-core", "slides-core", "render", "slides-google", "docs-core", "docs-google", "google", "core"]) for (const d of deps(JSON.parse(readFileSync(join(root, "packages", pkg, "package.json"), "utf8")))) walk(d, join(root, "packages", pkg));
  const result = new Map<string, string>();
  if (binary) {
    const version = readFileSync(join(root, ".bun-version"), "utf8").trim();
    const bun = supplementOf(join(root, "tools/licenses", `bun-${version}.txt`));
    notices.set("Bun", `## Bun ${version}\n\n${bun.text}\n`);
    for (const [target, expr] of bun.spdx) result.set(target, spdxAnd(...exprs, expr));
  } else {
    result.set("", spdxAnd(...exprs));
  }
  const head = [...result].map(([t, e]) => `SPDX-License-Expression${t ? ` ${t}` : ""}: ${e}`).join("\n");
  const what = binary ? "standalone executable (kumu under MIT, bundled npm dependencies and Bun)" : "npm tarball (kumu under MIT and bundled dependencies)";
  const appendix = `## License texts for npm dependencies\n\nThe [N] references above point to these texts. Identical blocks appear once.\n\n${book.appendix("###")}`;
  writeFileSync(output, `# Bundled dependency licenses\n\nThe following license expressions cover all components in the ${what}.\n\n${head}\n\n${[...notices.values()].sort().join("\n")}\n${appendix}`);
  return result;
}

if (import.meta.main) writeLicenses(process.argv[2]!, process.argv[3] === "--binary");
