// kumu variants（静的比較 HTML）と kumu live（スライドと Canvas の対話オーバーレイ）のクライアント JS を src/live-client.gen.ts にまとめる。
// compare-ui.ts・variants-client.ts・live-client.ts・canvas-live-client.ts を直したら回す:
//   bun packages/cli/tools/gen_live.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";

async function bundleOne(entry: string): Promise<string> {
  const r = await Bun.build({ entrypoints: [join(import.meta.dir, "../src", entry)], target: "browser", format: "iife", minify: true });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
  return await r.outputs[0]!.text();
}

export async function bundleLiveClients(): Promise<string> {
  if (Bun.version !== "1.4.5") throw new Error("クライアントの生成とテストには Bun 1.4.5 を使う（.bun-version）。");
  const [variantsJs, liveJs, canvasLiveJs] = await Promise.all([bundleOne("variants-client.ts"), bundleOne("live-client.ts"), bundleOne("canvas-live-client.ts")]);
  return `// 生成したファイル。直さずに tools/gen_live.ts を回す\nexport const VARIANTS_JS = ${JSON.stringify(variantsJs)};\nexport const LIVE_JS = ${JSON.stringify(liveJs)};\nexport const CANVAS_LIVE_JS = ${JSON.stringify(canvasLiveJs)};\n`;
}

if (import.meta.main) writeFileSync(join(import.meta.dir, "../src/live-client.gen.ts"), await bundleLiveClients());
