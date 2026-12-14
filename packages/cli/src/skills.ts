// マルチエージェント向けのスキル配置（kumu skills）と配置状況の点検（doctor から再利用）。
import { createHash, randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { version as CLI_VERSION } from "../package.json";
import { SKILLS_BUNDLE } from "./skills-assets.ts";

export const SKILL_STAMP = ".kumu-skill.json";
export const AGENT_NAMES = ["claude", "codex", "cursor", "copilot", "gemini", "agents"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];
export type Scope = "user" | "project";

export type SkillStamp = { version: string; skill: string; sha256: string };
export type SkillEntry = { name: string; files: Map<string, Uint8Array>; sha256: string };
export type SkillBundle = Map<string, SkillEntry>;

type AgentDef = {
  userDir: (home: string) => string;
  projectDir: (cwd: string) => string;
  detectUser: (home: string, which: (cmd: string) => string | null) => boolean;
  detectProject: (cwd: string) => boolean;
};

const AGENT_DEFS: Record<AgentName, AgentDef> = {
  claude: {
    userDir: (h) => join(h, ".claude", "skills"),
    projectDir: (c) => join(c, ".claude", "skills"),
    detectUser: (h, which) => existsSync(join(h, ".claude")) || which("claude") !== null,
    detectProject: (c) => existsSync(join(c, ".claude")),
  },
  codex: {
    userDir: (h) => join(h, ".agents", "skills"),
    projectDir: (c) => join(c, ".agents", "skills"),
    detectUser: (h, which) => existsSync(join(h, ".codex")) || which("codex") !== null,
    detectProject: (c) => existsSync(join(c, ".codex")),
  },
  cursor: {
    userDir: (h) => join(h, ".cursor", "skills"),
    projectDir: (c) => join(c, ".cursor", "skills"),
    detectUser: (h) => existsSync(join(h, ".cursor")),
    detectProject: (c) => existsSync(join(c, ".cursor")),
  },
  copilot: {
    userDir: (h) => join(h, ".copilot", "skills"),
    projectDir: (c) => join(c, ".github", "skills"),
    detectUser: (h) => existsSync(join(h, ".copilot")),
    detectProject: (c) => existsSync(join(c, ".github", "skills")) || existsSync(join(c, ".github", "copilot-instructions.md")),
  },
  gemini: {
    userDir: (h) => join(h, ".gemini", "skills"),
    projectDir: (c) => join(c, ".gemini", "skills"),
    detectUser: (h, which) => existsSync(join(h, ".gemini")) || which("gemini") !== null,
    detectProject: (c) => existsSync(join(c, ".gemini")),
  },
  agents: {
    userDir: (h) => join(h, ".agents", "skills"),
    projectDir: (c) => join(c, ".agents", "skills"),
    detectUser: (h) => existsSync(join(h, ".agents")),
    detectProject: (c) => existsSync(join(c, ".agents")),
  },
};

/** PATH から実行可能ファイルを探す（外部プロセスを起こさずに済ませる）。 */
export function whichInPath(cmd: string, pathEnv: string = process.env.PATH ?? ""): string | null {
  for (const dir of pathEnv.split(delimiter).filter(Boolean)) {
    const p = join(dir, cmd);
    try {
      if (statSync(p).isFile()) {
        accessSync(p, constants.X_OK);
        return p;
      }
    } catch { /* 次を見る */ }
  }
  return null;
}

/** ファイル一覧の決定的な SHA-256。 */
export function hashSkillFiles(files: Map<string, Uint8Array>): string {
  const h = createHash("sha256");
  for (const name of [...files.keys()].sort((a, b) => a.localeCompare(b, "en"))) {
    h.update(name, "utf8");
    h.update("\0");
    h.update(files.get(name)!);
    h.update("\0");
  }
  return h.digest("hex");
}

/** 同梱したスキルバンドルを読む。 */
export function readSkillBundle(bundlePath: string = SKILLS_BUNDLE): SkillBundle {
  const raw = JSON.parse(inflateRawSync(readFileSync(bundlePath)).toString("utf8")) as Record<string, Record<string, string>>;
  const out: SkillBundle = new Map();
  for (const name of Object.keys(raw).sort((a, b) => a.localeCompare(b, "en"))) {
    const files = new Map<string, Uint8Array>();
    for (const [rel, b64] of Object.entries(raw[name]!)) files.set(rel, new Uint8Array(Buffer.from(b64, "base64")));
    out.set(name, { name, files, sha256: hashSkillFiles(files) });
  }
  return out;
}

/** 存在する最も深い親まで realpath して、シンボリックリンク経由の重複配置先を揃える。 */
function canonicalDir(dir: string): string {
  const abs = resolve(dir);
  const rest: string[] = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) return abs;
    rest.unshift(relative(parent, cur));
    cur = parent;
  }
  try {
    return join(realpathSync(cur), ...rest);
  } catch {
    return abs;
  }
}

export function agentSkillsDir(agent: AgentName, scope: Scope, env: { home?: string; cwd?: string } = {}): string {
  const home = env.home ?? homedir(), cwd = env.cwd ?? process.cwd();
  return scope === "user" ? AGENT_DEFS[agent].userDir(home) : AGENT_DEFS[agent].projectDir(cwd);
}

/** 対象スコープに存在するエージェントを検出する。 */
export function detectAgents(scope: Scope, env: { home?: string; cwd?: string; which?: (cmd: string) => string | null } = {}): AgentName[] {
  const home = env.home ?? homedir(), cwd = env.cwd ?? process.cwd(), which = env.which ?? whichInPath;
  return AGENT_NAMES.filter((a) => (scope === "user" ? AGENT_DEFS[a].detectUser(home, which) : AGENT_DEFS[a].detectProject(cwd)));
}

/** 同じ実パスを指すエージェント群を 1 つの配置先にまとめる。 */
function dedupeTargets(agents: AgentName[], scope: Scope, env: { home?: string; cwd?: string }): Array<{ agents: AgentName[]; dir: string }> {
  const byDir = new Map<string, { agents: AgentName[]; dir: string }>();
  for (const agent of agents) {
    const dir = canonicalDir(agentSkillsDir(agent, scope, env));
    const entry = byDir.get(dir);
    if (entry) entry.agents.push(agent);
    else byDir.set(dir, { agents: [agent], dir });
  }
  return [...byDir.values()];
}

function listDirFiles(dir: string, base: string = dir, out: Map<string, Uint8Array> = new Map()): Map<string, Uint8Array> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listDirFiles(p, base, out);
    else if (e.isFile()) {
      const rel = relative(base, p).replace(/\\/g, "/");
      if (rel !== SKILL_STAMP) out.set(rel, new Uint8Array(readFileSync(p)));
    } else throw new KumuError(`${p}: Stopped automatic skill update because this is not a regular file`);
  }
  return out;
}

function readStamp(skillDir: string): SkillStamp | null {
  const p = join(skillDir, SKILL_STAMP);
  if (!existsSync(p)) return null;
  try {
    const v = JSON.parse(readFileSync(p, "utf8")) as Partial<SkillStamp>;
    if (typeof v.version === "string" && typeof v.skill === "string" && typeof v.sha256 === "string") {
      return { version: v.version, skill: v.skill, sha256: v.sha256 };
    }
    return null;
  } catch {
    return null;
  }
}

function matchesInstalled(skillDir: string, entry: SkillEntry, ver: string): boolean {
  const stamp = readStamp(skillDir);
  return stamp?.version === ver && stamp.sha256 === entry.sha256 && unmodifiedSkill(skillDir);
}

function unmodifiedSkill(skillDir: string): boolean {
  const stamp = readStamp(skillDir);
  if (!stamp || stamp.skill !== basename(skillDir)) return false;
  try { return hashSkillFiles(listDirFiles(skillDir)) === stamp.sha256; }
  catch { return false; }
}

function assertSkillParent(dir: string): void {
  let cur = dir;
  while (true) {
    try {
      lstatSync(cur);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT" && dirname(cur) !== cur) {
        cur = dirname(cur);
        continue;
      }
      throw new KumuError(`${dir}: Cannot read the parent directory. Pass an existing directory to --out`);
    }
    try {
      if (statSync(cur).isDirectory()) return;
    } catch { /* 切れたリンクも配置先にしない */ }
    throw new KumuError(`${dir}: The parent is not a directory or is a broken link (${cur}). Choose another destination.`);
  }
}

/** 既存の配置先が安全に更新できるか確かめる（シンボリックリンクや無関係なディレクトリは壊さない）。 */
function assertWritableSkillDir(dest: string): "new" | "existing" {
  let st;
  try {
    st = lstatSync(dest);
  } catch {
    return "new";
  }
  if (st.isSymbolicLink()) throw new KumuError(`${dest}: Refusing to overwrite a symlink. Remove the link or choose another destination.`);
  if (!st.isDirectory()) throw new KumuError(`${dest}: Cannot install skills here. Choose a directory.`);
  if (!unmodifiedSkill(dest)) {
    throw new KumuError(`${dest}: Refusing to overwrite unmanaged or locally modified skills. Move the directory to a backup location or choose another destination with --out.`);
  }
  return "existing";
}

function writeSkillAtomic(parentDir: string, entry: SkillEntry, ver: string, existed: boolean): void {
  mkdirSync(parentDir, { recursive: true });
  const dest = join(parentDir, entry.name);
  const token = randomBytes(6).toString("hex");
  const staged = join(parentDir, `.kumu-skill-${entry.name}-${token}`);
  const backup = join(parentDir, `.kumu-skill-old-${entry.name}-${token}`);
  try {
    mkdirSync(staged, { recursive: true });
    for (const [rel, data] of entry.files) {
      const p = join(staged, rel);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, data);
    }
    const stamp: SkillStamp = { version: ver, skill: entry.name, sha256: entry.sha256 };
    writeFileSync(join(staged, SKILL_STAMP), JSON.stringify(stamp, null, 2) + "\n");
    if ((assertWritableSkillDir(dest) === "existing") !== existed) {
      throw new KumuError(`${dest}: Destination changed after inspection. Check its contents and retry.`);
    }
    if (existed) {
      renameSync(dest, backup);
      try {
        renameSync(staged, dest);
      } catch (e) {
        renameSync(backup, dest);
        throw e;
      }
      rmSync(backup, { recursive: true, force: true });
    } else {
      renameSync(staged, dest);
    }
  } catch (e) {
    rmSync(staged, { recursive: true, force: true });
    throw e;
  }
}

export type SkillInstallStatus = "installed" | "updated" | "unchanged";
export type SkillInstallResult = {
  version: string;
  scope: Scope | "custom";
  dryRun: boolean;
  skills: string[];
  targets: Array<{
    agents: AgentName[];
    dir: string;
    results: Array<{ skill: string; path: string; status: SkillInstallStatus }>;
  }>;
};

export type InstallSkillsOptions = {
  agents?: string[];
  scope?: string;
  out?: string;
  dryRun?: boolean;
  home?: string;
  cwd?: string;
  which?: (cmd: string) => string | null;
  bundle?: SkillBundle;
  version?: string;
};

/** --agent の値（カンマ区切り・繰り返し可、all も可）を検証して展開する。 */
export function parseAgents(values: string[]): AgentName[] {
  const names = values.flatMap((v) => v.split(",")).map((s) => s.trim()).filter(Boolean);
  if (!names.length) throw new KumuError(`Empty --agent. Choose from ${AGENT_NAMES.join(", ")}, all`);
  const out: AgentName[] = [];
  for (const name of names) {
    if (name === "all") {
      for (const a of AGENT_NAMES) if (!out.includes(a)) out.push(a);
      continue;
    }
    if (!AGENT_NAMES.includes(name as AgentName)) {
      const near = nearKey(name, [...AGENT_NAMES, "all"]);
      throw new KumuError(`Unknown agent: ${name}${near ? ` (did you mean ${near}?)` : ""}. Choose from ${AGENT_NAMES.join(", ")}, all`);
    }
    if (!out.includes(name as AgentName)) out.push(name as AgentName);
  }
  return out;
}

/** kumu のスキルを指定したエージェント（または --out）に配置する。 */
export function installSkills(opts: InstallSkillsOptions = {}): SkillInstallResult {
  const ver = opts.version ?? CLI_VERSION;
  const dryRun = opts.dryRun ?? false;
  const bundle = opts.bundle ?? readSkillBundle();
  const skillNames = [...bundle.keys()];
  const hasAgents = opts.agents !== undefined && opts.agents.length > 0;
  const hasScope = opts.scope !== undefined;
  if (opts.out !== undefined) {
    if (opts.out === "") throw new KumuError("--out cannot be empty. Specify --out <dir>");
    if (hasAgents || hasScope) throw new KumuError("Use --out without --agent or --scope to install skills directly under the given directory");
  }
  let scope: Scope | "custom" = "user";
  let targets: Array<{ agents: AgentName[]; dir: string }>;
  if (opts.out !== undefined) {
    scope = "custom";
    targets = [{ agents: [], dir: resolve(opts.out) }];
  } else {
    if (opts.scope !== undefined && opts.scope !== "user" && opts.scope !== "project") {
      throw new KumuError(`Choose --scope user or project (received ${opts.scope})`);
    }
    scope = (opts.scope as Scope | undefined) ?? "user";
    const selected = hasAgents ? parseAgents(opts.agents!) : detectAgents(scope, { home: opts.home, cwd: opts.cwd, which: opts.which });
    if (!selected.length) {
      throw new KumuError(`No agent configuration directories found in ${scope} scope. Specify an agent with --agent claude or a destination with --out <dir>. Supported agents: ${AGENT_NAMES.join(", ")}, all`);
    }
    targets = dedupeTargets(selected, scope, { home: opts.home, cwd: opts.cwd });
  }

  // 書き込みを始める前に全配置先を検査し、途中で止まって半端な状態にならないようにする
  for (const target of targets) assertSkillParent(target.dir);
  const planned = targets.map((target) => ({
    target,
    items: skillNames.map((name) => {
      const entry = bundle.get(name)!;
      const dest = join(target.dir, name);
      const state = assertWritableSkillDir(dest);
      const unchanged = state === "existing" && matchesInstalled(dest, entry, ver);
      return { name, entry, dest, state, unchanged };
    }),
  }));

  const results: SkillInstallResult["targets"] = [];
  for (const { target, items } of planned) {
    const targetResults: Array<{ skill: string; path: string; status: SkillInstallStatus }> = [];
    for (const { name, entry, dest, state, unchanged } of items) {
      if (unchanged) {
        targetResults.push({ skill: name, path: dest, status: "unchanged" });
        continue;
      }
      if (!dryRun) writeSkillAtomic(target.dir, entry, ver, state === "existing");
      targetResults.push({ skill: name, path: dest, status: state === "existing" ? "updated" : "installed" });
    }
    results.push({ agents: target.agents, dir: target.dir, results: targetResults });
  }
  return { version: ver, scope, dryRun, skills: skillNames, targets: results };
}

export type InstalledSkillState = {
  scope: Scope;
  agents: AgentName[];
  dir: string;
  installed: string[];
  missing: string[];
  outdated: Array<{ skill: string; installedVersion: string | null; expectedVersion: string }>;
  symlinked: string[];
  protected: string[];
};

/** 検出されたエージェント（user・project）でのスキル配置と版の整合を調べる（kumu doctor 用）。 */
export function inspectInstalledSkills(opts: {
  home?: string;
  cwd?: string;
  which?: (cmd: string) => string | null;
  bundle?: SkillBundle;
  version?: string;
} = {}): InstalledSkillState[] {
  const ver = opts.version ?? CLI_VERSION;
  const bundle = opts.bundle ?? readSkillBundle();
  const skillNames = [...bundle.keys()];
  const out: InstalledSkillState[] = [];
  for (const scope of ["user", "project"] as const) {
    const detected = detectAgents(scope, opts);
    if (!detected.length) continue;
    for (const target of dedupeTargets(detected, scope, opts)) {
      const installed: string[] = [], missing: string[] = [], symlinked: string[] = [];
      const outdated: InstalledSkillState["outdated"] = [];
      const protectedSkills: string[] = [];
      for (const name of skillNames) {
        const entry = bundle.get(name)!;
        const dest = join(target.dir, name);
        let st;
        try { st = lstatSync(dest); } catch { missing.push(name); continue; }
        try { assertWritableSkillDir(dest); } catch { protectedSkills.push(name); }
        if (st.isSymbolicLink()) {
          symlinked.push(name);
          try { st = statSync(dest); } catch { missing.push(name); continue; }
        }
        if (!st.isDirectory() || !existsSync(join(dest, "SKILL.md"))) {
          missing.push(name);
          continue;
        }
        installed.push(name);
        const stamp = readStamp(dest);
        if (!matchesInstalled(dest, entry, ver)) {
          outdated.push({ skill: name, installedVersion: stamp?.version ?? null, expectedVersion: ver });
        }
      }
      out.push({ scope, agents: target.agents, dir: target.dir, installed, missing, outdated, symlinked, protected: protectedSkills });
    }
  }
  return out;
}
