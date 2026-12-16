import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";

export type NewInput = { file: string } & (
  | { kind: "slides"; create: Record<string, never> }
  | { kind: "canvas"; create: Record<string, never> }
  | { kind: "docs"; create: { body: string } }
);

export function createInput(dir: string, input: NewInput, en: boolean): void {
  const { file } = input;
  const write = (path: string, data: object | string) => writeFileSync(join(dir, path),
    typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
  function pair(path: string, content: object | string, manifest: object) {
    write(path, content);
    try { write(file, manifest); }
    catch (e) { unlinkSync(join(dir, path)); throw e; }
  }
  try {
    if (input.kind === "canvas") {
      write(file, { apiVersion: "canvas/v1", kind: "canvas", name: en ? "New canvas" : "新しい Canvas", layout: "mindmap", nodes: [{ id: "root", type: "card", title: en ? "First idea" : "最初のアイデア" }], edges: [] });
    } else if (input.kind === "docs") {
      const { body } = input.create;
      const name = en ? "New document" : "新しい文書";
      pair(body, name + "\n", { apiVersion: "docs/v1", kind: "document", name, body: [body] });
    } else {
      const name = en ? "New presentation" : "新しいプレゼンテーション";
      write(file, `<!doctype html>
<html lang="${en ? "en" : "ja"}">
<head>
  <meta charset="utf-8">
  <title>${name}</title>
  <style>
    #cover { background: var(--inverse); color: var(--ON_INVERSE) }
    #cover h1 { position: absolute; left: 80px; top: 280px; width: 1120px; min-height: 100px; font-size: 56px }
  </style>
</head>
<body>
  <section data-slide id="cover">
    <h1 id="title">${name}</h1>
  </section>
</body>
</html>
`);
    }
  } catch (e) {
    throw new KumuError(en ? `Could not create ${file}. Check for duplicate filenames and folder write access.\n${(e as Error).message}` : `${file} を作成できません。ファイル名の重複とフォルダの書き込み権限を確認してください。\n${(e as Error).message}`);
  }
}
