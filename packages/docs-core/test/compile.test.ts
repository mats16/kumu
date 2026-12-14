import { expect, test } from "bun:test";
import { memoryFs, trackingFs } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { compileDocument, compileDocumentWithManifest } from "../src/compile-document.ts";
import { defaultTheme } from "../src/theme.ts";
import { documentBrief, documentSchema } from "../src/schema.ts";

const manifest = (extra = {}) => JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["one.md", "sub/two.md"], ...extra });
test("書き出し先は本文と同じ doc.json から読み、文書のメタ情報に含めない", () => {
  const remote = { google: { fileId: "original" } };
  const fs = memoryFs({ "doc.json": manifest({ remote }), "one.md": "本文", "sub/two.md": "続き" });
  const loaded = compileDocumentWithManifest("doc.json", { fs });
  expect(loaded.manifest.remote).toEqual(remote);
  expect(loaded.document.meta).not.toHaveProperty("remote");
});

test("ファイル境界で段落・図表の題を閉じ、図表番号は続けて画像を原稿から解く", () => {
  const fs = memoryFs({ "doc.json": manifest({ cover: { lines: ["題"], logo: "logo.png" } }), "logo.png": "", "one.md": "段落\n\n![一](img.png)\n\n表: 浮く題\n", "img.png": "", "sub/two.md": "|a|b|\n|---|---|\n\n![二](img.png)\n", "sub/img.png": "" });
  const d = compileDocument("doc.json", { fs });
  expect(d.blocks.filter((b) => b.kind === "image").map((b) => [b.src, b.caption])).toEqual([["img.png", "図 1　一"], ["sub/img.png", "図 2　二"]]);
  expect(d.blocks.find((b) => b.kind === "table")).toMatchObject({ caption: null });
  expect(d.warnings[0]!.origin?.file).toBe("one.md");
  expect(d.readFiles).toContain("/sub/img.png");
});

test("未知キー・排他・重複・front matter を位置付きで拒否する", () => {
  for (const [extra, body, pointer] of [
    [{ boddy: [] }, "本文", "/boddy"],
    [{ cover: { lines: ["題"] }, title: "題" }, "本文", "/cover"],
    [{ subtitle: "副題" }, "本文", "/subtitle"],
    [{ body: ["one.md", "./one.md"] }, "本文", "/body/1"],
    [{}, "---\nname: 旧\n---\n本文", ""],
  ] as const) {
    const fs = memoryFs({ "doc.json": manifest(extra), "one.md": body, "sub/two.md": "本文" });
    let error: unknown;
    try { compileDocument("doc.json", { fs }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(KumuError);
    expect((error as KumuError).origin?.pointer).toBe(pointer);
  }
});

test("骨組みの承認は節名と理由を別々に保ち、スキーマにも必須フィールドを出す", () => {
  const skeletonOk = [{ section: "Intro: Background", reason: "History: approved" }, { section: "要旨\n背景」", reason: "確認: 済み" }];
  const d = compileDocument("doc.json", { fs: memoryFs({ "doc.json": manifest({ skeletonOk }), "one.md": "本文", "sub/two.md": "本文" }) });
  expect(d.meta.skeletonOk).toEqual(skeletonOk);
  expect(documentSchema().properties.skeletonOk).toMatchObject({ type: "array", items: { type: "object", required: ["section", "reason"], additionalProperties: false, properties: { section: { type: "string", minLength: 1 }, reason: { type: "string", minLength: 1 } } } });
  expect(documentBrief()).toContain('skeletonOk: [{"section": "Heading", "reason": "Justification"}]');
});

test("骨組みの承認の欠落・空欄・型違い・未知キーを原稿位置付きで拒否する", () => {
  for (const [entry, pointer] of [
    ["Intro: approved", "/skeletonOk"], [null, "/skeletonOk"], [[], "/skeletonOk"],
    [{}, "/skeletonOk/0"], [{ section: "Intro" }, "/skeletonOk/0"],
    [{ section: " ", reason: "確認済み" }, "/skeletonOk/0/section"],
    [{ section: "Intro", reason: "\n" }, "/skeletonOk/0/reason"],
    [{ section: "Intro", reason: 3 }, "/skeletonOk/0/reason"],
    [{ section: "Intro", reason: "確認済み", reasn: "誤り" }, "/skeletonOk/0/reasn"],
  ] as const) {
    const fs = memoryFs({ "doc.json": manifest({ skeletonOk: [entry] }), "one.md": "本文", "sub/two.md": "本文" });
    let error: unknown;
    try { compileDocument("doc.json", { fs }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(KumuError);
    expect((error as KumuError).origin?.file).toBe("doc.json");
    expect((error as KumuError).origin?.pointer).toBe(pointer);
  }
});

test("欠落した本文画像と表紙ロゴも、存在を調べた全候補を再試行の依存に残す", () => {
  for (const cover of [false, true]) {
    const attempted = new Set<string>();
    const fs = trackingFs(memoryFs({ "/draft/doc.json": manifest({ body: ["one.md"], ...(cover ? { cover: { lines: ["題"], logo: "missing.png" } } : {}) }), "/draft/one.md": cover ? "本文" : "![図](missing.png)" }), attempted);
    expect(() => compileDocument("/draft/doc.json", { fs, assetsDirs: ["/assets"] })).toThrow("Asset not found");
    expect(attempted).toContain("/draft/missing.png");
    expect(attempted).toContain("/assets/missing.png");
  }
});

test("実在する依存ファイルと、監視する不在の画像候補を区別する", () => {
  const attempted = new Set<string>();
  const fs = trackingFs(memoryFs({ "/draft/doc.json": manifest({ body: ["one.md"] }), "/draft/one.md": "![図](logo.gif)", "/assets/logo.gif": "image" }), attempted);
  const d = compileDocument("/draft/doc.json", { fs, assetsDirs: ["/assets"] });
  expect([...d.readFiles].sort()).toEqual(["/assets/logo.gif", "/draft/doc.json", "/draft/one.md"]);
  expect(attempted).toContain("/draft/logo.gif");
  expect(attempted).toContain("/assets/logo.gif");
});

test("テーマ適用を無効にしたら standard の上書きも未配置のテーマも読まず、名前だけ保持する", () => {
  for (const name of ["standard", "custom"]) {
    const attempted = new Set<string>();
    const fs = trackingFs(memoryFs({ "/draft/doc.json": manifest({ body: ["one.md"], theme: name }), "/draft/one.md": "本文", "/shared/standard.json": JSON.stringify({ apiVersion: "docs/v1", kind: "theme", font: "BIZ UDPGothic" }) }), attempted);
    const options = { fs, themeFiles: ["/shared/standard.json", "/missing/custom.json"] };
    const d = compileDocument("/draft/doc.json", { ...options, applyTheme: false });
    expect(d.theme).toEqual(defaultTheme());
    expect(d.themeName).toBe(name);
    expect([...attempted].sort()).toEqual(["/draft/doc.json", "/draft/one.md"]);
    if (name === "standard") expect(compileDocument("/draft/doc.json", options).theme.font).toBe("BIZ UDPGothic");
  }
});
