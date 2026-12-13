// 保存した Google の画像と手元の描画を、compare.test.ts と同じ読み方（見本ごとのテーマ・テンプレート）で比べる。Google を呼ばない。
// usage: bun packages/slides-google/tools/compare_pages.ts <sample> [--size large] [--pages 3,5] [--out tmp/cmp] [--text] [--browser <Chrome>]
//   見本: parity・samples・parity-white・parity-blue・parity-layouts。--out に Google・手元・差を並べた compare-p-NN.webp を書く。
//   --text は行（改行・位置・字の比）と文字の外の画素も比べる（large だけ。docs/compare.md）。
import { join } from "node:path";
import { parseArgs } from "node:util";
import { compare } from "../src/compare/compare.ts";
import { readReference } from "../src/compare/reference.ts";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { imageResolver } from "@kumu/render/html";
import { fetchFonts } from "@kumu/render/raster";
import type { Presentation } from "../src/presentation/decode.ts";
import { COMPARE_OPTIONS, COMPARE_SOURCES as SOURCES } from "../../../tools/compare_samples.ts";

const ROOT = join(import.meta.dir, "../../..");

const { positionals: [name], values } = parseArgs({ allowPositionals: true, options: { size: { type: "string", default: "large" }, pages: { type: "string" }, out: { type: "string" }, text: { type: "boolean" }, browser: { type: "string" } } });
if (!name || !SOURCES[name]) throw new Error(`見本は ${Object.keys(SOURCES).join("・")} のどれか`);
const [file, more] = SOURCES[name]!;
const l = await loadDeck(join(ROOT, "fixtures", file), { ...COMPARE_OPTIONS, ...more });
const p = presentationOf(l) as Presentation;
const dir = join(ROOT, "fixtures/compare", name);
const pages = values.pages?.split(",").map(Number);
const ref = { ...readReference(join(dir, values.size!), pages), presentation: readReference(join(dir, "medium"), pages).presentation };
const fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Noto Sans Mono", "Cascadia Mono"]);
const rows = await compare({ scene: l.deck.scene!, presentation: p }, ref, { fonts, resolveImage: await imageResolver(l.deck.scene!, l.deck.fs), out: values.out, text: values.text, browser: values.browser });
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
const by = (v: Record<string, number | undefined>) => Object.entries(v).map(([k, x]) => `${k} ${x! > 0 ? "+" : ""}${x!.toFixed(2)}`).join(" / ") || "-";
for (const r of rows) {
  const t = r.text, line = t ? `\t文字の外 ${pct(r.pixels.outsideText!)}・行 ${t.frames} 枠（測れない ${t.unmeasured.length}）・行の差 ${t.findings.length}・dx ${by(t.dx)} pt・dy ${by(t.dy)} pt` : "";
  console.log(`p${r.page}\t${pct(r.pixels.gslides)}\t${r.structure.length} 件の形の差${r.pixels.browser === undefined ? "" : `\tChrome ↔ resvg ${pct(r.pixels.browser)}・字幅差 ${r.drift!.pt} pt`}${line}${r.image ? `\t${r.image}` : ""}`);
  for (const f of t?.findings ?? []) console.log(`\t${f.cause} ${f.kind}「${f.text}」${f.what}`);
  for (const u of t?.unmeasured ?? []) console.log(`\t測れない「${u.text}」${u.reason}`);
}
