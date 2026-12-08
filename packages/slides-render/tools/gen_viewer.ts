// index.html に埋め込む JS（src/html-entry.ts をまとめたもの）を src/viewer.gen.ts に書く。renderer.ts・viewer.ts・svg.ts・scene.ts・webfonts.ts を直したら回す:
//   bun packages/slides-render/tools/gen_viewer.ts
// 生成した文字列をモジュールに持つのは、node でも `bun build --compile` のバイナリでも、ファイルを読まずに index.html を書けるようにするため。
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function bundleViewer(): Promise<string> {
  if (Bun.version !== "1.4.5") throw new Error("ビューアーの生成とテストには Bun 1.4.5 を使う（.bun-version）。");
  const r = await Bun.build({ entrypoints: [join(import.meta.dir, "../src/html-entry.ts")], target: "browser", format: "iife", minify: true });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
  return `// 生成したファイル。直さずに tools/gen_viewer.ts を回す\nexport const VIEWER_JS = ${JSON.stringify(await r.outputs[0]!.text())};\n`;
}

if (import.meta.main) writeFileSync(join(import.meta.dir, "../src/viewer.gen.ts"), await bundleViewer());
