import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { fileId } from "@kumu/core/remote";
import { readPageSources } from "@kumu/slides-core/spec/read-pages";
import { PAGE_KEY, pageKey } from "@kumu/slides-google/presentation/page-identity";
import { listComments, SLIDES, type GoogleClient } from "@kumu/google";
import type { Dict } from "@kumu/elements/theme";
import { requireRemoteFileId } from "./remote.ts";
import { relativePageFile } from "./slide-pages.ts";
import { readDeckManifest } from "./slide-publish.ts";

function elements(items: Dict[] = []): Dict[] {
  return items.flatMap(e => e.elementGroup ? [e, ...elements(e.elementGroup.children)] : [e]);
}

function textOf(t?: Dict): string {
  return (t?.textElements ?? []).map((e: Dict) => e.textRun?.content ?? "").join("").trim();
}

function targets(e: Dict) {
  const elementId = e.objectId;
  if (e.table) return ((e.table.tableRows ?? []) as Dict[]).flatMap((r, row) =>
    ((r.tableCells ?? []) as Dict[]).map((c, column) => ({ elementId, row: (c.location?.rowIndex ?? row) + 1, column: (c.location?.columnIndex ?? column) + 1, text: textOf(c.text) })));
  return [{ elementId, text: textOf(e.shape?.text) || e.title || e.description || undefined }];
}

// アンカーのキーや ID の断片を別のページと誤認しないよう、文字列値全体で照合する。
function anchorIds(anchor?: string) {
  const ids = new Set<string>();
  if (!anchor) return ids;
  try {
    JSON.parse(anchor, (_, value) => {
      if (typeof value === "string") ids.add(value);
      return value;
    });
  } catch {
    // 解釈できないアンカーは引用文で探す。
  }
  return ids;
}

function message(m: Dict) {
  return { id: m.id, author: m.author?.displayName, createdTime: m.createdTime, content: m.content, action: m.action };
}

export async function slideComments(input: string, client: GoogleClient) {
  const sources = new Map<string, { file: string; page: number } | null>();
  let pid = /^https?:\/\//i.test(input) ? fileId(input) : input;
  if (pid === input && /\.json$/i.test(input)) {
    const file = resolve(input);
    const { data, fs } = readDeckManifest(file, "comments");
    pid = requireRemoteFileId(file, data, "presentation", `kumu new <Drive-folder> <name> ${input}`);
    const relative = relativePageFile(file);
    readPageSources(file, fs, "skip").pages.forEach(({ name, file, spot }, i) => {
      if (!name || !file) return;
      const key = pageKey(name);
      sources.set(key, sources.has(key) ? null : { file: relative(spot?.source.file ?? file), page: i + 1 });
    });
  }
  if (!/^[\w-]+$/.test(pid)) throw new KumuError("Pass a linked deck.json, Google Slides URL or presentation ID to comments.");
  const [threads, deck] = await Promise.all([
    listComments(pid, client, true),
    client.request("GET", `${SLIDES}/${pid}?fields=title,slides(objectId,pageElements(objectId,title,description,shape(text),table(tableRows(tableCells(location,text))),elementGroup(children)))`),
  ]);
  const pages = ((deck.slides ?? []) as Dict[]).map((s: Dict, i: number) => {
    const slideId = s.objectId;
    const source = sources.get(PAGE_KEY.exec(slideId)?.[1] ?? "") ?? undefined;
    const items = elements(s.pageElements).flatMap(targets);
    return { page: i + 1, slideId, source, firstText: items.find(e => e.text)?.text, items };
  });
  const comments = threads.filter(c => !c.deleted).map(c => {
    const quote = c.quotedFileContent?.value;
    const ids = anchorIds(c.anchor);
    const anchored = pages.filter(p => ids.has(p.slideId) || p.items.some(e => ids.has(e.elementId)));
    const candidates = (anchored.length ? anchored : pages).flatMap(({ items, ...page }) => {
      const selected = items.filter(e => ids.has(e.elementId));
      const matches = quote?.trim() ? (selected.length ? selected : items).filter(e => e.text?.includes(quote.trim())) : [];
      if (!anchored.length && !matches.length) return [];
      return [{ ...page, elements: matches.length ? matches : selected }];
    });
    return { ...message(c), resolved: !!c.resolved, quote, anchor: c.anchor,
      location: { match: anchored.length ? "anchor" : candidates.length ? "quote" : "unknown", candidates },
      replies: (c.replies ?? []).filter((r: Dict) => !r.deleted).map(message) };
  });
  return { presentationId: pid, title: deck.title, comments };
}
