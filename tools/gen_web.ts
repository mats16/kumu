// 画面の JS と CSS をまとめ、生成したモジュールに文字列で書く。node でも `bun build --compile` のバイナリでも、ファイルを読まずに返せるようにするため。
//   packages/slides-render/src/viewer.gen.ts  kumu html の index.html に埋め込む viewer（html-entry.ts・viewer.css）
//   packages/cli/src/live/web.gen.ts         kumu live・kumu-docs serve の画面（live/web/main.tsx・live.css）と kumu variants の比較 HTML
// viewer（viewer-ui.tsx・viewer.css を含む）・renderer・scene-svg・webfonts・@kumu/core/scene、@kumu/ui、packages/cli/src/live/web を直したら回す:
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

export async function bundleWeb(): Promise<{ viewer: string; live: string }> {
  if (Bun.version !== "1.4.5") throw new Error("画面の生成とテストには Bun 1.4.5 を使う（.bun-version）。");
  const live = "packages/cli/src/live/web";
  const [viewer, viewerCss, liveJs, liveCss, variantsJs, variantsCss] = await Promise.all([
    bundle("packages/slides-render/src/html-entry.ts"), bundle("packages/slides-render/src/viewer.css"),
    bundle(`${live}/main.tsx`), bundle(`${live}/live.css`), bundle(`${live}/variants/main.tsx`), bundle(`${live}/variants.css`),
  ]);
  return {
    viewer: head + line("VIEWER_JS", viewer) + line("VIEWER_CSS", viewerCss),
    live: head + line("LIVE_JS", liveJs) + line("LIVE_CSS", liveCss) + line("VARIANTS_JS", variantsJs) + line("VARIANTS_CSS", variantsCss),
  };
}

export const WEB_GEN = { viewer: join(root, "packages/slides-render/src/viewer.gen.ts"), live: join(root, "packages/cli/src/live/web.gen.ts") };

if (import.meta.main) {
  const out = await bundleWeb();
  writeFileSync(WEB_GEN.viewer, out.viewer);
  writeFileSync(WEB_GEN.live, out.live);
}
