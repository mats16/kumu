// リポジトリの skills/ を単一の圧縮バンドル（packages/cli/assets/skills.bundle）にまとめる。
// skills/ を直したら回す: bun packages/cli/tools/gen_skills.ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { deflateRawSync } from "node:zlib";

export type EncodedSkillBundle = Record<string, Record<string, string>>;

const IGNORE = new Set([".DS_Store", "node_modules", "tmp"]);

function walk(dir: string, base: string, out: Record<string, string>): void {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const e of entries) {
    if (IGNORE.has(e.name) || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out[relative(base, p).replace(/\\/g, "/")] = readFileSync(p).toString("base64");
  }
}

/** skillsDir 配下（SKILL.md を持つフォルダ）を、OS に依存しない決定的な形でまとめる。 */
export function collectSkills(skillsDir: string): EncodedSkillBundle {
  const out: EncodedSkillBundle = {};
  const dirs = readdirSync(skillsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(skillsDir, e.name, "SKILL.md")))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, "en"));
  for (const name of dirs) {
    const files: Record<string, string> = {};
    walk(join(skillsDir, name), join(skillsDir, name), files);
    out[name] = files;
  }
  return out;
}

export function encodeSkillsBundle(skillsDir: string): Buffer {
  return deflateRawSync(Buffer.from(JSON.stringify(collectSkills(skillsDir)), "utf8"), { level: 9 });
}

if (import.meta.main) {
  const root = join(import.meta.dir, "../../..");
  const skillsDir = join(root, "skills");
  const themes = join(root, "packages/slides-html/src/themes");
  // 既存原稿への暗黙の適用は配色だけ。配布する各テーマは単独で組めるようにする。
  const base = readFileSync(join(themes, "base.css"), "utf8");
  for (const file of readdirSync(themes).filter(f => f.endsWith(".css") && f !== "base.css")) {
    const palette = readFileSync(join(themes, file), "utf8");
    writeFileSync(join(skillsDir, "kumu-slides/examples/html", file), palette + "\n" + base);
  }
  const out = join(root, "packages/cli/assets/skills.bundle");
  mkdirSync(dirname(out), { recursive: true });
  const data = encodeSkillsBundle(skillsDir);
  writeFileSync(out, data);
  const count = Object.values(collectSkills(skillsDir)).reduce((n, m) => n + Object.keys(m).length, 0);
  console.log(`${out} を書いた（${Object.keys(collectSkills(skillsDir)).length} スキル・${count} ファイル・${data.length} bytes）`);
}
