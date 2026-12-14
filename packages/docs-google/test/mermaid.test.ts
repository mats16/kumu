// mermaid の図を描く mermaidPng。npx を PATH の偽物に替え、mermaid-cli も回線も使わずに、呼び方・置き場所・失敗の知らせ方を見る。
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { MERMAID_CLI, MERMAID_DIR, mermaidPng } from "../src/mermaid.ts";
import { defaultTheme } from "@kumu/docs-core/theme";

const realPath = process.env.PATH, realErr = process.stderr.write;
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-docs-mermaid-test-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  process.env.PATH = realPath;
  process.stderr.write = realErr;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** 受けた引数を log に 1 行ずつ書き、body を実行する npx を PATH に置く */
function fakeNpx(body: string): string {
  const bin = tmp(), log = join(bin, "log");
  writeFileSync(join(bin, "npx"), `#!/bin/sh\necho "$@" >> '${log}'\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done\n${body}\n`);
  chmodSync(join(bin, "npx"), 0o755);
  process.env.PATH = bin;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  return log;
}

test("mermaidPng: 版を固定した mermaid-cli で描き、mermaid/<指紋>.png に置く。同じ図は描き直さない", () => {
  const log = fakeNpx(`printf PNG > "$out"`), base = tmp(), t = defaultTheme();
  const out = mermaidPng("flowchart LR; A --> B", t, base);
  expect(out).toMatch(new RegExp(`^${MERMAID_DIR}/[0-9a-f]{12}\\.png$`));
  expect(readFileSync(join(base, out), "utf8")).toBe("PNG");
  expect(existsSync(join(base, out) + ".tmp")).toBe(false);
  expect(readFileSync(log, "utf8")).toStartWith(`-y ${MERMAID_CLI} -i `);
  expect(mermaidPng("flowchart LR; A --> B", t, base)).toBe(out);
  expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(1);
  expect(mermaidPng("flowchart LR; A --> C", t, base)).not.toBe(out); // 図が変われば指紋も変わる
});

test("mermaidPng: mermaid-cli が失敗すれば、図と mermaid-cli の出力を添えて KumuError で止め、何も置かない", () => {
  fakeNpx(`echo "Parse error on line 1" >&2; exit 1`);
  const base = tmp();
  expect(() => mermaidPng("flowchart ??", defaultTheme(), base)).toThrow(/Mermaid rendering failed[\s\S]*flowchart \?\?[\s\S]*Parse error on line 1/);
  expect(existsSync(join(base, MERMAID_DIR))).toBe(false);
});

test("mermaidPng: 終わりの状態が 0 でも PNG を書かなければ失敗として止める", () => {
  fakeNpx("exit 0");
  expect(() => mermaidPng("flowchart LR; A", defaultTheme(), tmp())).toThrow(KumuError);
});

test("mermaidPng: npx がなければ Node.js を入れるよう知らせる", () => {
  fakeNpx("");
  process.env.PATH = tmp(); // npx のない PATH
  expect(() => mermaidPng("flowchart LR; A", defaultTheme(), tmp())).toThrow(/requires Node\.js/);
});
