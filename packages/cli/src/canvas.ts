import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fontsCacheDir } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { trackingFs } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { canvasResources, type CanvasScene } from "@kumu/core/canvas";
import { compileCanvas, renderCanvasImage } from "./canvas-api.ts";
import { canvasSchema } from "@kumu/canvas-core/schema";
import { deckFonts, imageResolver, sceneImageRefs, toCanvasHtml } from "@kumu/slides-render/html";
import { servePreview, type PreviewStartOptions } from "./serve.ts";
import { createCanvasLive } from "./canvas-live.ts";
import { sha256 } from "./variants.ts";
import { applySettings, resolveSettings } from "./config.ts";
import { nearKey } from "@kumu/core/schema";
import { parse, askedHelp, composerArg } from "./slides.ts";
import { resolveComposer } from "@kumu/slides-core/composer";

export function isCanvas(file: string): boolean {
  try { return JSON.parse(readFileSync(file, "utf8")).apiVersion === "canvas/v1"; } catch { return false; }
}
const HELP = `usage: kumu <コマンド> canvas.json
  html canvas.json --out <フォルダ>       単一の index.html
  live canvas.json [--port 8080] [--no-open] [--no-chat]  保存で更新（表示の位置・倍率を保つ）し、画面からの指示を受け付ける（--no-chat はチャット欄と指示の受け付けを出さず、表示と更新だけにする。ファイルを省くと今のフォルダから選ぶ）
  live-poll <URL> (--out <フォルダ> | --ack <指示ID>)  画面の指示を最大 50 秒待ち、画像と JSON を保存して返す
  render canvas.json --out <フォルダ> [--format webp|png|svg] [--crop <id>]  全体か箱の周りの画像
  lint canvas.json [--brief]               形と文字を点検（要修正は終了コード 1）
  schema canvas                           JSON Schema
  組むときの値: --theme-dir <フォルダ>・--composer <名前|モジュール>・--assets <素材のフォルダ>
  環境変数: KUMU_THEME_DIR・KUMU_COMPOSER・KUMU_ASSETS（引数が優先）`;
export const COMMANDS: Record<string, string[]> = { html: ["--out", "--theme-dir", "--composer", "--assets"], live: ["--port", "--no-open", "--no-chat", "--theme-dir", "--composer", "--assets"], render: ["--out", "--format", "--crop", "--theme-dir", "--composer", "--assets"], lint: ["--brief", "--theme-dir", "--composer", "--assets"], schema: [] };
export async function main(argv: string[], start: PreviewStartOptions = {}): Promise<void> {
  if (askedHelp(argv) !== null) { console.log(HELP); return; }
  const args = parse(argv), cmd = args.pos[0] ?? "", allowed = COMMANDS[cmd];
  if (!allowed) throw new KumuError(`Canvas に ${cmd} は使えない。表示は kumu html・live、画像は kumu render、点検は kumu lint を使う`);
  const one = (key: string) => args.flags.get(key)?.at(-1);
  for (const key of [...args.flags.keys(), ...args.bools]) if (!allowed.includes(key)) { const near = nearKey(key, allowed); throw new KumuError(`Canvas の ${cmd} に ${key} は使えない${near ? `。${near} のことなら、そう書く` : "。使えるものは kumu " + cmd + " canvas.json --help"}`); }
  if (cmd === "schema") { if (args.pos.length !== 2 || args.pos[1] !== "canvas") throw new KumuError("kumu schema canvas と書く"); console.log(JSON.stringify(canvasSchema(), null, 2)); return; }
  if (args.pos.length !== 2) throw new KumuError(`kumu ${cmd} canvas.json と書く（入力は 1 ファイル）`);
  if (["html", "render"].includes(cmd) && !one("--out")) throw new KumuError(`${cmd} の出力先を --out <フォルダ> で渡す`);
  const format = one("--format") ?? "webp";
  if (cmd === "render" && !["webp", "png", "svg"].includes(format)) throw new KumuError("--format は webp・png・svg のどれかにする");
  applySettings(args, resolveSettings(args, ["--theme-dir", "--composer", "--assets"]));
  const file = resolve(args.pos[1]!), themeDirs = args.flags.get("--theme-dir");
  const composer = one("--composer") === undefined ? undefined : await composerArg(one("--composer")!);
  // 読み込み前に名前を確かめ、組めない入力でも誤った設定を隠さない。
  resolveComposer(composer);
  let latest: { canvas: CanvasScene; images: Record<string, string>; baseHash: string; canvasRevision: string } | undefined;
  const build = async (read: Set<string>) => {
    const fs = trackingFs(nodeFs(), read), source = fs.readText(file);
    const result = await compileCanvas(file, { fs, files: { [file]: source }, themeDirs, composer, assetsDirs: args.flags.get("--assets") });
    return { fs, baseHash: sha256(source), ...result };
  };
  const html = async (read: Set<string>): Promise<string> => {
    const { fs, canvas, diagnostics, baseHash } = await build(read);
    if (!canvas) throw new KumuError(diagnostics.map((d) => d.message).join("\n"));
    const resources = canvasResources(canvas), resolveImage = await imageResolver(resources, fs);
    const images = Object.fromEntries([...sceneImageRefs(resources)].flatMap((ref) => { const url = resolveImage(ref); return url ? [[ref, url]] : []; }));
    latest = { canvas, images, baseHash, canvasRevision: sha256(JSON.stringify({ canvas, images })) };
    return toCanvasHtml(canvas, { resolveImage, canvasRevision: latest.canvasRevision });
  };
  if (cmd === "live") {
    const live = args.bools.has("--no-chat") ? undefined : createCanvasLive({
      file, current: () => latest,
      // 指示の画像は Agent が字を読むので、手元の書体で描く。
      image: async (canvas, crop) => {
        const images = latest!.images;
        return (await renderCanvasImage(canvas, { fonts: await deckFonts(fontsCacheDir(), canvasResources(canvas)), resolveImage: (ref) => images[ref] ?? null, crop, format: "png" })).data;
      },
    });
    await servePreview({ ...start, file, port: one("--port") === undefined ? 8080 : Number(one("--port")), open: !args.bools.has("--no-open"), build: html, update: (error) => ({ ...latest, error }), live }); return;
  }
  const out = one("--out") && resolve(one("--out")!);
  if (cmd === "html") { const page = await html(new Set()); mkdirSync(out!, { recursive: true }); const dest = join(out!, "index.html"); writeFileSync(dest, page); console.log(JSON.stringify({ path: dest, diagnostics: latest!.canvas.diagnostics })); return; }
  const { fs, canvas, diagnostics } = await build(new Set());
  if (cmd === "lint") { console.log(args.bools.has("--brief") ? diagnostics.map((d) => `${d.severity} ${d.rule} ${d.path ?? ""} ${d.message}`).join("\n") : JSON.stringify({ diagnostics }, null, 2)); if (diagnostics.some((d) => d.severity === "error")) process.exitCode = 1; return; }
  if (!canvas) throw new KumuError(diagnostics.map((d) => d.message).join("\n"));
  const resources = canvasResources(canvas), fonts = format === "svg" ? [] : await deckFonts(fontsCacheDir(), resources), resolveImage = await imageResolver(resources, fs);
  const image = await renderCanvasImage(canvas, { fonts, resolveImage, crop: one("--crop"), format: format as "webp" | "png" | "svg" });
  mkdirSync(out!, { recursive: true }); const dest = join(out!, `canvas${one("--crop") ? "-" + one("--crop") : ""}.${format}`); writeFileSync(dest, image.data);
  console.log(JSON.stringify({ path: dest, width: image.width, height: image.height, scale: image.scale, warnings: image.warnings, diagnostics }));
}
