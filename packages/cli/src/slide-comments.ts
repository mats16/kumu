import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { fileId } from "@kumu/core/remote";
import { readPageSources } from "@kumu/slides-core/spec/read-pages";
import { PAGE_KEY, pageKey } from "@kumu/slides-google/presentation/page-identity";
import { SLIDES, type GoogleClient } from "@kumu/google";
import type { Dict } from "@kumu/elements/theme";
import { requireRemoteFileId } from "./remote.ts";
import { relativePageFile } from "./slide-pages.ts";
import { readDeckManifest } from "./slide-publish.ts";

function elements(items: Dict[] = []): Dict[] {
  return items.flatMap(e => e.elementGroup ? [e, ...elements(e.elementGroup.children)] : [e]);
}

function textOf(t?: Dict): string {
  return (t?.textElements ?? []).map((e: Dict) => (e.textRun ?? e.autoText)?.content ?? "").join("");
}

type Target = { elementId: string; text?: string; rawText?: string; row?: number; column?: number };

function targets(e: Dict): Target[] {
  const elementId = e.objectId;
  if (e.table) return ((e.table.tableRows ?? []) as Dict[]).flatMap((r, row) =>
    ((r.tableCells ?? []) as Dict[]).map((c, column) => ({ elementId, row: (c.location?.rowIndex ?? row) + 1, column: (c.location?.columnIndex ?? column) + 1, text: textOf(c.text) })));
  const rawText = textOf(e.shape?.text);
  const text = [rawText, e.title, e.description].find(value => value?.trim());
  return [{ elementId, text, rawText }];
}

function anchoredElements(anchor: Dict, slideId: string, items: Target[]) {
  return (anchor.objectAnchors ?? []).flatMap((obj: Dict) => {
    const elementId = obj.objectId;
    if (elementId === slideId) return [];
    const cells = obj.tableCellAnchors?.cellRanges;
    if (cells?.length) return cells.map(({ cellLocation, ranges }: Dict) => {
      const row = (cellLocation?.rowIndex ?? 0) + 1, column = (cellLocation?.columnIndex ?? 0) + 1;
      const cell = items.find(e => e.elementId === elementId && e.row === row && e.column === column);
      return { elementId, row, column, ranges, text: cell?.text };
    });
    const item = items.find(e => e.elementId === elementId && !e.row);
    const ranges = obj.shapeTextAnchors?.ranges;
    return [{ elementId, text: ranges?.length ? item?.rawText : item?.text, ranges }];
  });
}

function message(m: Dict) {
  return { id: m.postId, author: m.author?.displayName, createdTime: m.createTime, content: m.content, action: m.commentAction };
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
  const fields = "title,comments,slides(objectId,commentAnchors,pageElements(objectId,title,description,"
    + "shape(text),table(tableRows(tableCells(location,text))),elementGroup(children)),"
    + "slideProperties(notesPage(objectId,commentAnchors,notesProperties(speakerNotesObjectId),pageElements(objectId,shape(text)))))";
  const deck = await client.request("GET", `${SLIDES}/${pid}?commentsViewMode=COMMENTS_VIEW_MODE_INCLUDED&fields=${fields}`);
  const pages = ((deck.slides ?? []) as Dict[]).flatMap((s: Dict, i: number) => {
    const slideId = s.objectId;
    const source = sources.get(PAGE_KEY.exec(slideId)?.[1] ?? "") ?? undefined;
    const items = elements(s.pageElements).flatMap(targets);
    const page = { page: i + 1, slideId, source, firstText: items.find(e => e.text?.trim())?.text?.trim() };
    const body = { ...page, items, anchors: (s.commentAnchors ?? []) as Dict[], notesPageId: undefined };
    const notes = s.slideProperties?.notesPage;
    if (!notes) return [body];
    const speaker = elements(notes.pageElements).find(e => e.objectId === notes.notesProperties?.speakerNotesObjectId);
    return [body, { ...page, notesPageId: notes.objectId, items: speaker ? targets(speaker) : [], anchors: (notes.commentAnchors ?? []) as Dict[] }];
  });
  const comments = ((deck.comments ?? []) as Dict[]).filter(c => !c.headPost.deleted).map(c => {
    const quote = c.plainTextQuote;
    const anchored = pages.flatMap(({ items, anchors, ...page }) =>
      anchors.filter(a => a.anchorId && a.anchorId === c.anchorId)
        .map(a => ({ ...page, elements: anchoredElements(a, page.notesPageId ?? page.slideId, items) })));
    const candidates = anchored.length ? anchored : pages.flatMap(({ items, anchors, ...page }) => {
      const matches = quote?.trim() ? items.filter(e => e.text?.includes(quote.trim())).map(({ rawText, ...target }) => target) : [];
      return matches.length ? [{ ...page, elements: matches }] : [];
    });
    return { ...message(c.headPost), id: c.commentId, resolved: c.status === "RESOLVED", quote, anchorId: c.anchorId,
      location: { match: anchored.length ? "anchor" : candidates.length ? "quote" : "unknown", candidates },
      replies: (c.replies ?? []).filter((r: Dict) => !r.deleted).map(message) };
  });
  return { presentationId: pid, title: deck.title, comments };
}
