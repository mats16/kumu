// fixtures/slides/<theme>/resolved.json（spec が解いた形。spec.test が書く）を、specPage と同じ呼び出し（drawElements）で Deck に流す。
import { MUTED } from "@kumu/elements/palette";
import { nodeFs } from "@kumu/core/fs-node";
import { SceneBuilder } from "@kumu/slides-core/layout/scene-builder";
import { makeDeck } from "../src/presentation/deck.ts";
import { simulatePresentation } from "../src/presentation/simulate.ts";
import { drawElements } from "@kumu/slides-core/spec/layout-page";
import { specColor, specMd } from "@kumu/elements/spec/md";
import { deckContext } from "@kumu/slides-core/theme";
import { type Dict } from "@kumu/elements/theme";
import { resolveRequests } from "@kumu/slides-google/presentation/theme";
import { readFx } from "../../../tools/fixtures.ts";

export const THEMES = ["navy", "white", "blue"] as const;
const NAME = "JSON のページの見本｜Internal Only"; // fixtures/samples/deck.json の name

/** 解いた形のページ e を組む。 */
function page(d: SceneBuilder, e: Dict): void {
  const { type, loc, els, band, citation, speakerNotes, ...kw } = e;
  if ("bg" in kw) kw.bg = specColor(kw.bg);
  const sid: string = (d as any)[type](kw);
  d.pageNames[loc.replace(/^.*\//, "").replace(/\.[^.]*$/, "")] = sid;
  drawElements(d, sid, els);
  if (band) {
    const b = typeof band === "string" ? { text: band } : band;
    d.band(sid, b.text, b.sub ?? null);
  }
  if (citation) d.source(sid, specMd(citation, MUTED, `${loc}.citation`));
  if (speakerNotes) d.note(sid, speakerNotes);
}

/** テーマの見本のデッキを組み、[マスター, 要求, presentations.get の形, meta] を返す。 */
export function replay(theme: string): { masters: unknown; requests: Dict[]; local: unknown; meta: Dict } {
  const [, , p, themeCtx] = deckContext({ theme_name: theme }, { fs: nodeFs(), copyright: "© Example", company: "Example" });
  const d = makeDeck((b) => {
    for (const e of readFx(`slides/${theme}/resolved.json`)) page(b, e);
  }, NAME, { run: "r0", theme: themeCtx });
  const images = d.images.map((i) => i.replace(process.cwd() + "/", "")); // 見本のパスは <assets>/… で、Deck.image が今いるフォルダからの絶対パスにする
  const requests = resolveRequests(d, p);
  return { masters: p, requests, local: simulatePresentation(requests, d, p), meta: { slides: d.slides, images, notes: d.notes, warnings: d.warnings, dark: [...d.dark].sort() } };
}
