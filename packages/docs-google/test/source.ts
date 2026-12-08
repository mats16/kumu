import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export function writeDocument(path: string, meta: object, body: string): void {
  const name = basename(path).replace(/\.[^.]+$/, "") + "-body.md";
  writeFileSync(join(dirname(path), name), body);
  writeFileSync(path, JSON.stringify({ apiVersion: "docs/v1", kind: "document", ...meta, body: [name] }));
}
