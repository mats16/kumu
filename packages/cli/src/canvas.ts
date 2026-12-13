import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fontsCacheDir } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { trackingFs } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import type { CanvasScene } from "@kumu/core/canvas";
import { compileCanvas, renderCanvasImage, type CanvasCompileResult } from "./canvas-api.ts";
import { canvasSchema } from "@kumu/canvas-core/schema";
import { canvasInput, sceneFonts, imageResolver, toCanvasHtml } from "@kumu/render/html";
import { servePreview, type PreviewStartOptions } from "./live/server/preview.ts";
import { canvasLive } from "./live/server/canvas.ts";
import { chatReferences } from "./live/server/chat.ts";
import type { ElementOptions } from "@kumu/elements/options";
import { sha256, SourceInputs } from "./source-file.ts";
import { applySettings, resolveSettings } from "./config.ts";
import { nearKey } from "@kumu/core/schema";
import { one, parseArgs, askedHelp } from "./args.ts";
import { loadComposer } from "./composer-input.ts";
import { resolveComposer } from "@kumu/elements/composer";

export function isCanvas(file: string): boolean {
  try { return JSON.parse(readFileSync(file, "utf8")).apiVersion === "canvas/v1"; } catch { return false; }
}
function lintLines(diagnostics: CanvasCompileResult["diagnostics"]) {
  return diagnostics.map((d) => `${d.severity} ${d.rule} ${d.path ?? ""} ${d.message}`).join("\n");
}
const HELP = `usage: kumu <command> canvas.json
  html canvas.json --out <dir>             Write a standalone index.html.
  live canvas.json [--port 8080] [--no-open] [--claude | --feedback]
    Reload on save while preserving pan and zoom. Omit the file to open or create one in the current directory.
    By default, --claude sends the prompt and board source to the Claude Agent SDK on submit and saves edits.
    For an external agent, start with --feedback in the background and follow next in the JSON output.
    Language, model and reasoning effort are saved in $KUMU_HOME/config.json under ui.
  live-poll <URL> (--out <dir> | --ack <instruction-id> [--out <dir>])
    Wait up to 50 seconds for instructions, save images and JSON and follow next in the result.
  render canvas.json --out <dir> [--format webp|png|svg] [--crop <id>]  Render the board or crop to a box.
  lint canvas.json [--brief]               Check structure and text. Exit 1 on errors.
  schema canvas                            Print the JSON Schema.
  Build settings: --theme-dir <dir>, --composer <name|module>, --assets <dir>
  Repeat --theme-dir or --assets for multiple directories. Search flag directories before environment directories.
  In KUMU_THEME_DIR and KUMU_ASSETS, separate paths with ":" on macOS/Linux or ";" on Windows.
  The --composer flag overrides KUMU_COMPOSER.`;
export const COMMANDS: Record<string, string[]> = { html: ["--out", "--theme-dir", "--composer", "--assets"], live: ["--port", "--no-open", "--feedback", "--claude", "--theme-dir", "--composer", "--assets"], render: ["--out", "--format", "--crop", "--theme-dir", "--composer", "--assets"], lint: ["--brief", "--theme-dir", "--composer", "--assets"], schema: [] };
export async function main(argv: string[], start: PreviewStartOptions = {}): Promise<void> {
  if (askedHelp(argv) !== null) { console.log(HELP); return; }
  const args = parseArgs(argv), cmd = args.pos[0] ?? "", allowed = COMMANDS[cmd];
  if (!allowed) throw new KumuError(`Canvas に ${cmd} は使えない。表示は kumu html・live、画像は kumu render、点検は kumu lint を使う`);
  for (const key of [...args.flags.keys(), ...args.bools]) if (!allowed.includes(key)) { const near = nearKey(key, allowed); throw new KumuError(`Canvas の ${cmd} に ${key} は使えない${near ? `。${near} のことなら、そう書く` : "。使えるものは kumu " + cmd + " canvas.json --help"}`); }
  if (cmd === "schema") { if (args.pos.length !== 2 || args.pos[1] !== "canvas") throw new KumuError("kumu schema canvas と書く"); console.log(JSON.stringify(canvasSchema(), null, 2)); return; }
  if (args.pos.length !== 2) throw new KumuError(`kumu ${cmd} canvas.json と書く（入力は 1 ファイル）`);
  if (["html", "render"].includes(cmd) && !one(args, "--out")) throw new KumuError(`${cmd} の出力先を --out <フォルダ> で渡す`);
  const format = one(args, "--format") ?? "webp";
  if (cmd === "render" && !["webp", "png", "svg"].includes(format)) throw new KumuError("--format は webp・png・svg のどれかにする");
  applySettings(args, resolveSettings(args, ["--theme-dir", "--composer", "--assets"]));
  const file = resolve(args.pos[1]!), themeDirs = args.flags.get("--theme-dir");
  const composer = one(args, "--composer") === undefined ? undefined : await loadComposer(one(args, "--composer")!);
  // 読み込み前に名前を確かめ、組めない入力でも誤った設定を隠さない。
  resolveComposer(composer);
  let latest: { canvas: CanvasScene; images: Record<string, string>; baseHash: string; revision: string; inputs: SourceInputs; references: ReturnType<typeof chatReferences> } | undefined;
  const build = async (read: Set<string>, onReference?: ElementOptions["onReference"], override?: string) => {
    // 自動配置や画像の取得を待つ途中でも参照先が変わる。初めて読んだ時点の版を保つ。
    const inputs = new SourceInputs();
    const fs = trackingFs(nodeFs(), cmd !== "live" ? read : new class extends Set<string> {
      override add(path: string) {
        read.add(path);
        inputs.record(path);
        return this;
      }
    }());
    const source = override ?? fs.readText(file);
    const result = await compileCanvas(file, { fs, files: { [file]: source }, themeDirs, composer, assetsDirs: args.flags.get("--assets"), onReference });
    return { fs, inputs, baseHash: sha256(source), ...result };
  };
  const compiled = async (read: Set<string>) => {
    const references = chatReferences();
    const { fs, canvas, diagnostics, baseHash, inputs } = await build(read, references.record);
    if (!canvas) throw new KumuError(diagnostics.map((d) => d.message).join("\n"));
    const resolveImage = await imageResolver(canvas, fs);
    const input = canvasInput(canvas, { resolveImage });
    const revision = sha256(JSON.stringify([file, input, ...inputs]));
    latest = { canvas, images: input.images ?? {}, baseHash, revision, references, inputs };
    return { input: { ...input, revision }, resolveImage, title: canvas.title };
  };
  if (cmd === "live") {
    const feedback = args.bools.has("--feedback");
    const live = canvasLive({
      file, current: () => latest,
      lintChat: feedback ? undefined : async (source) => {
        const { canvas, diagnostics, inputs } = await build(new Set(), latest!.references.check, source);
        if (!canvas) throw new KumuError(lintLines(diagnostics));
        return { lint: lintLines(diagnostics), inputs };
      },
      // 指示の画像は Agent が字を読むので、手元の書体で描く。
      image: async (canvas, crop) => {
        const images = latest!.images;
        return (await renderCanvasImage(canvas, { fonts: await sceneFonts(fontsCacheDir(), canvas), resolveImage: (ref) => images[ref] ?? null, crop, format: "png" })).data;
      },
    });
    await servePreview({ ...start, kind: "canvas", feedback, file, port: one(args, "--port") === undefined ? 8080 : Number(one(args, "--port")), open: !args.bools.has("--no-open"), build: compiled, routes: live.routes, state: live.state });
    return;
  }
  const out = one(args, "--out") && resolve(one(args, "--out")!);
  if (cmd === "html") { const { input, resolveImage } = await compiled(new Set()); const page = toCanvasHtml(input.canvas, { resolveImage }); mkdirSync(out!, { recursive: true }); const dest = join(out!, "index.html"); writeFileSync(dest, page); console.log(JSON.stringify({ path: dest, diagnostics: latest!.canvas.diagnostics })); return; }
  const { fs, canvas, diagnostics } = await build(new Set());
  if (cmd === "lint") { console.log(args.bools.has("--brief") ? lintLines(diagnostics) : JSON.stringify({ diagnostics }, null, 2)); if (diagnostics.some((d) => d.severity === "error")) process.exitCode = 1; return; }
  if (!canvas) throw new KumuError(diagnostics.map((d) => d.message).join("\n"));
  const fonts = format === "svg" ? [] : await sceneFonts(fontsCacheDir(), canvas), resolveImage = await imageResolver(canvas, fs);
  const image = await renderCanvasImage(canvas, { fonts, resolveImage, crop: one(args, "--crop"), format: format as "webp" | "png" | "svg" });
  mkdirSync(out!, { recursive: true }); const dest = join(out!, `canvas${one(args, "--crop") ? "-" + one(args, "--crop") : ""}.${format}`); writeFileSync(dest, image.data);
  console.log(JSON.stringify({ path: dest, width: image.width, height: image.height, scale: image.scale, warnings: image.warnings, diagnostics }));
}
