import { documentSource, frontmatter } from "../src/frontmatter.ts";
import { expect, test } from "bun:test";
import { memoryFs, trackingFs } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { compileDocument, compileDocumentWithManifest } from "../src/compile-document.ts";
import { defaultTheme } from "../src/theme.ts";
import { documentBrief, documentSchema } from "../src/schema.ts";

const manifest = (extra = {}, body = "本文") => documentSource({ apiVersion: "docs/v1", kind: "document", name: "題", ...extra }, body);
test("書き出し先は本文と同じ doc.md から読み、文書のメタ情報に含めない", () => {
  const remote = { google: { fileId: "original" } };
  const fs = memoryFs({ "doc.md": manifest({ remote }) });
  const loaded = compileDocumentWithManifest("doc.md", { fs });
  expect(loaded.manifest.remote).toEqual(remote);
  expect(loaded.document.meta).not.toHaveProperty("remote");
});

test("画像は文書からの相対パスで解く", () => {
  const fs = memoryFs({ "doc.md": manifest({}, "![一](img.png)\n\n![二](sub/img.png)\n"), "img.png": "", "sub/img.png": "" });
  const d = compileDocument("doc.md", { fs });
  expect(d.blocks.filter((b) => b.kind === "image").map((b) => [b.src, b.caption])).toEqual([["img.png", "図 1　一"], ["sub/img.png", "図 2　二"]]);
  expect(d.readFiles).toContain("/sub/img.png");
});

test("未知キー・排他・分割・front matter を位置付きで拒否する", () => {
  for (const [extra, body, pointer] of [
    [{ boddy: [] }, "本文", "/boddy"],
    [{ cover: { lines: ["題"] }, title: "題" }, "本文", "/cover"],
    [{ subtitle: "副題" }, "本文", "/subtitle"],
    [{ body: ["one.md", "./one.md"] }, "本文", "/body"],
    [{}, "---\nname: 旧\n---\n本文", ""],
  ] as const) {
    const fs = memoryFs({ "doc.md": manifest(extra, body) });
    let error: unknown;
    try { compileDocument("doc.md", { fs }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(KumuError);
    expect((error as KumuError).origin?.pointer).toBe(pointer);
  }
});

test("骨組みの承認は節名と理由を別々に保ち、スキーマにも必須フィールドを出す", () => {
  const skeletonOk = [{ section: "Intro: Background", reason: "History: approved" }, { section: "要旨\n背景」", reason: "確認: 済み" }];
  const d = compileDocument("doc.md", { fs: memoryFs({ "doc.md": manifest({ skeletonOk }) }) });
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
    const fs = memoryFs({ "doc.md": manifest({ skeletonOk: [entry] }) });
    let error: unknown;
    try { compileDocument("doc.md", { fs }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(KumuError);
    expect((error as KumuError).origin?.file).toBe("doc.md");
    expect((error as KumuError).origin?.pointer).toBe(pointer);
  }
});

test("欠落した本文画像と表紙ロゴも、存在を調べた全候補を再試行の依存に残す", () => {
  for (const cover of [false, true]) {
    const attempted = new Set<string>();
    const fs = trackingFs(memoryFs({ "/draft/doc.md": manifest(cover ? { cover: { lines: ["題"], logo: "missing.png" } } : {}, cover ? "本文" : "![図](missing.png)") }), attempted);
    expect(() => compileDocument("/draft/doc.md", { fs, assetsDirs: ["/assets"] })).toThrow("Asset not found");
    expect(attempted).toContain("/draft/missing.png");
    expect(attempted).toContain("/assets/missing.png");
  }
});

test("実在する依存ファイルと、監視する不在の画像候補を区別する", () => {
  const attempted = new Set<string>();
  const fs = trackingFs(memoryFs({ "/draft/doc.md": manifest({}, "![図](logo.gif)"), "/assets/logo.gif": "image" }), attempted);
  const d = compileDocument("/draft/doc.md", { fs, assetsDirs: ["/assets"] });
  expect([...d.readFiles].sort()).toEqual(["/assets/logo.gif", "/draft/doc.md"]);
  expect(attempted).toContain("/draft/logo.gif");
  expect(attempted).toContain("/assets/logo.gif");
});

test("テーマ適用を無効にしたら standard の上書きも未配置のテーマも読まず、名前だけ保持する", () => {
  for (const name of ["standard", "custom"]) {
    const attempted = new Set<string>();
    const fs = trackingFs(memoryFs({ "/draft/doc.md": manifest({ theme: name }), "/shared/standard.json": JSON.stringify({ apiVersion: "docs/v1", kind: "theme", font: "BIZ UDPGothic" }) }), attempted);
    const options = { fs, themeFiles: ["/shared/standard.json", "/missing/custom.json"] };
    const d = compileDocument("/draft/doc.md", { ...options, applyTheme: false });
    expect(d.theme).toEqual(defaultTheme());
    expect(d.themeName).toBe(name);
    expect([...attempted].sort()).toEqual(["/draft/doc.md"]);
    if (name === "standard") expect(compileDocument("/draft/doc.md", options).theme.font).toBe("BIZ UDPGothic");
  }
});

test("先頭の YAML を本文に含めず、元の行番号を保つ", () => {
  const raw = "\uFEFF---\r\napiVersion: docs/v1\r\nkind: document\r\nname: '題: 例'\r\n---\r\n# 要旨\r\n\r\n本文";
  const fs = memoryFs({ "report.md": raw });
  const d = compileDocument("report.md", { fs });
  expect(d.name).toBe("題: 例");
  expect(d.blocks.map(b => [b.origin?.file, b.origin?.line])).toEqual([["report.md", 6], ["report.md", 8]]);
});

test("区切りの欠落、重複キー、不正な YAML、本文から自身への参照を拒否する", () => {
  for (const raw of ["# 要旨", "---\nname: test", "---\nname: [\n---\n", "---\nname: x\nname: y\n---\n", manifest({ body: ["./doc.md"] })]) {
    expect(() => compileDocument("doc.md", { fs: memoryFs({ "doc.md": raw }) })).toThrow(KumuError);
  }
});

test("保存時に閉じ区切りへ変わる YAML の開始記号は読み込み時に拒否する", () => {
  for (const header of ["--- # settings\napiVersion: docs/v1\nkind: document\nname: abc", "--- {apiVersion: docs/v1, kind: document, name: abc}"]) {
    expect(() => frontmatter(`---\n${header}\n---\n本文`, "doc.md")).toThrow("Remove the extra YAML document start");
  }
  const source = manifest({ description: "最初\n---\n最後" }, "本文\n---\n続き");
  const renamed = frontmatter(source, "doc.md").update({ name: "更新" });
  const saved = frontmatter(renamed, "doc.md").update({ remote: { google: { fileId: "new" } } });
  expect(frontmatter(saved, "doc.md")).toMatchObject({
    data: { name: "更新", description: "最初\n---\n最後", remote: { google: { fileId: "new" } } },
    body: "本文\n---\n続き",
  });
});

test("説明内の Unicode 改行で囲まれた --- は保存後も本文の区切りにならない", () => {
  const remote = { google: { fileId: "original" } };
  for (const sep of ["\u2028", "\u2029"]) {
    const description = `要旨${sep}---${sep}補足`;
    const saved = frontmatter(manifest({ description: "旧", remote }), "doc.md").update({ description });
    expect(frontmatter(saved, "doc.md")).toMatchObject({ data: { description, remote }, body: "本文" });
  }
});
