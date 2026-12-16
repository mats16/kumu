import { writeFileSync } from "node:fs";
import { documentSource } from "@kumu/docs-core/frontmatter";

export function writeDocument(path: string, meta: object, body: string): void {
  writeFileSync(path, documentSource({ apiVersion: "docs/v1", kind: "document", ...meta }, body));
}
