// スキルの見本（skills/kumu-slides/examples/gallery）を描いた画像を images/<ページのファイル名>.webp に書く。見本か描画を直したら回す:
//   bun packages/slides-google/tools/gen_skill_gallery.ts
// ファイル名にするのは、ページを足しても並べ替えても、リファレンスの画像の参照がずれないようにするため。
import { mkdtempSync, readFileSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { deckFonts, FONTS_DIR, imageResolver } from "@kumu/slides-render/html";
import { renderImages } from "@kumu/slides-render/raster";

const dir = join(import.meta.dir, "../../../skills/kumu-slides/examples/gallery");
const deck = join(dir, "deck.json");
const out = join(dir, "images");
const tmp = mkdtempSync(join(dir, ".gallery-"));
try {
  const l = await loadDeck(deck, { copyright: "© 2026 Example, Inc." });
  const p = presentationOf(l), warnings: string[] = [];
  const rendered = await renderImages(p, { fonts: await deckFonts(FONTS_DIR, l, p), resolveImage: await imageResolver(p, l.deck.images), out: join(tmp, "render"), warnings });
  if (warnings.length) throw new Error(warnings.join("\n"));
  const pages: string[] = JSON.parse(readFileSync(deck, "utf8")).pages;
  const staged = join(tmp, "images");
  mkdirSync(staged);
  pages.forEach((p, i) => renameSync(rendered[i]!, join(staged, `${basename(p, ".json")}.webp`)));
  rmSync(out, { recursive: true, force: true });
  renameSync(staged, out);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
