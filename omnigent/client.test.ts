import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toWorkflowBody, upsert } from "./client";

describe("client workflow", () => {
  test("kumu-slides-workflow.yaml は Omnigent が受け付ける形になる", () => {
    const body = toWorkflowBody(readFileSync(join(import.meta.dir, "workflow/kumu-slides-workflow.yaml"), "utf8"));
    expect(body.name).toBe("kumu-slides-workflow");
    expect(body.steps.map((s) => s.id)).toEqual([
      "setup", "gather", "brief", "outline", "outline-review", "sources-1", "rep-pages",
      "pages", "build", "review", "sources-2", "deliver", "cleanup", "report",
    ]);
    expect(body.steps.find(s => s.id === "sources-2")?.goal).toContain("Match each section in `slides.html` to the fact IDs in `outline.md`");
    expect(body.steps.map(s => s.goal).join("\n")).not.toMatch(/Fix the JSON|`suppress`/);
    expect(body.steps.find((s) => s.id === "rep-pages")?.depends_on).toEqual(["outline-review"]);
  });
  test("納品は出典確認後に現在の全ページを再描画して目視確認する", () => {
    const body = toWorkflowBody(readFileSync(join(import.meta.dir, "workflow/kumu-slides-workflow.yaml"), "utf8"));
    const deliver = body.steps.find((step) => step.id === "deliver")!;
    expect(deliver.depends_on).toEqual(["review", "sources-1", "sources-2"]);
    expect(deliver.goal).toContain("After both source passes and review have finished");
    expect(deliver.goal).toContain("apply all remaining corrections");
    expect(deliver.goal).toContain("rerender every page");
    expect(deliver.goal).toContain("open every current page image");
    expect(deliver.goal).toContain("After any later HTML or CSS edit, repeat the entire local validation cycle: deck lint with 0 errors, rerender every page, and open every current page image");
    expect(deliver.goal).toContain("This includes fixes found during visual inspection or by Google lint or compare");
    expect(deliver.goal).toContain("after rebuilding Google Slides, repeat its lint and compare checks too");
    expect(deliver.goal!.indexOf("apply all remaining corrections")).toBeLessThan(deliver.goal!.indexOf("`kumu lint slides.html`"));
    expect(deliver.goal!.indexOf("`kumu lint slides.html`")).toBeLessThan(deliver.goal!.indexOf("rerender every page"));
    expect(deliver.goal!.indexOf("rerender every page")).toBeLessThan(deliver.goal!.indexOf("- HTML:"));
  });
  test("並列の出典確認は報告だけを書き納品が現在のファイルへ反映する", () => {
    const body = toWorkflowBody(readFileSync(join(import.meta.dir, "workflow/kumu-slides-workflow.yaml"), "utf8"));
    const deliver = body.steps.find((step) => step.id === "deliver")!;
    for (const [stepId, report, dependencies] of [
      ["sources-1", "agents/sources_1.md", ["outline"]],
      ["sources-2", "agents/sources_2.md", ["build"]],
    ] as const) {
      const source = body.steps.find((step) => step.id === stepId)!;
      expect(source.depends_on).toEqual([...dependencies]);
      expect(source.goal).toContain(`**Outputs:** \`${report}\` only; no canonical files are changed.`);
      expect(source.goal).toContain(`This step and its nested checker must not edit \`refs.json\`, \`slides.html\` or \`outline.md\`; write findings and questions only to \`${report}\``);
      expect(deliver.depends_on).toContain(stepId);
      expect(deliver.goal).toContain(`\`${report}\``);
    }
    expect(body.steps.find((step) => step.id === "sources-2")!.goal).toContain("Do not wait for that report or assume the first pass has updated `refs.json`");
    expect(deliver.goal).toContain("read `agents/sources_1.md` and `agents/sources_2.md` and apply all remaining corrections");
    expect(deliver.goal).toContain("sole writer applying source findings");
    expect(deliver.goal).toContain("never restore an older file or overwrite intervening review fixes");
    expect(deliver.goal).toContain("Deduplicate matching findings");
    expect(deliver.goal).toContain("If any checked field or source record has changed, a snapshot is missing, or reports conflict, reopen every current basis source and verify the current claim");
    expect(deliver.goal).toContain("Set `verifiedAt` only for the exact current claim, category and evidence confirmed by that verification");
    expect(deliver.goal).toContain("`kumu lint refs.json`");
    expect(deliver.goal!.indexOf("Set `verifiedAt` only for the exact current claim, category and evidence confirmed by that verification")).toBeLessThan(deliver.goal!.indexOf("`kumu lint refs.json`"));
  });
  test("出典や検証条件が変われば同じ ID と文言でも検証結果を再利用しない", () => {
    const body = toWorkflowBody(readFileSync(join(import.meta.dir, "workflow/kumu-slides-workflow.yaml"), "utf8"));
    for (const stepId of ["sources-1", "sources-2"]) {
      expect(body.steps.find((step) => step.id === stepId)!.goal).toContain("Snapshot the checked `claim`, `category`, full `basis` and every referenced source record, including its location and `checkedAt`");
    }
    expect(body.steps.find((step) => step.id === "sources-2")!.goal).toContain("current claim, category, basis or referenced source records differ from the first report");
    const deliver = body.steps.find((step) => step.id === "deliver")!.goal!;
    expect(deliver).toContain("Deduplicate matching findings only when their checked snapshots also match");
    expect(deliver).toContain("Compare each report's checked `claim`, `category`, full `basis` and every referenced source record against the current ledger");
    expect(deliver).toContain("matching IDs and wording alone are insufficient");
    expect(deliver).toContain("a snapshot is missing");
    expect(deliver).toContain("After any delivery correction or stale-source refresh changes a claim, category, basis or referenced source record, delete the affected facts' `verifiedAt` and reverify their current content against every current basis source before setting it again");
    expect(deliver).toContain("This also applies to later visual or Google fixes");
  });
  test("一時ファイルは実行ごとに分離し既存ファイルを削除しない", () => {
    const body = toWorkflowBody(readFileSync(join(import.meta.dir, "workflow/kumu-slides-workflow.yaml"), "utf8"));
    const setup = body.steps.find((step) => step.id === "setup")!.goal;
    const cleanup = body.steps.find((step) => step.id === "cleanup")!.goal;
    const deliver = body.steps.find((step) => step.id === "deliver")!.goal;
    expect(setup).toContain("exclusive `agents/<run-id>/` and `render/<run-id>/`");
    expect(setup).toContain("retry with another ID if either exists");
    expect(setup).toContain("not symlinks");
    expect(setup).toContain("`agents/`, `render/` and their subpaths mean these run-specific directories");
    expect(setup).toContain("including outputs from commands in linked references");
    expect(deliver).toContain("kumu compare slides.html --presentation <deck> --out render/compare");
    expect(deliver).toContain("kumu thumbnails <deck> --out render/google");
    expect(deliver).toContain("inside this run's recorded render directory");
    expect(cleanup).toContain("only the two run-specific scratch directories recorded by setup");
    expect(cleanup).toContain("Never deletes the shared `agents/` or `render/` parents");
    expect(cleanup).toContain("if ownership is uncertain, leave them and report it");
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
  test("ルートの未対応キーも書けるものを添えて止める", () => {
    expect(() => toWorkflowBody(`${yaml("  - {id: a, name: A}\n")}step_defaults: {model: example}\n`))
      .toThrow("知らないキー step_defaults（書けるもの: name, description, steps）");
  });
  test.each([
    "https://example.invalid", "https://example.invalid/",
    "https://example.invalid/api/2.0/omnigent", "https://example.invalid/api/2.0/omnigent/",
  ])("保存時にサーバーのベースパスを保つ: %s", async (server) => {
    const body = toWorkflowBody('name: " A  B "\ndescription: d\nsteps: [{id: a, name: A}]');
    const base = `${server.replace(/\/+$/, "")}/v1/workflows`;
    const fetchMock = spyOn(globalThis, "fetch");
    try {
      for (const existing of [false, true]) {
        fetchMock.mockReset();
        fetchMock.mockResolvedValueOnce(Response.json({ data: existing ? [{ id: "saved" }] : [] }));
        fetchMock.mockResolvedValueOnce(Response.json({ id: "saved", name: body.name }));
        expect(await upsert(server, "test-token", body)).toEqual({ id: "saved", name: "A B" });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[0]).toEqual([new URL(`${base}?name=A%20B`), {
          method: "GET", headers: { "content-type": "application/json", authorization: "Bearer test-token" }, body: undefined,
        }]);
        expect(fetchMock.mock.calls[1]).toEqual([new URL(existing ? `${base}/saved` : base), {
          method: existing ? "PATCH" : "POST",
          headers: { "content-type": "application/json", authorization: "Bearer test-token" },
          body: JSON.stringify(existing ? { description: body.description, steps: body.steps } : body),
        }]);
      }
    } finally {
      fetchMock.mockRestore();
    }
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
    expect(result.stderr.toString()).toContain("Usage:");
    expect(result.stdout.toString()).toBe("");
  });
});
