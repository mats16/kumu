import { expect, test } from "bun:test";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recipeHeader, recipes } from "../src/recipes.ts";

test("一覧の読み取りは複数行の frontmatter の直後で止まり、本文を先読みしない", () => {
  const home = mkdtempSync(join(tmpdir(), "kumu-header-"));
  try {
    const path = join(home, "RECIPE.md");
    writeFileSync(path, "---\ndescription: >-\n  条件と\n  例外\n---\n本文\n---\n");
    const fd = openSync(path, "r");
    try {
      expect(recipeHeader(fd)).toEqual({ frontmatter: { description: "条件と 例外" }, header: "---\ndescription: >-\n  条件と\n  例外\n---\n" });
      expect(readFileSync(fd, "utf8")).toBe("本文\n---\n");
    } finally { closeSync(fd); }
    writeFileSync(path, Buffer.concat([Buffer.from("---\ndescription: "), Buffer.from([0xff]), Buffer.from("\n---\n")]));
    const invalid = openSync(path, "r");
    try { expect(() => recipeHeader(invalid)).toThrow("UTF-8"); }
    finally { closeSync(invalid); }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("壊れたレシピがあっても有効な候補を選べる。リンク先と無関係な本文は開かない", () => {
  const home = mkdtempSync(join(tmpdir(), "kumu-recipes-"));
  try {
    const dir = join(home, "recipes");
    const put = (name: string, text: string) => {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, "RECIPE.md"), text);
    };
    put("good", "---\ndescription: Test\n---\nOnly this one.");
    put("typo", "---\ndescriptin: Test\n---\nHidden");
    put("broken", "---\ndescription: " + "x".repeat(16384));
    symlinkSync(join(dir, "good"), join(dir, "other"));
    mkdirSync(join(dir, "link"));
    symlinkSync(join(dir, "good", "RECIPE.md"), join(dir, "link", "RECIPE.md"));
    const list = recipes("list", undefined, undefined, home);
    expect(list).toMatchObject({ items: [{ id: "user/good" }] });
    expect(JSON.stringify(list)).not.toContain("Hidden");
    expect(() => recipes("lint", undefined, undefined, home)).toThrow("16 KiB");
    expect(() => recipes("lint", undefined, undefined, home)).toThrow("Did you mean description");
    expect(recipes("read", "user/good", undefined, home)).toMatchObject({ body: "Only this one." });
    expect(() => recipes("read", "user/link", undefined, home)).toThrow("Unknown recipe");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("CLI は不正な UTF-8 のフィードバックを保存前に拒む", async () => {
  const { main } = await import("../src/dispatch.ts");
  const root = mkdtempSync(join(tmpdir(), "kumu-note-"));
  try {
    const path = join(root, "note.json");
    const prefix = `{"runId":"${crypto.randomUUID()}","source":"user","correction":"`;
    writeFileSync(path, Buffer.concat([Buffer.from(prefix), Buffer.from([0xff]), Buffer.from('"}')]));
    await expect(main(["feedback", "note", path, "--root-dir", root])).rejects.toThrow("UTF-8");
    expect(existsSync(join(root, ".kumu"))).toBeFalse();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
