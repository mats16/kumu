import { documentSource } from "@kumu/docs-core/frontmatter";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";

export type NewInput = { file: string } & (
  | { kind: "slides"; create: { cover: string } }
  | { kind: "canvas"; create: Record<string, never> }
  | { kind: "docs"; create: Record<string, never> }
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
      const name = en ? "New document" : "新しい文書";
      write(file, documentSource({ apiVersion: "docs/v1", kind: "document", name }, name + "\n"));
    } else {
      const { cover } = input.create;
      const name = en ? "New presentation" : "新しいプレゼンテーション";
      pair(cover, { apiVersion: "slides/v1", kind: "page", type: "cover", title: name },
        { apiVersion: "slides/v1", kind: "deck", name, pages: [cover] });
    }
  } catch (e) {
    throw new KumuError(en ? `Could not create ${file}. Check for duplicate filenames and folder write access.\n${(e as Error).message}` : `${file} を作成できません。ファイル名の重複とフォルダの書き込み権限を確認してください。\n${(e as Error).message}`);
  }
}
