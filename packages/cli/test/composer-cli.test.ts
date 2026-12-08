// CLI の --composer（組み込みの名前か、モジュールのパス）。
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineComposer } from "@kumu/slides-core/composer";
import { main } from "../src/slides.ts";

const page = (body: unknown[], extra: Record<string, unknown> = {}) => ({ apiVersion: "slides/v1", kind: "page", title: "t", ...extra, body });

test("CLI の --composer は、組み込みの名前かモジュールのパスを読む", async () => {
    const dir = mkdtempSync(join(tmpdir(), "od-composer-"));
  try {
    const deck = join(dir, "p1.json"), mod = join(dir, "square.mjs");
    writeFileSync(deck, JSON.stringify(page([{ type: "box", backgroundColor: "PANEL", h: 1 }])));
    writeFileSync(mod, 'export default { name: "cli-square", components: { box: { expand: (e) => ({ shape: "rectangle", ...e }) } } };\n');
    const shapes = async (...args: string[]) => {
      const logs: string[] = [], log = console.log;
      console.log = (s: string) => void logs.push(s);
      try {
        await main(["requests", deck, "--copyright", "c", ...args]);
      } finally {
        console.log = log;
      }
      return (JSON.parse(logs.join("\n")) as any[]).filter((r) => r.createShape).map((r) => r.createShape.shapeType);
    };
    expect(await shapes()).toContain("ELLIPSE"); // 角丸は、隅の円と十字の四角で組む
    expect(await shapes("--composer", mod)).not.toContain("ELLIPSE");
    expect(await shapes("--composer", "sharp")).not.toContain("ELLIPSE");
    const typed = join(dir, "square.ts"); // 型付きのモジュールもそのまま渡せる。型だけの import は消えるので、kumu を入れていないフォルダでも動く
    writeFileSync(typed, 'import type { Composer, ElementJson } from "@mats16/kumu/compile";\nconst square = (e: ElementJson): ElementJson => ({ shape: "rectangle", ...e });\nexport default { name: "ts-square", components: { box: { expand: square } } } satisfies Composer;\n');
    expect(await shapes("--composer", typed)).toEqual(await shapes("--composer", mod));
    writeFileSync(join(dir, "lost.mjs"), 'import { defineComposer } from "@mats16/kumu/compile";\nexport default defineComposer({ name: "lost" });\n');
    await expect(shapes("--composer", join(dir, "lost.mjs"))).rejects.toThrow("@mats16/kumu が見えない");
    expect(await shapes("--composer", "default")).toEqual(await shapes());
    await expect(shapes("--composer", "nope")).rejects.toThrow("--composer nope: 組み込みの composer にない");
    await expect(shapes("--composer", join(dir, "none.mjs"))).rejects.toThrow("ファイルがない");
    writeFileSync(join(dir, "empty.mjs"), "export const x = 1;\n");
    await expect(shapes("--composer", join(dir, "empty.mjs"))).rejects.toThrow("composer を export していない");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
