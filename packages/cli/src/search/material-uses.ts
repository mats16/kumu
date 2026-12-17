import { dirname, resolve } from "node:path";
import type { ReferenceMatches } from "@kumu/core/refs-search";
import { referencePath } from "./discover.ts";
import type { Metadata } from "./extract.ts";

export type Material = { file: string; title: string } & (
  | { kind: "slides"; pageCount: number }
  | { kind: "canvas"; nodeCount: number }
  | { kind: "docs"; subtitle: string }
);
type Use = { file: string; page?: number };
const factKey = (file: string, id: string) => JSON.stringify([file, id]);

export function createMaterialLookup(files: Map<string, Metadata>) {
  const uses = new Map<string, Use[]>(), resolved = new Set<Material["kind"]>();
  function target(file: string, name: string) {
    const path = resolve(dirname(file), name);
    return files.has(path) ? path : referencePath(file, name);
  }

  function add(key: string, use: Use) {
    const list = uses.get(key) ?? [];
    list.push(use);
    uses.set(key, list);
  }
  function mark(path: string, use: Use, ledger?: string) {
    const source = files.get(path);
    if (!source) return;
    add(path, use);
    if (ledger && "factIds" in source) for (const id of source.factIds) add(factKey(ledger, id), use);
  }

  function listMaterials(include: (file: string) => boolean): Material[] {
    const materials: Material[] = [];
    for (const [file, meta] of files) {
      if (!include(file)) continue;
      const { title } = meta;
      if (meta.type === "canvas") materials.push({ file, title, kind: "canvas", nodeCount: meta.nodeCount });
      if (meta.type === "document") materials.push({ file, title, kind: "docs", subtitle: meta.subtitle });
      if (meta.type === "html") materials.push({ file, title, kind: "slides", pageCount: meta.pageCount });
    }
    return materials;
  }

  function resolveUses(kind: Material["kind"]) {
    if (resolved.has(kind)) return;
    for (const [file, meta] of files) {
      if (meta.kind !== kind) continue;
      if (meta.type === "canvas" || meta.type === "html") add(file, { file });
      if (meta.type === "html" && meta.refs) {
        const ledger = target(file, meta.refs);
        if (ledger) meta.pageFacts?.forEach((ids, index) => {
          for (const id of new Set(ids)) add(factKey(ledger, id), { file, page: index + 1 });
        });
      }
      if (meta.type === "document") {
        const refs = meta.refs && target(file, meta.refs);
        mark(file, { file }, refs);
      }
    }
    resolved.add(kind);
  }

  function usesOf(path: string, kind: Material["kind"], page?: number) {
    resolveUses(kind);
    const locations = uses.get(path) ?? [];
    return page === undefined ? locations : locations.map(({ file }) => ({ file, page }));
  }

  function factsWithUses(facts: ReferenceMatches["facts"]) {
    if (!facts.length) return [];
    resolveUses("slides");
    const ids = new Set(facts.map((f) => f.id));
    for (const meta of files.values()) {
      if ("factIds" in meta && meta.factIds.some((id) => ids.has(id))) resolveUses(meta.kind);
    }
    return facts.map(({ file, id, fact }) => {
      const locations = uses.get(factKey(file, id)) ?? [];
      // 形式の解決順によらずファイル順にし、同じ資料内では出現順を保つ。
      locations.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
      return { file, id, fact, uses: locations };
    });
  }

  return { listMaterials, usesOf, factsWithUses };
}
