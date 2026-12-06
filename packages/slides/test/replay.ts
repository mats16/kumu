// fixtures/slides/<theme>/resolved.json（spec が解いた形。spec.test が書く）を、specPage と同じ呼び出し（drawEls）で Deck に流す。
import { state as text } from "kumu-core/text";
import { SUB } from "../src/consts.ts";
import { Deck } from "../src/deck.ts";
import { localJson } from "../src/local.ts";
import { drawEls } from "../src/spec/files.ts";
import { specColor, specMd } from "../src/spec/md.ts";
import { deckContext, resolved, useBrand, type Dict } from "../src/theme.ts";
import { readFx } from "./fixtures.ts";

export const THEMES = ["navy", "white", "blue"] as const;
const NAME = "JSON のページの見本｜Internal Only"; // fixtures/samples/deck.json の name

/** 解いた形のページ e を組む。 */
function page(d: Deck, e: Dict): void {
  const { type, loc, els, band, source, speakerNotes, ...kw } = e;
  if ("bg" in kw) kw.bg = specColor(kw.bg);
  const sid: string = (d as any)[type](kw);
  d.pageNames[loc.replace(/^.*\//, "").replace(/\.[^.]*$/, "")] = sid;
  drawEls(d, sid, els);
  if (band) {
    const b = typeof band === "string" ? { text: band } : band;
    d.band(sid, b.text, b.sub ?? null);
  }
  if (source) d.source(sid, specMd(source, SUB, `${loc}.source`));
  if (speakerNotes) d.note(sid, speakerNotes);
}

/** テーマの見本のデッキを組み、[マスター, 要求, presentations.get の形, meta] を返す。 */
export function replay(theme: string): { masters: unknown; requests: Dict[]; local: unknown; meta: Dict } {
  text.phrases = new Map(Object.entries(readFx(`slides/${theme}/phrases.json`) as Record<string, number[] | null>).map(([k, v]) => [k, v === null ? null : new Set(v)]));
  useBrand("© Example", "Example");
  const [, , p] = deckContext(theme);
  const d = new Deck(NAME, { run: "r0" });
  for (const e of readFx(`slides/${theme}/resolved.json`)) page(d, e);
  d.finish();
  const images = d.images.map((i) => i.replace(process.cwd() + "/", "")); // 見本のパスは <assets>/… で、Deck.image が今いるフォルダからの絶対パスにする
  const requests = resolved(d, p);
  return { masters: p, requests, local: localJson(requests, d, p), meta: { slides: d.slides, images, notes: d.notes, warnings: d.warnings, dark: [...d.dark].sort() } };
}
