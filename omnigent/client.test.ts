import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toWorkflowBody } from "./client";

describe("client workflow", () => {
  test("kumu-slides-workflow.yaml は Omnigent が受け付ける形になる", () => {
    const body = toWorkflowBody(readFileSync(join(import.meta.dir, "workflow/kumu-slides-workflow.yaml"), "utf8"));
    expect(body.name).toBe("kumu-slides-workflow");
    expect(body.steps.map((s) => s.id)).toEqual([
      "setup", "gather", "brief", "outline", "outline-review", "sources-1", "rep-pages",
      "pages", "build", "review", "sources-2", "deliver", "cleanup", "report",
    ]);
    expect(body.steps.find((s) => s.id === "rep-pages")?.depends_on).toEqual(["outline-review"]);
  });

  const yaml = (steps: string) => `name: t\ndescription: d\nsteps:\n${steps}`;
  test("前に無い段への依存は止める", () => {
    expect(() => toWorkflowBody(yaml("  - {id: a, name: A, depends_on: [b]}\n  - {id: b, name: B}\n"))).toThrow("この段より前に無い");
  });
  test("最後の段が 2 つあれば止める", () => {
    expect(() => toWorkflowBody(yaml("  - {id: a, name: A}\n  - {id: b, name: B}\n"))).toThrow("最後の段は 1 つ");
  });
  test("知らないキーは書けるものを添えて止める", () => {
    expect(() => toWorkflowBody(yaml("  - {id: a, name: A, needs: [b]}\n"))).toThrow("書けるもの");
  });
  test("名前をサーバーと同じ空白正規化で検索・保存用にする", () => {
    const body = toWorkflowBody('name: " Quarterly  Report "\ndescription: d\nsteps: [{id: a, name: A}]');
    expect(body.name).toBe("Quarterly Report");
    expect(() => toWorkflowBody('name: "   "\ndescription: d\nsteps: [{id: a, name: A}]')).toThrow("name は空でない");
  });
  test.each(["a", "null", "{}", "[1]", "[a, a]"])("不正な依存関係 %s を止める", (depends) => {
    expect(() => toWorkflowBody(yaml(`  - {id: a, name: A}\n  - {id: b, name: B, depends_on: ${depends}}`))).toThrow("depends_on");
  });
  test("Python の空白集合で名前と複数行テキストを正規化する", () => {
    const body = toWorkflowBody(Bun.YAML.stringify({
      name: "\u0085A\u0085\u001cB\u3000", description: "\u0085d\u0085",
      steps: [{ id: "a", name: "\u0085A\u0085B\u0085", goal: "\u0085g\n h\u0085" }],
    }));
    expect(body).toEqual({ name: "A B", description: "d", steps: [{ id: "a", name: "A B", goal: "g\n h", depends_on: [] }] });
    expect(toWorkflowBody(Bun.YAML.stringify(body))).toEqual(body);
    expect(toWorkflowBody(Bun.YAML.stringify({ ...body, name: "\ufeffA\ufeff" })).name).toBe("\ufeffA\ufeff");
    expect(() => toWorkflowBody(yaml('  - {id: a, name: "\\N"}'))).toThrow("name は空でない");
  });
  test("plan 全体の正規化後の UTF-8 サイズを境界で判定する", () => {
    const input = { name: "t", description: "d", steps: [{ id: "a", name: "A", goal: "g" }] };
    const overhead = Buffer.byteLength(JSON.stringify({ name: "t", source: "workflow", steps: [{ id: "a", name: "A", goal: "", depends_on: [] }] }));
    input.steps[0].goal = "あ" + "g".repeat(32768 - overhead - 3);
    expect(toWorkflowBody(Bun.YAML.stringify(input)).steps[0].goal).toBe(input.steps[0].goal);
    input.steps[0].goal += "g";
    expect(() => toWorkflowBody(Bun.YAML.stringify(input))).toThrow("32 KiB");
  });
  test("省略フィールドと空白だけの goal を同じ plan にする", () => {
    expect(toWorkflowBody(yaml('  - {id: a, name: A, goal: "\\N"}')).steps).toEqual([
      { id: "a", name: "A", goal: null, depends_on: [] },
    ]);
  });
  test("孤立サロゲートを API に渡さない", () => {
    expect(() => toWorkflowBody('name: "\\uD800"\ndescription: d\nsteps: [{id: a, name: A}]')).toThrow();
  });
  test.each([
    "null", "[]", "name: t\ndescription: 1\nsteps: []",
    yaml("  - null"), yaml("  - {id: 1, name: A}"), yaml("  - {id: a, name: A, goal: 1}"),
  ])("不正な YAML の型を止める: %s", (input) => {
    expect(() => toWorkflowBody(input)).toThrow("workflow:");
  });
  test.each([
    [["--server", "https://example.invalid", "--dry-run"]],
    [["--server"]], [["extra"]], [["--unknown", "value"]], [["", "https://example.invalid"]], [["--server", ""]],
  ])("未対応の CLI 引数 %j は読み込み・保存前に止める", (args) => {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "client.ts"), "workflow", "missing.yaml", ...args]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("使い方:");
    expect(result.stdout.toString()).toBe("");
  });
});
