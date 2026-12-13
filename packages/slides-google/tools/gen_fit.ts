// 行に収める余裕（scene.ts の FIT）を測る見本を作る（docs/rendering.md の「禁則・kern・行に収める余裕」）。
// 1 行の文字を、engine の幅（kern あり）より o pt 狭い枠に置く。Google で組んで、どの o から次の行へ送るかを、書体・太さ・大きさ・文字ごとに見る。
// 差分テストの見本（gen_corpus.ts）と違い、値を決めるのに使う。
// usage: bun packages/slides-google/tools/gen_fit.ts --out <empty-output-dir>
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { fetchFonts, fontMetrics } from "@kumu/render/raster";
import { Faces, TEXT_X, layoutParagraphs } from "@kumu/core/scene";
import { toTextParagraphs } from "../src/presentation/decode.ts";

type Obj = Record<string, any>;
const ROOT = join(import.meta.dir, "../../..");
const { values } = parseArgs({ options: { out: { type: "string" } } });
if (!values.out) throw new KumuError("--out で空の出力先を指定する");
const OUT = join(ROOT, values.out!);
mkdirSync(OUT, { recursive: true });
if (readdirSync(OUT).length) throw new KumuError(`出力先は空のフォルダを指定する: ${OUT}`);

const TEXTS = { "en-short": "Delta Lake", "en-long": "Tableau, AWS, and Azure keep data", "kata-short": "マテリアライズドビュー", "kata-long": "オーケストレーションプラットフォーム" };
const OFFSETS = [-1.25, -1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, 1.25];
type Cond = { text: keyof typeof TEXTS; size: number; bold: boolean; mono: boolean };
const conds: Cond[] = [];
for (const size of [10, 14, 24]) for (const mono of [false, true]) for (const bold of [false, true]) for (const text of Object.keys(TEXTS) as (keyof typeof TEXTS)[]) {
  if (mono && text.startsWith("kata")) continue; // 等幅の書体に和文の字はない（Noto Sans JP で描く）
  conds.push({ text, size, bold, mono });
}

const faces = new Faces(fontMetrics(await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Noto Sans Mono", "Cascadia Mono"])));
const FONT_PT = 72, PAGE_W = 12.1, PAGE_H = 4.75, PAGES_PER_DECK = 20;
// 1 行の幅（pt）。字の大きさ・太さ・書体だけを決めた textElements で測る
const style = (c: Cond) => ({ fontSize: { magnitude: c.size, unit: "PT" }, ...(c.bold && { bold: true }), ...(c.mono && { fontFamily: "Cascadia Mono" }) });
const one = (c: Cond, t: string) => ({ textElements: [{ paragraphMarker: { style: {} } }, { textRun: { content: `${t}\n`, style: style(c) } }] });
const natural = (c: Cond) => layoutParagraphs(faces, toTextParagraphs(one(c, TEXTS[c.text])), 1e6).lines[0]!.w;

// 枠の w（in）は字の場所の幅。箱は左右に INSET（0.1 in）ずつ広がり、engine は TEXT_X ずつ引く
type Item = { type: "text"; text: string; x: number; y: number; w: number; fontSize: number; bold?: boolean; mono?: boolean };
type Frame = { cond: Cond; o: number; item: Item; page: number };
const frames: Frame[] = [];
let page = 0, x = 0, y = 0, rowH = 0;
for (const c of conds) for (const o of OFFSETS) {
  const w = Math.round(((natural(c) - o - (14.4 - 2 * TEXT_X)) / FONT_PT) * 10000) / 10000;
  const h = (c.size * 1.2 * 2 + 14.4) / 72 + 0.1;
  if (x + w > PAGE_W) { x = 0; y += rowH; rowH = 0; }
  if (y + h > PAGE_H) { page++; x = 0; y = 0; rowH = 0; }
  frames.push({ cond: c, o, page, item: { type: "text", text: TEXTS[c.text], x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, w, fontSize: c.size, ...(c.bold && { bold: true }), ...(c.mono && { mono: true }) } });
  x += w + 0.3;
  rowH = Math.max(rowH, h);
}

const pages = page + 1, decks = Math.ceil(pages / PAGES_PER_DECK);
for (let d = 0; d < decks; d++) {
  const dir = join(OUT, String(d + 1)), ps = Array.from({ length: Math.min(PAGES_PER_DECK, pages - d * PAGES_PER_DECK) }, (_, i) => d * PAGES_PER_DECK + i);
  mkdirSync(dir, { recursive: true });
  for (const p of ps) writeFileSync(join(dir, `p${String(p + 1).padStart(2, "0")}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: `行に収める余裕 ${p + 1}`, kicker: "fit", body: [{ type: "frame", h: PAGE_H, items: frames.filter((f) => f.page === p).map((f) => f.item) }] }, null, 1) + "\n");
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: `行に収める余裕の見本 ${d + 1}｜Internal Only`, theme_name: "navy", authorNotes: ["packages/slides-google/tools/gen_fit.ts で作った。1 行の文字を engine の幅より o pt 狭い枠に置き、Google が送る o を測る（docs/rendering.md）"], pages: ps.map((p) => `p${String(p + 1).padStart(2, "0")}.json`) }, null, 1) + "\n");
}

// 組んだ枠の実際の幅から o を測り直す（w の丸めと spec の配置を含める）
const out: Obj[] = [];
for (let d = 0; d < decks; d++) {
  const l = await loadDeck(join(OUT, String(d + 1), "deck.json"), { copyright: "© Example", company: "Example", assetsDirs: [] });
  const pres = presentationOf(l) as Obj, n = Math.min(PAGES_PER_DECK, pages - d * PAGES_PER_DECK);
  for (let i = 0; i < n; i++) {
    const p = d * PAGES_PER_DECK + i, els = (pres.slides[pres.slides.length - n + i].pageElements as Obj[]).filter((e) => e.shape?.text && e.shape.text.textElements.some((t: Obj) => Object.values(TEXTS).includes(t.textRun?.content?.trim())));
    const fs = frames.filter((f) => f.page === p);
    if (els.length !== fs.length) throw new Error(`p${p + 1}: 枠 ${fs.length} に要素 ${els.length}`);
    fs.forEach((f, k) => {
      const e = els[k]!, t = e.shape.text, avail = (e.size.width.magnitude * e.transform.scaleX) / 12700 - 2 * TEXT_X;
      if (t.textElements.some((x: Obj) => x.textRun?.content?.includes("\v"))) throw new Error(`p${p + 1}: 組む側が改行を入れた ${TEXTS[f.cond.text]}`);
      const lines = layoutParagraphs(faces, toTextParagraphs(t), avail).lines;
      out.push({ deck: d + 1, page: i + 1, k: k + 1, ...f.cond, o: Math.round((layoutParagraphs(faces, toTextParagraphs(t), 1e6).lines[0]!.w - avail) * 1000) / 1000, local: lines.length,
        label: [...lines.map((l) => l.pieces.map((q) => q.text).join("")).join(" ").trim()].slice(0, 20).join("") });
    });
  }
}
writeFileSync(join(OUT, "frames.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`${conds.length} 条件 × ${OFFSETS.length} 幅 = ${out.length} 枠、${pages} ページ（${decks} デッキ）→ ${OUT}`);
