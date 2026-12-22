import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { readSkillBundle } from "../src/skills.ts";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { japaneseHome, ROOT } from "./live-server.ts";

const cli = join(ROOT, "packages/cli/src/cli.ts");

async function connect(cwd: string, home: string) {
  const client = new Client({ name: "skills-test", version: "1" });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    if (res.isError) throw new Error(text);
    return JSON.parse(text);
  };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd, env: { KUMU_HOME: home } }));
  return { client, call };
}

test("同梱スキルと相対リンク先を MCP だけで読み、バイト列とダイジェストが一致する", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-bundled-skills-")), home = japaneseHome(cwd);
  const { client } = await connect(cwd, home);
  try {
    const bundle = readSkillBundle();
    const listed = (await client.listResources()).resources;
    const schema = z.object({ uri: z.string(), frontmatter: z.object({ name: z.string(), description: z.string() }),
      resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })) });
    const { skills } = await client.request({ method: "skills/list" }, z.object({ skills: z.array(schema) }));
    expect(skills.map(s => s.frontmatter.name)).toEqual([...bundle.keys()]);
    expect(listed).toHaveLength([...bundle.values()].reduce((n, s) => n + s.files.size, 0));
    for (const skill of skills) {
      expect(client.getInstructions()).toContain(skill.uri);
      expect((await client.request({ method: "skills/get", params: { uri: skill.uri } }, z.object({ skill: schema }))).skill).toEqual(skill);
      const files = bundle.get(skill.frontmatter.name)!.files;
      for (const resource of skill.resources) {
        expect(listed.some(r => r.uri === resource.uri)).toBe(true);
        const content = (await client.readResource({ uri: resource.uri })).contents[0]!;
        const bytes = "text" in content ? Buffer.from(content.text) : Buffer.from(content.blob, "base64");
        const path = decodeURIComponent(new URL(resource.uri).pathname).split("/").slice(2).join("/");
        expect(bytes).toEqual(Buffer.from(files.get(path)!));
        expect(resource.size).toBe(bytes.byteLength);
        expect(resource.digest).toBe("sha256:" + new Bun.CryptoHasher("sha256").update(bytes).digest("hex"));
        if (path === "SKILL.md") expect(Bun.YAML.parse(bytes.toString().split("---\n")[1]!)).toMatchObject(skill.frontmatter);
      }
    }
    const slides = "skill://kumu/kumu-slides/SKILL.md";
    for (const link of ["references/visual-review.md", "../kumu-core/SKILL.md", "../kumu-recipes/SKILL.md#select-recipes",
      "references/components.md#card"]) {
      expect((await client.readResource({ uri: new URL(link, slides).href })).contents[0]).toHaveProperty("text");
    }
    const anchored = new URL("../kumu-recipes/SKILL.md#select-recipes", slides).href;
    expect((await client.request({ method: "skills/get", params: { uri: anchored } }, z.object({ skill: schema }))).skill)
      .toEqual(skills.find(s => s.frontmatter.name === "kumu-recipes")!);
    const componentsUri = "skill://kumu/kumu-slides/references/components.md";
    const components = (await client.readResource({ uri: componentsUri })).contents[0]!;
    if (!("text" in components)) throw Error("部品のガイド本文がない");
    const galleryLink = components.text.match(/\]\((\.\.\/examples\/gallery\/[^)]*)\)/)?.[1];
    expect(galleryLink).toBeDefined();
    const galleryUri = new URL(galleryLink!, componentsUri).href;
    const gallery = (await client.readResource({ uri: galleryUri })).contents[0]!;
    if (!("text" in gallery)) throw Error("ギャラリーの一覧本文がない");
    const pages = JSON.parse(gallery.text).pages as string[];
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) expect(listed.some(r => r.uri === new URL(page, galleryUri).href)).toBe(true);
    for (const path of ["../config.json", "%2e%2e/config.json", "/etc/passwd", "SKILL.md?extra=1", "missing.md", "missing.md#section"]) {
      await expect(client.readResource({ uri: `skill://kumu/kumu-slides/${path}` })).rejects.toMatchObject({ code: -32602 });
    }
    expect(existsSync(join(home, "state/live.json"))).toBe(false);
  } finally {
    await client.close();
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15000);

async function session() {
  const cwd = mkdtempSync(join(tmpdir(), "kumu-run-")), home = japaneseHome(cwd);
  const { client, call } = await connect(cwd, home);
  const runId = crypto.randomUUID();
  async function close() { await client.close(); rmSync(cwd, { recursive: true, force: true }); }
  return { cwd, home, runId, call, close };
}

test("レシピの一覧は本文を出さず、同名の個人用とプロジェクト用を選んで開ける", async () => {
  const { cwd, home, call, close } = await session();
  try {
    for (const root of [home, cwd]) {
      const dir = join(root, "recipes", "explain", "method");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "RECIPE.md"), `---\r\ndescription: 例: 境界\r\ntargets: [slides]\r\n---\r\n本文 ${root}`);
    }
    const id = "project/explain/method", root = ".";
    expect(await call("recipes_lint", {})).toEqual({ valid: 1 });
    const menu = await call("recipes_list", { root });
    expect(menu.items.map((item: { id: string }) => item.id)).toEqual([id, "user/explain/method"]);
    expect(menu.items[0].frontmatter.description).toBe("例: 境界");
    expect(JSON.stringify(menu)).not.toContain("本文");
    await expect(call("recipes_read", { id })).rejects.toThrow("Unknown recipe");
    const first = await call("recipes_read", { root, id });
    expect(first.body).toBe("本文 " + cwd);
    writeFileSync(first.path, "---\ndescription: '例: 境界'\ntargets: [slides]\n---\n更新");
    expect((await call("recipes_read", { root, id })).revision).not.toBe(first.revision);
    expect(await call("recipes_list", { root })).toEqual(menu);
    await expect(call("recipes_read", { root, id: "project/../explain/method" })).rejects.toThrow("Unknown recipe");
  } finally { await close(); }
}, 15000);

test("改善の記録から集計し、承認した差分だけを対象プロジェクトに反映する", async () => {
  const { call, cwd, runId, close } = await session();
  try {
    const root = ".", recipe = "project/method";
    const dir = join(cwd, "recipes", "method"), path = join(dir, "RECIPE.md");
    mkdirSync(dir, { recursive: true });
    const header = "---\r\ndescription: Trace one input\r\n---\r\n";
    writeFileSync(path, header + "Check limits.");
    const { revision } = await call("recipes_read", { root, id: recipe });
    const check = { recipe, revision, question: "At the limit?", use: "applied", reviewer: "independent", evidence: "Equality omitted." };
    const row = { root, runId, material: "slides", audience: "engineers", checks: [{ ...check,
      pages: [{ scope: "p1", result: "open" }, { scope: "p2", result: "corrected" }] }] };
    await expect(call("feedback_record", { ...row, root: "~/missing-" + runId })).rejects.toThrow("is not a directory");
    mkdirSync(join(cwd, "client "));
    expect(await call("recipes_lint", { root: "client " })).toEqual({ valid: 0 });
    await call("feedback_record", { ...row, metrics: { reviewRounds: 2 } });
    await expect(call("feedback_record", row)).rejects.toThrow("EEXIST");
    await expect(call("feedback_record", { ...row, checks: [...row.checks, ...row.checks] })).rejects.toThrow("Combine");
    const partial = crypto.randomUUID();
    await call("feedback_record", { ...row, runId: partial, checks: [{ ...check,
      pages: [{ scope: "p1", result: "open" }, { scope: "p2", result: "unchecked" }] }] });
    await call("feedback_record", { ...row, runId: crypto.randomUUID(), checks: [{ ...check, pages: null }] });
    await call("feedback_record", { ...row, runId: crypto.randomUUID(), checks: [{ ...check, pages: [{ scope: "p1", result: "clean" }] }] });
    const { id } = await call("feedback_note", { root, runId, source: "user", correction: "    Show equality.\n" });
    expect((await call("feedback_list", { root })).notes[0].correction).toBe("    Show equality.\n");
    expect(await call("feedback_stats", { root })).toMatchObject({ runs: 4, groups: [{
      fullyChecked: 2, partial: 1, unknown: 1, corrected: 1, correctionRate: 0.5,
      averages: { reviewRounds: { samples: 1, mean: 2 }, tokens: { samples: 0, mean: null } },
      openRuns: expect.arrayContaining([runId, partial]),
    }] });
    expect(await call("feedback_list", {})).toEqual({ observations: [], notes: [], proposals: [] });
    const proposal = { root, recipe, revision, intent: "Include boundary", sources: [runId, id],
      before: "Check limits.", after: "Check equality too.", rationale: "Two readings.", counterexample: "No limit.", test: "Age cutoff." };
    await expect(call("feedback_propose", { ...proposal, recipe: "user/method" })).rejects.toThrow("same feedback scope");
    const lock = join(cwd, ".kumu", "project-feedback", "proposals", ".deciding");
    writeFileSync(lock, "");
    await expect(call("feedback_propose", proposal)).rejects.toThrow("EEXIST");
    rmSync(lock);
    const pending = await call("feedback_propose", proposal);
    const decide = { root, id: pending.id, digest: pending.digest, decision: "apply", reason: "Reviewed example" };
    await expect(call("feedback_propose", proposal)).rejects.toThrow("existing proposal");
    const deferred = await call("feedback_decide", { ...decide, decision: "defer" });
    await expect(call("feedback_decide", decide)).rejects.toThrow("digest");
    expect(await Bun.file(path).text()).toBe(header + proposal.before);
    const invalid = Buffer.concat([Buffer.from(header + proposal.before), Buffer.from([0x93, 0xfa, 0x96, 0x7b])]);
    writeFileSync(path, invalid);
    await expect(call("feedback_decide", { ...decide, digest: deferred.digest })).rejects.toThrow("UTF-8");
    expect(await Bun.file(path).bytes()).toEqual(new Uint8Array(invalid));
    writeFileSync(path, header + proposal.before);
    await call("feedback_decide", { ...decide, digest: deferred.digest });
    expect(await Bun.file(path).text()).toBe(header + proposal.after);
    expect((await call("feedback_list", { root })).proposals[0].status).toBe("applied");
    const updated = { ...proposal, revision: (await call("recipes_read", { root, id: recipe })).revision,
      before: proposal.after, after: "Try another example.", intent: "Another example" };
    const stale = await call("feedback_propose", updated);
    for (const changed of [header + "Manual edit.", header + "Note: " + proposal.after, header.replace("Trace", "Follow") + proposal.after]) {
      writeFileSync(path, changed);
      await expect(call("feedback_decide", { ...decide, id: stale.id, digest: stale.digest })).rejects.toThrow("Recipe changed");
      expect(await Bun.file(path).text()).toBe(changed);
    }
  } finally { await close(); }
});

test("別の提案の反映後も、同じ根拠で残りの差分を再提案し新しい承認を求める", async () => {
  const { cwd, call, close } = await session();
  try {
    const root = ".", recipe = "project/method", runId = crypto.randomUUID();
    const dir = join(cwd, "recipes", "method"), path = join(dir, "RECIPE.md");
    mkdirSync(dir, { recursive: true });
    const header = "---\ndescription: Test\n---\n";
    writeFileSync(path, header + "first second third");
    const revision = async () => (await call("recipes_read", { root, id: recipe })).revision;
    const { id } = await call("feedback_note", { root, runId, source: "user", correction: "Capitalize" });
    const propose = async (word: string, sources = [id]) => call("feedback_propose", {
      root, recipe, revision: await revision(), sources, intent: word, before: word, after: word.toUpperCase(),
      rationale: "Make visible", counterexample: "Code", test: "Read it",
    });
    const decide = (p: { id: string; digest: string }, decision: string) =>
      call("feedback_decide", { root, id: p.id, digest: p.digest, decision, reason: "Reviewed" });
    const first = await propose("first"), second = await propose("second");
    const third = await decide(await propose("third"), "defer");
    await decide(first, "apply");
    await expect(decide(second, "apply")).rejects.toThrow("Recipe changed");
    const replacement = await propose("second");
    expect(replacement.digest).not.toBe(second.digest);
    await expect(decide({ ...replacement, digest: second.digest }, "apply")).rejects.toThrow("digest");
    await expect(propose("second")).rejects.toThrow("existing proposal");
    const broken = join(cwd, ".kumu", "project-feedback", "proposals", crypto.randomUUID() + ".md");
    for (const ref of [replacement.id, replacement.id.toUpperCase(), replacement.id.replace("-", "\\u002d")]) {
      writeFileSync(broken, "broken " + ref);
      await expect(decide(replacement, "apply")).rejects.toThrow("Invalid proposal frontmatter");
    }
    writeFileSync(broken, "broken unrelated proposal");
    await expect(call("feedback_list", { root })).rejects.toThrow("Invalid proposal frontmatter");
    await decide(replacement, "apply");
    rmSync(broken);
    expect(await Bun.file(path).text()).toBe(header + "FIRST SECOND third");
    const refreshed = await propose("third");
    await expect(decide(third, "reject")).rejects.toThrow("superseded");
    await decide(refreshed, "reject");
    writeFileSync(path, header + "FIRST SECOND third!");
    await expect(propose("third")).rejects.toThrow("new evidence");
    const note = await call("feedback_note", { root, runId, source: "user", correction: "Still unclear" });
    await propose("third", [id, note.id]);
    const history = (await call("feedback_list", { root })).proposals;
    expect(history.filter((p: { status: string }) => p.status === "superseded")).toHaveLength(2);
  } finally { await close(); }
});
