// kumu skills のテスト: 同梱バンドルの鮮度、エージェント自動検出、重複統合、安全性、冪等性。
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { AGENT_NAMES, detectAgents, inspectInstalledSkills, installSkills, parseAgents, readSkillBundle, SKILL_STAMP } from "../src/skills.ts";
import { collectSkills } from "../tools/gen_skills.ts";

test("同梱した skills.bundle はリポジトリの skills/ と完全に一致する", () => {
  const repoSkills = collectSkills(join(import.meta.dir, "../../..","skills"));
  const bundled = readSkillBundle();
  expect([...bundled.keys()]).toEqual(Object.keys(repoSkills));
  for (const [skill, expected] of Object.entries(repoSkills)) {
    const entry = bundled.get(skill);
    expect(entry).toBeDefined();
    expect([...entry!.files.keys()].sort()).toEqual(Object.keys(expected).sort());
    for (const [rel, b64] of Object.entries(expected)) {
      const got = Buffer.from(entry!.files.get(rel)!).toString("base64");
      if (got !== b64) {
        throw new Error(`skills/${skill}/${rel} が packages/cli/assets/skills.bundle と食い違っている。bun packages/cli/tools/gen_skills.ts を再実行する`);
      }
    }
  }
});

test("parseAgents はカンマ区切り・all・重複除去と未知名の近い候補を扱う", () => {
  expect(parseAgents(["claude,codex", "claude"])).toEqual(["claude", "codex"]);
  expect(parseAgents(["all"])).toEqual([...AGENT_NAMES]);
  expect(() => parseAgents(["claud"])).toThrow("知らないエージェント: claud（claude のことなら、そう書く）");
  expect(() => parseAgents(["  "])).toThrow("--agent の値が空");
});

test("user / project スコープのエージェント自動検出とシンボリックリンク統合が動く", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-detect-"));
  try {
    const home = join(dir, "home"), cwd = join(dir, "proj");
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(home, ".cursor"), { recursive: true });
    mkdirSync(join(cwd, ".agents", "skills"), { recursive: true });
    mkdirSync(join(cwd, ".claude"), { recursive: true });
    symlinkSync("../.agents/skills", join(cwd, ".claude", "skills"));
    mkdirSync(join(cwd, ".github"), { recursive: true });
    writeFileSync(join(cwd, ".github", "copilot-instructions.md"), "");

    expect(detectAgents("user", { home, cwd, which: (c) => (c === "gemini" ? "/usr/local/bin/gemini" : null) })).toEqual(["claude", "cursor", "gemini"]);
    expect(detectAgents("project", { home, cwd, which: () => null })).toEqual(["claude", "copilot", "agents"]);

    // .claude/skills -> ../.agents/skills は 1 つの実ディレクトリにまとまる
    const dry = installSkills({ scope: "project", dryRun: true, home, cwd, which: () => null, version: "0.4.2" });
    expect(dry.targets.length).toBe(2);
    const shared = dry.targets.find((t) => t.agents.includes("claude"))!;
    expect(shared.agents).toEqual(["claude", "agents"]);
    expect(existsSync(join(cwd, ".agents", "skills", "kumu-slides"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("検出されたエージェントがないときは勝手に作らず直し方を示して止める", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-none-"));
  try {
    const home = join(dir, "home"), cwd = join(dir, "proj");
    mkdirSync(home); mkdirSync(cwd);
    expect(() => installSkills({ scope: "user", home, cwd, which: () => null })).toThrow("--agent claude");
    expect(() => installSkills({ scope: "project", home, cwd, which: () => null })).toThrow("--agent claude");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("配置・再実行（unchanged）・版更新（updated）・doctor 向けの配置検査が一貫する", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-lifecycle-"));
  try {
    const home = join(dir, "home"), cwd = join(dir, "proj");
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(cwd);

    // 初回配置
    const first = installSkills({ scope: "user", home, cwd, which: () => null, version: "0.4.1" });
    expect(first.targets).toHaveLength(1);
    expect(first.targets[0]!.results.every((r) => r.status === "installed")).toBe(true);
    const stampPath = join(home, ".claude", "skills", "kumu-slides", SKILL_STAMP);
    expect(JSON.parse(readFileSync(stampPath, "utf8")).version).toBe("0.4.1");

    // 同じ版で再実行 → unchanged
    const second = installSkills({ scope: "user", home, cwd, which: () => null, version: "0.4.1" });
    expect(second.targets[0]!.results.every((r) => r.status === "unchanged")).toBe(true);

    // CLI が 0.4.2 に上がった状態で検査 → outdated を検知
    const inspectedOld = inspectInstalledSkills({ home, cwd, which: () => null, version: "0.4.2" });
    expect(inspectedOld[0]!.outdated.length).toBe(3);
    expect(inspectedOld[0]!.outdated[0]!.installedVersion).toBe("0.4.1");

    // 0.4.2 で更新 → updated、余計な旧ファイルも掃除される
    writeFileSync(join(home, ".claude", "skills", "kumu-slides", "stale.md"), "old");
    const updated = installSkills({ scope: "user", home, cwd, which: () => null, version: "0.4.2" });
    expect(updated.targets[0]!.results.every((r) => r.status === "updated")).toBe(true);
    expect(existsSync(join(home, ".claude", "skills", "kumu-slides", "stale.md"))).toBe(false);

    // 更新後の検査 → outdated ゼロ
    const inspectedNew = inspectInstalledSkills({ home, cwd, which: () => null, version: "0.4.2" });
    expect(inspectedNew[0]!.outdated).toEqual([]);
    expect(inspectedNew[0]!.missing).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("シンボリックリンクや無関係な既存フォルダは上書きせずに止め、途中状態を残さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-safe-"));
  try {
    const out1 = join(dir, "out-symlink"), real = join(dir, "real-skill");
    mkdirSync(out1, { recursive: true });
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, "SKILL.md"), "original");
    symlinkSync(real, join(out1, "kumu-slides"));
    expect(() => installSkills({ out: out1, version: "0.4.2" })).toThrow(KumuError);
    expect(readFileSync(join(real, "SKILL.md"), "utf8")).toBe("original");
    // 事前検査で止まるため、前の順の kumu-docs も書かれていない
    expect(existsSync(join(out1, "kumu-docs"))).toBe(false);

    const out2 = join(dir, "out-unrelated");
    mkdirSync(join(out2, "kumu-slides"), { recursive: true });
    writeFileSync(join(out2, "kumu-slides", "notes.txt"), "keep me");
    expect(() => installSkills({ out: out2, version: "0.4.2" })).toThrow("kumu のスキルではない既存のフォルダ");
    expect(readFileSync(join(out2, "kumu-slides", "notes.txt"), "utf8")).toBe("keep me");
    expect(existsSync(join(out2, "kumu-docs"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--out で任意のフォルダに配置でき、--agent・--scope との併用は拒否される", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-out-"));
  try {
    const dest = join(dir, "custom");
    const r = installSkills({ out: dest, version: "0.4.2" });
    expect(r.scope).toBe("custom");
    expect(existsSync(join(dest, "kumu-slides", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dest, "kumu-docs", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dest, "kumu-slides-composers", "SKILL.md"))).toBe(true);
    expect(() => installSkills({ out: dest, agents: ["claude"] })).toThrow("--out は --agent・--scope と一緒に書けない");
    expect(() => installSkills({ out: dest, scope: "project" })).toThrow("--out は --agent・--scope と一緒に書けない");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("スキルのリンク先も版と内容を確かめ、切れたリンクやファイルへのリンクを未配置にする", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-linked-"));
  try {
    const home = join(dir, "home"), cwd = join(dir, "proj"), source = join(dir, "source");
    const target = join(home, ".claude", "skills");
    mkdirSync(target, { recursive: true });
    mkdirSync(cwd);
    installSkills({ out: source, version: "0.4.2" });
    for (const name of ["kumu-docs", "kumu-slides", "kumu-slides-composers"]) {
      symlinkSync(join(source, name), join(target, name));
    }
    const inspect = () => inspectInstalledSkills({ home, cwd, which: () => null, version: "0.4.2" })[0]!;
    expect(inspect().installed).toHaveLength(3);
    expect(inspect().outdated).toEqual([]);
    expect(inspect().symlinked).toHaveLength(3);
    installSkills({ out: source, version: "0.4.1" });
    expect(inspect().outdated).toHaveLength(3);
    installSkills({ out: source, version: "0.4.2" });
    writeFileSync(join(source, "kumu-slides", "SKILL.md"), "changed");
    expect(inspect().outdated.map((s) => s.skill)).toEqual(["kumu-slides"]);
    rmSync(join(source, "kumu-docs"), { recursive: true });
    rmSync(join(source, "kumu-slides-composers"), { recursive: true });
    writeFileSync(join(source, "kumu-slides-composers"), "file");
    expect(inspect().missing).toEqual(["kumu-docs", "kumu-slides-composers"]);
    expect(() => installSkills({ home, cwd, which: () => null })).toThrow("シンボリックリンク");
    expect(readFileSync(join(source, "kumu-slides", "SKILL.md"), "utf8")).toBe("changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
