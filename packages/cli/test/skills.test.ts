// kumu skills のテスト: 同梱バンドルの鮮度、エージェント自動検出、重複統合、安全性、冪等性。
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

test.each(["claude", "codex"])("%s プラグインでも同梱スキルがすべて見つかる", (agent) => {
  const file = join(import.meta.dir, "../../../skills", `.${agent}-plugin`, "plugin.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  expect(manifest.skills.sort()).toEqual([...readSkillBundle().keys()].map((name) => `./${name}`).sort());
});

test.each(["kumu-mode", "kumu-arena", "kumu-prototype", "kumu-help", "setup-kumu", "kumu-recipes", "kumu-review", "kumu-reader-review", "kumu-japanese-review"])("%s は自動選択の対象になり、見本は独立したスキルとして探索されない", name => {
  const files = readSkillBundle().get(name)!.files;
  const skill = Buffer.from(files.get("SKILL.md")!).toString();
  expect(Bun.YAML.parse(skill.split("---\n")[1]!)).toEqual({ name, description: expect.any(String) });
  expect(files.has("agents/openai.yaml")).toBe(false);
  expect([...files.keys()].filter(path => path.endsWith("/SKILL.md"))).toEqual([]);
});

test("委任経路から共通指示を解決でき、再委任と初見読者の境界を配布する", () => {
  const bundle = readSkillBundle();
  const mode = bundle.get("kumu-mode")!.files;
  const worker = Buffer.from(mode.get("worker.md")!).toString();
  expect(worker).toContain("skill://kumu/kumu-mode/worker.md");
  expect(worker).toContain("every authorized child");
  expect(worker).toContain("No answer key, brief, source, explanations, recipes");
  const agent = readFileSync(join(import.meta.dir, "../../../skills/agents/kumu-agent.md"), "utf8");
  expect(Buffer.from(mode.get("agents/kumu-agent.md")!).toString()).toBe(agent);
  expect(Bun.YAML.parse(agent.split("---\n")[1]!)).toMatchObject({ name: "kumu-agent", model: "inherit" });
  for (const path of ["kumu-mode/SKILL.md", "kumu-arena/SKILL.md", "kumu-prototype/SKILL.md", "kumu-review/SKILL.md",
    "kumu-core/references/ledger.md", "kumu-recipes/references/recipes.md"]) {
    const [name, ...parts] = path.split("/");
    const text = Buffer.from(bundle.get(name!)!.files.get(parts.join("/"))!).toString();
    const link = text.match(/\[worker\.md\]\(([^)]+)\)/)?.[1];
    expect(new URL(link!, `skill://kumu/${path}`).href, path)
      .toBe("skill://kumu/kumu-mode/worker.md#every-delegation-including-re-delegation");
  }
});

test("新規資料の作成時は共通のレシピ選択手順を参照する", () => {
  const skills = readSkillBundle();
  const selection = Buffer.from(skills.get("kumu-recipes")!.files.get("SKILL.md")!).toString();
  for (const term of ["## Select recipes", "recipes_list", "recipes_read", "nothing matches", "reason", "minor edits"])
    expect(selection).toContain(term);
  for (const name of ["kumu-slides", "kumu-docs", "kumu-canvas", "kumu-mode"])
    expect(Buffer.from(skills.get(name)!.files.get("SKILL.md")!).toString()).toContain("kumu-recipes/SKILL.md#select-recipes");
});

test("kumu-mode から各手順とすべてのスキルの Markdown を同梱ファイルだけでたどれる", () => {
  const bundle = readSkillBundle();
  expect(bundle.has("kumu")).toBe(false);
  const menu = Buffer.from(bundle.get("kumu-mode")!.files.get("SKILL.md")!).toString();
  expect(menu).toContain("../kumu-prototype/SKILL.md");
  const prototype = Buffer.from(bundle.get("kumu-prototype")!.files.get("SKILL.md")!).toString();
  expect(prototype).toContain("../kumu-arena/SKILL.md#cross-judge-and-pick");
  expect(Buffer.from(bundle.get("kumu-arena")!.files.get("SKILL.md")!).toString()).toContain("## Cross-judge and pick");
  const routes = [...menu.matchAll(/^\| .*\(playbooks\/([a-z-]+)\.md\)/gm)].map(match => match[1]);
  expect(routes.sort()).toEqual([
    "comparison", "delivery", "executive-brief", "explanation", "pickup", "proposal", "rebuild",
    "rehearsal", "report", "research-to-deck", "review", "revision", "workshop",
  ]);
  const visited = new Set(["/kumu-mode/SKILL.md"]);
  for (const route of routes) {
    const page = bundle.get("kumu-mode")!.files.get(`playbooks/${route}.md`)!;
    expect(Buffer.from(page).toString().includes("../../kumu-arena/SKILL.md"), route)
      .toBe(!["review", "delivery", "pickup", "rehearsal"].includes(route!));
  }
  for (const path of visited) {
    const [, name, ...parts] = path.split("/");
    const file = bundle.get(name!)?.files.get(parts.join("/"));
    expect(file, path).toBeDefined();
    if (parts[0] === "references" || parts[0] === "examples") continue;
    for (const match of Buffer.from(file!).toString().matchAll(/\]\(([^)]+\.md)(?:#[^)]*)?\)/g)) {
      const target = new URL(match[1]!, `skill://kumu${path}`);
      if (target.protocol === "skill:") visited.add(target.pathname);
    }
  }
  for (const name of bundle.keys()) expect(visited).toContain(`/${name}/SKILL.md`);
});

test("最終配布の手順は社外向け lint を出力経路の前に要求する", () => {
  const delivery = Buffer.from(readSkillBundle().get("kumu-mode")!.files.get("playbooks/delivery.md")!).toString();
  expect(delivery).toContain("Before exporting or publishing, run `kumu lint deck.json --external` for an external audience");
  expect(delivery).toContain("or `kumu lint deck.json` for internal use");
  expect(delivery).toContain("Resolve disclosure errors before delivery");
  expect(delivery.indexOf("kumu lint deck.json --external")).toBeLessThan(delivery.indexOf("## Outputs"));
});

test("試作の入口は自動生成前に方針を確認し、明示的なローカル試作だけを例外にする", () => {
  const bundle = readSkillBundle();
  const prototype = Buffer.from(bundle.get("kumu-prototype")!.files.get("SKILL.md")!).toString();
  const gate = prototype.indexOf("Before defining hypotheses or building alternatives, check");
  expect(gate).toBeGreaterThanOrEqual(0);
  expect(gate).toBeLessThan(prototype.indexOf("## Define the test before drawing"));
  expect(prototype).toContain("Automatic prototypes are allowed only under `adaptive`");
  expect(prototype).toContain("Under `explicit` or `off`, use one design unless the user explicitly requests local mockups");
  expect(prototype).toContain("`off` still forbids Arena");
  expect(Buffer.from(bundle.get("kumu-mode")!.files.get("production.md")!).toString())
    .toContain("Check the policy before generating alternatives, not just before judging them");
  expect(Buffer.from(bundle.get("setup-kumu")!.files.get("SKILL.md")!).toString())
    .toContain("Apply the policy before generating any alternatives");
});

test("parseAgents はカンマ区切り・all・重複除去と未知名の近い候補を扱う", () => {
  expect(parseAgents(["claude,codex", "claude"])).toEqual(["claude", "codex"]);
  expect(parseAgents(["all"])).toEqual([...AGENT_NAMES]);
  expect(() => parseAgents(["claud"])).toThrow("Unknown agent: claud (did you mean claude?)");
  expect(() => parseAgents(["  "])).toThrow("Empty --agent");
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
    expect(inspectedOld[0]!.outdated.map(s => s.skill)).toEqual(first.skills);
    expect(inspectedOld[0]!.outdated[0]!.installedVersion).toBe("0.4.1");

    // 未編集の管理済みコピーだけを更新する
    const updated = installSkills({ scope: "user", home, cwd, which: () => null, version: "0.4.2" });
    expect(updated.targets[0]!.results.every((r) => r.status === "updated")).toBe(true);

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
    expect(() => installSkills({ out: out2, version: "0.4.2" })).toThrow("unmanaged or locally modified");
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
    expect(existsSync(join(dest, "kumu-mode/playbooks/proposal.md"))).toBe(true);
    for (const file of ["SKILL.md", "references/recipes.md", "references/feedback.md", "references/dreaming.md"])
      expect(existsSync(join(dest, "kumu-recipes", file))).toBe(true);
    expect(() => installSkills({ out: dest, agents: ["claude"] })).toThrow("Use --out without --agent or --scope");
    expect(() => installSkills({ out: dest, scope: "project" })).toThrow("Use --out without --agent or --scope");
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
    const { skills } = installSkills({ out: source, version: "0.4.2" });
    for (const name of skills) {
      symlinkSync(join(source, name), join(target, name));
    }
    const inspect = () => inspectInstalledSkills({ home, cwd, which: () => null, version: "0.4.2" })[0]!;
    expect(inspect().installed).toEqual(skills);
    expect(inspect().outdated).toEqual([]);
    expect(inspect().symlinked).toEqual(skills);
    installSkills({ out: source, version: "0.4.1" });
    expect(inspect().outdated.map(s => s.skill)).toEqual(skills);
    installSkills({ out: source, version: "0.4.2" });
    writeFileSync(join(source, "kumu-slides", "SKILL.md"), "changed");
    expect(inspect().outdated.map((s) => s.skill)).toEqual(["kumu-slides"]);
    rmSync(join(source, "kumu-docs"), { recursive: true });
    rmSync(join(source, "kumu-slides-composers"), { recursive: true });
    writeFileSync(join(source, "kumu-slides-composers"), "file");
    expect(inspect().missing).toEqual(["kumu-docs", "kumu-slides-composers"]);
    expect(() => installSkills({ home, cwd, which: () => null })).toThrow("symlink");
    expect(readFileSync(join(source, "kumu-slides", "SKILL.md"), "utf8")).toBe("changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["unmanaged", "edited", "added", "symlink", "stamp"])("%s の既存スキルを削除せず、他のスキルも更新しない", (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-preserve-"));
  try {
    const out = join(dir, "out"), skill = join(out, "kumu-slides");
    if (kind === "unmanaged") {
      mkdirSync(skill, { recursive: true });
      writeFileSync(join(skill, "SKILL.md"), "local skill");
      writeFileSync(join(skill, "notes.md"), "local notes");
    } else {
      installSkills({ out, version: "0.4.1" });
      if (kind === "edited") writeFileSync(join(skill, "SKILL.md"), "edited");
      if (kind === "added") writeFileSync(join(skill, "notes.md"), "local notes");
      if (kind === "symlink") symlinkSync(join(dir, "missing"), join(skill, "local-link"));
      if (kind === "stamp") writeFileSync(join(skill, SKILL_STAMP), JSON.stringify({ version: "0.4.1", skill: "other", sha256: "wrong" }));
    }
    const before = readFileSync(join(skill, "SKILL.md"), "utf8");
    for (const dryRun of [true, false]) {
      expect(() => installSkills({ out, version: "0.4.2", dryRun })).toThrow("unmanaged or locally modified");
      expect(readFileSync(join(skill, "SKILL.md"), "utf8")).toBe(before);
      if (kind === "unmanaged") expect(existsSync(join(out, "kumu-docs"))).toBe(false);
      else expect(JSON.parse(readFileSync(join(out, "kumu-docs", SKILL_STAMP), "utf8")).version).toBe("0.4.1");
      if (kind === "unmanaged" || kind === "added") expect(readFileSync(join(skill, "notes.md"), "utf8")).toBe("local notes");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("配置先の親がファイルや切れたリンクなら dry-run と実配置の両方で全書き込みより前に止まる", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-parent-"));
  try {
    const home = join(dir, "home"), cwd = join(dir, "proj");
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(cwd);
    writeFileSync(join(home, ".cursor"), "keep");
    const broken = join(dir, "broken");
    symlinkSync(join(dir, "missing"), broken);
    for (const dryRun of [true, false]) {
      expect(() => installSkills({ home, cwd, agents: ["claude", "cursor"], dryRun })).toThrow("parent");
      expect(existsSync(join(home, ".claude", "skills"))).toBe(false);
      expect(() => installSkills({ out: broken, dryRun })).toThrow("link");
    }
    expect(readFileSync(join(home, ".cursor"), "utf8")).toBe("keep");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex の user スキルは agents と同じ .agents/skills に一度だけ配置する", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skills-codex-"));
  try {
    const home = join(dir, "home"), cwd = join(dir, "proj");
    mkdirSync(join(home, ".codex"), { recursive: true });
    mkdirSync(join(home, ".agents"));
    mkdirSync(cwd);
    const result = installSkills({ home, cwd, which: () => null });
    expect(result.targets).toHaveLength(1);
    expect(result.targets[0]!.agents).toEqual(["codex", "agents"]);
    expect(result.targets[0]!.dir).toBe(realpathSync(join(home, ".agents", "skills")));
    expect(existsSync(join(home, ".codex", "skills"))).toBe(false);
    expect(inspectInstalledSkills({ home, cwd, which: () => null })[0]!.missing).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
