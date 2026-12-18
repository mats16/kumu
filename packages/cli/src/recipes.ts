import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { kumuHome } from "@kumu/core/home";
import { nearKey } from "@kumu/core/schema";

const label = z.string().trim().min(1);
const schema = z.strictObject({
  description: label,
  targets: z.array(label).nonempty().optional(),
  audience: z.array(label).nonempty().optional(),
  per_material: z.boolean().optional(),
  step: label.optional(),
});

export function decodeUtf8(bytes: Buffer) {
  if (!isUtf8(bytes)) throw new KumuError("Invalid UTF-8. Convert the file to UTF-8 before editing.");
  return bytes.toString("utf8");
}

// 本文の先読みを避けるため、終端行の改行で正確に止める。
export function recipeHeader(fd: number) {
  const buf = Buffer.alloc(16384);
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    const eof = !readSync(fd, buf, i, 1, null);
    if (!eof && buf[i] !== 10) continue;
    const line = decodeUtf8(buf.subarray(start, i)).trimEnd();
    if (!start && line !== "---") break;
    if (start && line === "---") return {
      frontmatter: parseHeader(buf.toString("utf8", 0, start)),
      header: buf.toString("utf8", 0, eof ? i : i + 1),
    };
    if (eof) break;
    start = i + 1;
  }
  throw new KumuError("Enclose YAML frontmatter in --- lines within the first 16 KiB.");
}

function parseHeader(yaml: string) {
  // 既存の一行説明では「例: 値」のコロンも説明の一部。
  let doc = parseDocument(yaml, { prettyErrors: false });
  if (doc.errors[0]?.code === "BLOCK_AS_IMPLICIT_KEY") {
    doc = parseDocument(yaml.replace(/^description:[ \t]+([^"'|>\s].*?:[ \t].*)$/gm,
      (_, value: string) => "description: " + JSON.stringify(value)), { prettyErrors: false });
  }
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem) throw new KumuError(problem.message);
  const data = doc.toJS({ maxAliasCount: 0 });
  const checked = schema.safeParse(data);
  if (!checked.success) {
    const issue = checked.error.issues.find(i => i.code === "unrecognized_keys") ?? checked.error.issues[0]!;
    if (issue.code === "unrecognized_keys") {
      const key = issue.keys[0]!, near = nearKey(key, Object.keys(schema.shape));
      throw new KumuError(`Unknown key ${key}. ${near ? "Did you mean " + near + "?" : "Remove it."}`);
    }
    throw new KumuError(`${issue.path.join(".")}: ${issue.message}`);
  }
  return checked.data;
}

export function recipes(action: "list" | "lint" | "read" | "snapshot", id?: string, project?: string, home = kumuHome()) {
  const items: { id: string; path: string; frontmatter: z.infer<typeof schema> }[] = [];
  const errors: string[] = [];
  const files = new Map<string, string>();
  function scan(dir: string, prefix: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) scan(path, prefix + "/" + entry.name);
      if (entry.isFile() && entry.name === "RECIPE.md" && prefix.includes("/")) files.set(prefix, path);
    }
  }
  for (const [scope, root] of [["user", home], ["project", project]] as const) {
    if (!root) continue;
    const dir = join(root, "recipes");
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isDirectory()) throw new KumuError(`Use a real directory for ${dir}, not a file or link.`);
    scan(dir, scope);
  }
  const reading = action === "read" || action === "snapshot";
  if (reading && (!id || !files.has(id))) {
    const near = nearKey(id ?? "", [...files.keys()]);
    throw new KumuError(`Unknown recipe ${id}. ${near ? "Did you mean " + near + "?" : "Use an ID from recipes list with the same root."}`);
  }
  for (const [name, path] of [...files].sort(([a], [b]) => a.localeCompare(b, "en"))) {
    if (id && name !== id) continue;
    try {
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        if (!fstatSync(fd).isFile()) throw new KumuError("Use a regular file.");
        const { frontmatter, header } = recipeHeader(fd);
        const item = { id: name, path, frontmatter };
        if (reading) {
          const body = decodeUtf8(readFileSync(fd));
          const revision = createHash("sha256").update(JSON.stringify(item.frontmatter)).update(body).digest("hex");
          return action === "snapshot" ? { ...item, body, revision, raw: header + body } : { ...item, body, revision };
        }
        items.push(item);
      } finally { closeSync(fd); }
    } catch (e) {
      errors.push(`${path}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (action === "list") return { items, errors };
  if (errors.length) throw new KumuError(errors.join("\n"));
  return { valid: items.length };
}
