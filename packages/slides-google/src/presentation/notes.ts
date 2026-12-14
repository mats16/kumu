import { flattenElements, readParagraphs, paragraphText } from "./elements.ts";

/** ページのスピーカーノートの文字。 */
export function noteText(s: any): string {
  const notes = s.slideProperties?.notesPage ?? {};
  const spk = notes.notesProperties?.speakerNotesObjectId;
  const out: string[] = [];
  for (const [e] of flattenElements(notes.pageElements ?? [])) if (e.objectId === spk) for (const x of readParagraphs(e.shape?.text)) out.push(paragraphText(x));
  return out.join("\n");
}

const rstripNl = (s: string) => s.replace(/\n+$/, "");

/** ページの番号（"1" から）→ スピーカーノートの文字（末尾の改行は落とす。Slides が読み返すときに付ける）。 */
export const notesOf = (slides: any[]): Record<string, string> => Object.fromEntries(slides.map((s, i) => [String(i + 1), rstripNl(noteText(s))]));

/** ノートを script（ページの番号 → 文字。null のページは触らない）に書き換える要求。変わらないページは書かない。 */
export function noteReqs(slides: any[], script: Record<string, string | null>, font: string): any[] {
  const reqs: any[] = [], before = notesOf(slides);
  slides.forEach((s, k) => {
    const i = String(k + 1), t = script[i];
    if (t === undefined) throw new Error(`Speaker notes script is missing page ${i}`);
    if (t === null || t === before[i]) return;
    const nid = s.slideProperties.notesPage.notesProperties.speakerNotesObjectId; // 枠がまだなくても、insertText が作る
    if (before[i]) reqs.push({ deleteText: { objectId: nid, textRange: { type: "ALL" } } });
    if (t) reqs.push({ insertText: { objectId: nid, insertionIndex: 0, text: t } },
      { updateTextStyle: { objectId: nid, textRange: { type: "ALL" }, style: { fontFamily: font }, fields: "fontFamily" } });
  });
  return reqs;
}
