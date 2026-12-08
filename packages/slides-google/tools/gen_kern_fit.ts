// 仮説 H（Google が行に収めるかを決める幅は、書体のファイルの「送り幅の和 + 正の kern の和」を超えない）を確かめる見本を作る（docs/plan-explicit-line-breaks.md の「G の関門」）。
// 正の kern を多く含む 1 行の文字を、judge（送り幅 + 正の kern）か adv（送り幅だけ）の幅ちょうどの枠に置く。
// judge の枠を Google が 1 つでも送れば H は崩れる。adv の枠を Google が送れば、正の kern が判定に効いていると分かる。
// usage: bun packages/slides-google/tools/gen_kern_fit.ts --out <空の出力先>
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { fetchFonts, fontMetrics } from "@kumu/slides-render/raster";
import { Faces, TEXT_X, layoutParagraphs } from "@kumu/core/scene";
import { toTextParagraphs } from "../src/google/decode.ts";

type Obj = Record<string, any>;
const ROOT = join(import.meta.dir, "../../..");
const { values } = parseArgs({ options: { out: { type: "string" } } });
if (!values.out) throw new KumuError("--out で空の出力先を指定する");
const OUT = join(ROOT, values.out!);
mkdirSync(OUT, { recursive: true });
if (readdirSync(OUT).length) throw new KumuError(`出力先は空のフォルダを指定する: ${OUT}`);

// 正の kern（upem 1000、太さ 400）: 「バン」「パン」+50、「(j」「[j」+86、「fV」+72、「fY」+64。kana は和文、括弧と英字は欧文の組
const TEXTS = { kana: "バンパンバンパンバンパンバンパン", latin: "(j[j(j[jfVfYfVfY(j[j", mixed: "バンパン(j[jfVfYバンパン", neg: "Tableauバンバン(jobs)fVfY" };
const WIDTHS = ["judge", "adv"] as const;
type Cond = { text: keyof typeof TEXTS; size: number; bold: boolean };
const conds: Cond[] = [];
for (const [size, bold] of [[10, false], [24, false], [24, true], [48, false]] as const) for (const text of Object.keys(TEXTS) as (keyof typeof TEXTS)[]) conds.push({ text, size, bold });

const ms = fontMetrics(await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP"]));
const keep = (f: (k: number) => boolean) => new Faces(ms.map((m) => ({ ...m, kern: Object.fromEntries(Object.entries(m.kern ?? {}).filter(([, k]) => f(k))) })));
const faces = { judge: keep((k) => k > 0), adv: keep(() => false), full: new Faces(ms) };
const style = (c: Cond) => ({ fontSize: { magnitude: c.size, unit: "PT" }, ...(c.bold && { bold: true }) });
const one = (c: Cond, t: string) => ({ textElements: [{ paragraphMarker: { style: {} } }, { textRun: { content: `${t}\n`, style: style(c) } }] });
const width = (f: Faces, c: Cond) => layoutParagraphs(f, toTextParagraphs(one(c, TEXTS[c.text])), 1e6).lines[0]!.w;

const FONT_PT = 72, PAGE_W = 12.1, PAGE_H = 4.75;
type Item = { type: "text"; text: string; x: number; y: number; w: number; fontSize: number; bold?: boolean };
type Frame = { cond: Cond; by: (typeof WIDTHS)[number]; item: Item; page: number };
const frames: Frame[] = [];
let page = 0, x = 0, y = 0, rowH = 0;
for (const c of conds) for (const by of WIDTHS) {
  // 枠の w（in）は字の場所の幅。箱は左右に 0.1 in ずつ広がり、engine は TEXT_X ずつ引く（gen_fit.ts と同じ）
  const w = Math.round(((width(faces[by], c) - (14.4 - 2 * TEXT_X)) / FONT_PT) * 10000) / 10000;
  // 送ったときに 2 行目が見えるよう 2 行分の高さに、隣の枠に行がかからないよう字の大きさ 1 つ分を空ける
  const h = (c.size * 1.2 * 2 + 14.4 + c.size) / 72;
  if (x + w > PAGE_W) { x = 0; y += rowH; rowH = 0; }
  if (y + h > PAGE_H) { page++; x = 0; y = 0; rowH = 0; }
  frames.push({ cond: c, by, page, item: { type: "text", text: TEXTS[c.text], x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, w, fontSize: c.size, ...(c.bold && { bold: true }) } });
  x += w + 0.3 + c.size / 72;
  rowH = Math.max(rowH, h);
}

const pages = page + 1, name = (p: number) => `p${String(p + 1).padStart(2, "0")}.json`;
for (let p = 0; p < pages; p++) writeFileSync(join(OUT, name(p)), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: `正の kern と行の幅 ${p + 1}`, kicker: "kern", body: [{ type: "frame", h: PAGE_H, items: frames.filter((f) => f.page === p).map((f) => f.item) }] }, null, 1) + "\n");
writeFileSync(join(OUT, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "正の kern と行の幅の見本｜Internal Only", theme_name: "navy", authorNotes: ["packages/slides-google/tools/gen_kern_fit.ts で作った。正の kern の多い 1 行を、送り幅 + 正の kern（judge）か送り幅だけ（adv）の幅の枠に置き、Google が送るかを見る（docs/plan-explicit-line-breaks.md の仮説 H）"], pages: Array.from({ length: pages }, (_, p) => name(p)) }, null, 1) + "\n");

// 組んだ枠の実際の幅から、judge・adv・kern 全部の幅と枠の差（pt）を測り直す（w の丸めと spec の配置を含める）
const l = await loadDeck(join(OUT, "deck.json"), { copyright: "© Example", company: "Example", assetsDirs: [] });
const pres = presentationOf(l) as Obj, out: Obj[] = [];
for (let p = 0; p < pages; p++) {
  const els = (pres.slides[pres.slides.length - pages + p].pageElements as Obj[]).filter((e) => e.shape?.text?.textElements.some((t: Obj) => Object.values(TEXTS).includes(t.textRun?.content?.trim())));
  const fs = frames.filter((f) => f.page === p);
  if (els.length !== fs.length) throw new Error(`p${p + 1}: 枠 ${fs.length} に要素 ${els.length}`);
  fs.forEach((f, k) => {
    const e = els[k]!, t = e.shape.text, avail = (e.size.width.magnitude * e.transform.scaleX) / 12700 - 2 * TEXT_X;
    if (t.textElements.some((x: Obj) => x.textRun?.content?.includes("\v"))) throw new Error(`p${p + 1}: 組む側が改行を入れた ${TEXTS[f.cond.text]}`);
    const over = (fc: Faces) => Math.round((layoutParagraphs(fc, toTextParagraphs(t), 1e6).lines[0]!.w - avail) * 1000) / 1000;
    out.push({ page: p + 1, k: k + 1, ...f.cond, by: f.by, judge: over(faces.judge), adv: over(faces.adv), full: over(faces.full), label: [...TEXTS[f.cond.text]].slice(0, 20).join("") });
  });
}
writeFileSync(join(OUT, "frames.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`${conds.length} 条件 × ${WIDTHS.length} 幅 = ${out.length} 枠、${pages} ページ → ${OUT}`);
