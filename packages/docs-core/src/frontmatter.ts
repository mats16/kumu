import { parseDocument, stringify } from "yaml";
import { KumuError } from "@kumu/core/errors";

export function documentSource(meta: object, body = ""): string {
  return "---\n" + stringify(meta) + "---\n" + body;
}

export function frontmatter(raw: string, file: string) {
  return parseFrontmatter(raw, file, false)!;
}

export function discoverDocument(raw: string, file: string) {
  return parseFrontmatter(raw, file, true);
}

function parseFrontmatter(raw: string, file: string, discover: boolean) {
  const match = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(raw);
  if (!match || match.index !== 0) {
    if (discover && (!/^\uFEFF?---[ \t]*\r?\n/.test(raw) || parseDocument(raw).get("apiVersion") !== "docs/v1")) return;
    throw new KumuError(`${file}: Start the Markdown document with YAML front matter between --- lines (apiVersion: docs/v1, kind: document, name: ...).`, { file, pointer: "", line: 1 });
  }
  const body = raw.slice(match[0].length);
  let line = 1;
  try {
    // 開始区切りの分だけ空行を置き、YAML のエラー位置も原稿に合わせる。
    const yaml = parseDocument("\n" + match[2], { stringKeys: true });
    if (discover && yaml.get("apiVersion") !== "docs/v1") return;
    const problem = yaml.errors[0] ?? yaml.warnings[0];
    if (problem) {
      line = problem.linePos?.[0]?.line ?? 1;
      throw problem;
    }
    // 再保存時に YAML の開始記号が単独行になり、Markdown の終了区切りと衝突する。
    if (yaml.directives?.docStart) throw new Error("Remove the extra YAML document start (---) inside the front matter.");
    const data: unknown = yaml.toJS({ maxAliasCount: 0 });
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Expected a mapping");
    if ("apiVersion" in data && data.apiVersion === "docs/v1" && Object.hasOwn(data, "body"))
      throw new KumuError(`${file}: Remove body from the YAML front matter and put all document text below the closing --- in this Markdown file.`, { file, pointer: "/body" });
    return {
      data: data as Record<string, unknown>, body,
      // 空行に置き換え、本文の行番号を原稿と合わせる。
      markdown: "\n".repeat(match[0].split("\n").length - 1) + body.replace(/\r\n?/g, "\n"),
      update(fields: Record<string, unknown>) {
        for (const [key, value] of Object.entries(fields)) yaml.set(key, value);
        const newline = match[1]!.endsWith("\r\n") ? "\r\n" : "\n";
        return match[1] + yaml.toString({ lineWidth: 0 }).replaceAll("\n", newline) + raw.slice(match[1]!.length + match[2]!.length);
      },
    };
  } catch (error) {
    if (error instanceof KumuError) throw error;
    throw new KumuError(`${file}: Invalid YAML front matter: ${(error as Error).message}`, { file, pointer: "", line });
  }
}
