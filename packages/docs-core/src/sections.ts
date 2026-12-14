import type { SourceOrigin } from "@kumu/core/origin";
import type { DocumentIR, Run } from "./doc.ts";

/** 本文の節（見出しか本文ファイルの先頭から、次の見出しか次のファイルの手前まで）。子の見出しは親の facts を引き継がない。
 *  title は節の名前、text は数字を照らす本文（出典の行・コード・図表の題は除く）、links は節のリンク */
export function docSections(doc: DocumentIR): { title: string; start: number; end: number; origin?: SourceOrigin; factIds?: string[]; text: string; links: string[] }[] {
  const first = doc.fileStarts[0] ?? doc.blocks.length;
  const starts = [...new Set([...doc.fileStarts, ...doc.blocks.flatMap((b, i) => b.kind === "heading" && i >= first ? [i] : [])])].sort((a, b) => a - b).filter((i) => i < doc.blocks.length);
  const plain = (runs: Run[]) => runs.map(([t]) => t).join("");
  return starts.map((start, k) => {
    const end = starts[k + 1] ?? doc.blocks.length, blocks = doc.blocks.slice(start, end), head = blocks[0]!;
    const runs: Run[][] = blocks.flatMap((b): Run[][] => b.kind === "list" ? b.items.map((x) => x.runs) : b.kind === "table" ? b.rows.flat() : "runs" in b && b.kind !== "citation" ? [b.runs] : []);
    return {
      title: head.kind === "heading" ? plain(head.runs) : "(opening)", start, end, origin: head.origin,
      factIds: doc.factBindings.find((x) => x.block === start)?.ids, text: runs.map(plain).join("\n"),
      links: blocks.flatMap((b) => (b.kind === "list" ? b.items.flatMap((x) => x.runs) : b.kind === "table" ? b.rows.flat(2) : "runs" in b ? b.runs : []).flatMap(([, st]) => st.link ? [st.link.url] : [])),
    };
  });
}
