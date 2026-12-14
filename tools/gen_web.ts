// 画面の JS と CSS をまとめ、生成したモジュールに文字列で書く。node でも `bun build --compile` のバイナリでも、ファイルを読まずに返せるようにするため。
//   packages/render/src/viewer.gen.ts  kumu html の index.html に埋め込む viewer（html-entry.ts・html-entry.css）
//   packages/cli/src/live/web.gen.ts         kumu live・kumu-docs live の画面
//   packages/cli/src/variants/web.gen.ts   kumu variants の比較 HTML
// viewer・render・core の描画データ・ui・CLI の画面 を直したら回す:
//   bun tools/gen_web.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

async function bundle(entry: string): Promise<string> {
  const css = entry.endsWith(".css");
  const r = await Bun.build({ entrypoints: [join(root, entry)], minify: true, ...(css ? {} : { target: "browser", format: "iife" }) });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
  return (await r.outputs[0]!.text()).trim();
}

const head = "// 生成したファイル。直さずに bun tools/gen_web.ts を回す\n";
const line = (name: string, value: string) => `export const ${name} = ${JSON.stringify(value)};\n`;

export function bundleLive() {
  const live = "packages/cli/src/live/web";
  return Promise.all([bundle(`${live}/main.tsx`), bundle(`${live}/live.css`)]);
}

export async function bundleWeb(): Promise<{ viewer: string; live: string; variants: string }> {
  if (Bun.version !== "1.4.5") throw new Error("画面の生成とテストには Bun 1.4.5 を使う（.bun-version）。");
  const variants = "packages/cli/src/variants/web";
  const [viewer, viewerCss, [liveJs, liveCss], variantsJs, variantsCss] = await Promise.all([
    bundle("packages/viewer/src/html-entry.ts"), bundle("packages/viewer/src/html-entry.css"),
    bundleLive(), bundle(`${variants}/main.tsx`), bundle(`${variants}/variants.css`),
  ]);
  return {
    viewer: head + line("VIEWER_JS", viewer) + line("VIEWER_CSS", viewerCss),
    live: head + line("LIVE_JS", liveJs) + line("LIVE_CSS", liveCss),
    variants: head + line("VARIANTS_JS", variantsJs) + line("VARIANTS_CSS", variantsCss),
  };
}

export const WEB_GEN = { viewer: join(root, "packages/render/src/viewer.gen.ts"), live: join(root, "packages/cli/src/live/web.gen.ts"), variants: join(root, "packages/cli/src/variants/web.gen.ts") };

if (import.meta.main) {
  const out = await bundleWeb();
  writeFileSync(WEB_GEN.viewer, out.viewer);
  writeFileSync(WEB_GEN.live, out.live);
  writeFileSync(WEB_GEN.variants, out.variants);
}
