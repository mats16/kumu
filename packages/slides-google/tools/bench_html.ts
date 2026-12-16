import { cpus, tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { memoryFs } from "@kumu/core/fs";
import { fontsCacheDir } from "@kumu/core/home";
import { sceneFonts } from "@kumu/render/html";
import { renderChanged, pixelsToWebp, imagePixels } from "@kumu/render/raster";
import { prepareInput, encodeWithFonts } from "../src/prepare-deck.ts";

const dir = mkdtempSync(join(tmpdir(), "kumu-bench-"));
const css =
  "<style>section>*{position:absolute;left:60px;top:60px;width:1160px;min-height:80px}h1{font-size:44px}article{top:200px;background:var(--panel);padding:40px}</style>";
const timings: Record<string, number[][]> = {};
async function sample(name: string, n: number, batch: number, edit: number, expected: number) {
  const src =
    css +
    Array.from(
      { length: n },
      (_, i) =>
        `<section data-slide id="s${i}"><h1>運行レポート ${i + 1}</h1><article><h2>定点観測</h2><p>拠点別の観測結果を日ごとに確認します。報告番号 ${batch} / ${i === 0 ? edit : 0}</p></article></section>`,
    ).join("");
  const start = performance.now();
  const prepared = await prepareInput("/a.html", { fs: memoryFs({ "/a.html": src }), copyright: "© Example", logWarnings: false });
  const fonts = await sceneFonts(fontsCacheDir(), prepared.scene);
  const layout = performance.now();
  const render = () => renderChanged(prepared.scene, { out: dir, fonts, size: "medium", version: "bench" });
  if (name === "combined") {
    const [images, { loaded }] = await Promise.all([render(), encodeWithFonts(prepared, fontsCacheDir())]);
    if (images.rendered.length !== expected || loaded.deck.slides.length !== n) throw Error("Wrong combined output count");
    (timings.combined ??= []).push([performance.now() - start]);
    return;
  }
  const r = await render();
  const rendered = performance.now();
  if (r.rendered.length !== expected) throw Error(name + " rendered " + r.rendered.length);
  const { loaded } = await encodeWithFonts(prepared, fontsCacheDir());
  if (loaded.deck.slides.length !== n) throw Error("Wrong page count");
  (timings[name] ??= []).push([layout - start, rendered - layout, rendered - start, performance.now() - rendered]);
}
try {
  await sample("first", 1, 0, 0, 1);
  const pixels = await imagePixels(readFileSync(join(dir, "p-01.webp")));
  for (let i = 1; i <= 5; i++) {
    await sample("batch", 30, i, 0, 30);
    await sample("edit", 30, i, 1, 1);
    await sample("cached", 30, i, 1, 0);
    await sample("combined", 30, i + 10, 0, 30);
    const start = performance.now();
    await pixelsToWebp(pixels);
    (timings.compression ??= []).push([performance.now() - start]);
  }
  console.log(cpus()[0]?.model, process.versions.bun, "800x450 ms, median (first once): layout+fonts, WebP, total, encode (combined and compression show only total)");
  for (const [k, v] of Object.entries(timings))
    console.log(
      k,
      v[0]!.map(
        (_, i) =>
          +v
            .map(row => row[i]!)
            .sort((a, b) => a - b)
            [v.length >> 1]!.toFixed(1),
      ),
    );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
