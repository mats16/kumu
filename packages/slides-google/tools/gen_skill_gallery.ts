// スキルの見本（skills/kumu-slides-composers/examples/gallery）を描いた画像を previews/<ページのファイル名>.webp に書く。見本か描画を直したら回す:
//   bun packages/slides-google/tools/gen_skill_gallery.ts
// ファイル名にするのは、ページを足しても並べ替えても、リファレンスの画像の参照がずれないようにするため。
import { fontsCacheDir } from "@kumu/core/home";
import { mkdtempSync, readFileSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { loadDeck } from "../src/prepare-deck.ts";
import { sceneFonts, imageResolver } from "@kumu/render/html";
import { renderImages } from "@kumu/render/raster";

const dir = join(import.meta.dir, "../../../skills/kumu-slides-composers/examples/gallery");
const deck = join(dir, "deck.json");
const out = join(dir, "previews");
const tmp = mkdtempSync(join(dir, ".gallery-"));
try {
  const l = await loadDeck(deck, { copyright: "© 2026 Example, Inc." });
  const p = l.deck.scene!, warnings: string[] = [];
  const rendered = await renderImages(p, { fonts: await sceneFonts(fontsCacheDir(), p), resolveImage: await imageResolver(p, l.deck.fs), out: join(tmp, "render"), warnings });
  if (warnings.length) throw new Error(warnings.join("\n"));
  const pages: string[] = JSON.parse(readFileSync(deck, "utf8")).pages;
  const staged = join(tmp, "previews");
  mkdirSync(staged);
  pages.forEach((p, i) => renameSync(rendered[i]!, join(staged, `${basename(p, ".json")}.webp`)));
  rmSync(out, { recursive: true, force: true });
  renameSync(staged, out);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
