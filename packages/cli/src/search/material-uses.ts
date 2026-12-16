import { dirname, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import type { ReferenceMatches } from "@kumu/core/refs-search";
import { referencedSlideLinks, referencePath } from "./discover.ts";
import type { Metadata } from "./extract.ts";

export type Material = { file: string; title: string } & (
  | { kind: "slides"; pageCount: number; htmlManifest?: true }
  | { kind: "canvas"; nodeCount: number }
  | { kind: "docs"; subtitle: string }
);
type Use = { file: string; page?: number };
const factKey = (file: string, id: string) => JSON.stringify([file, id]);

export function createMaterialLookup(files: Map<string, Metadata>) {
  const external = new Map<string, ReturnType<typeof referencedSlideLinks>>(), pageCounts = new Map<string, number>();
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

  function walkDeck(file: string, record?: typeof mark) {
    const stack = new Set<string>();
    let page = 0, visited = 0;
    function visit(path: string, ledger?: string) {
      if (stack.has(path)) return;
      // 一覧は入れ子の枚数を再利用できる。利用箇所は同じページでも出現ごとに番号が違う。
      const cached = pageCounts.get(path);
      if (!record && cached !== undefined) { page += cached; return; }
      if (++visited > 100000) throw new KumuError(`Too many references in ${file}. Check nested decks.`);
      const source = files.get(path);
      if (!source && !external.has(path)) external.set(path, referencedSlideLinks(path));
      const links = source?.kind === "slides" ? source : external.get(path);
      if (links?.type === "deck") {
        const start = page;
        record?.(path, { file });
        stack.add(path);
        // 入れ子のデッキは外側の台帳を引き継がない。
        const refs = links.refs ? target(path, links.refs) : undefined;
        for (const name of links.pages) visit(target(path, name), refs);
        stack.delete(path);
        pageCounts.set(path, page - start);
        return;
      }
      if (links?.type === "html") {
        // HTML はデッキ全体を占めるため、参照元でも原稿のページ番号をそのまま使う。
        record?.(path, { file });
        page += links.pageCount;
        return;
      }
      page++;
      if (!links) return;
      record?.(path, { file, page }, ledger);
      if (links.base) record?.(target(path, links.base), { file, page }, ledger);
    }
    visit(file);
    return page;
  }

  function listMaterials(include: (file: string) => boolean): Material[] {
    const materials: Material[] = [];
    for (const [file, meta] of files) {
      if (!include(file)) continue;
      const { title } = meta;
      if (meta.type === "canvas") materials.push({ file, title, kind: "canvas", nodeCount: meta.nodeCount });
      if (meta.type === "document") materials.push({ file, title, kind: "docs", subtitle: meta.subtitle });
      if (meta.type === "html") materials.push({ file, title, kind: "slides", pageCount: meta.pageCount });
      if (meta.type === "deck") materials.push({ file, title, kind: "slides", pageCount: walkDeck(file),
        ...(meta.pages.some(name => /\.html$/i.test(name)) && { htmlManifest: true as const }) });
    }
    return materials;
  }

  function resolveUses(kind: Material["kind"]) {
    if (resolved.has(kind)) return;
    for (const [file, meta] of files) {
      if (meta.kind !== kind) continue;
      if (meta.type === "deck") walkDeck(file, mark);
      if (meta.type === "canvas" || meta.type === "html") add(file, { file });
      if (meta.type === "document") {
        add(file, { file });
        const refs = meta.refs && target(file, meta.refs);
        for (const name of meta.body) mark(target(file, name), { file }, refs);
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
    // 台帳を指定したデッキは範囲外にもある。範囲内の本文にある事実 ID から解決する。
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
