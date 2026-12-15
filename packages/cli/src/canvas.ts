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
import { canvasLive, type CanvasLayout, type CanvasView } from "./live/server/canvas.ts";
import { liveError } from "./live/server/app.ts";
import { ConflictError, sha256, SourceInputs } from "./source-file.ts";
import { applySettings, resolveSettings } from "./config.ts";
import { nearKey } from "@kumu/core/schema";
import { LINT_HOOK_HELP } from "./runtime.ts";
import { one, parseArgs, askedHelp } from "./args.ts";
import { loadComposer } from "./composer-input.ts";
import { resolveComposer } from "@kumu/elements/composer";

export function isCanvas(file: string): boolean {
  try { return JSON.parse(readFileSync(file, "utf8")).apiVersion === "canvas/v1"; } catch { return false; }
}
function lintLines(diagnostics: CanvasCompileResult["diagnostics"]) {
  return diagnostics.map((d) => `${d.severity} ${d.rule} ${d.path ?? ""} ${d.message}`).join("\n");
}
const HELP: Record<string, string> = {
  html: "canvas.json --out <dir>\n  Write a standalone index.html.",
  live: `canvas.json [--port <number>] [--no-open] [--claude | --feedback]
    Reload on save while preserving pan and zoom. The first launch picks a port. Later launches share it.
    By default, --claude uses the Claude Agent SDK to edit files directly and run tools with your permissions.
    For an external agent, start with --feedback in the background and follow next in the JSON output.
    Language, model and reasoning effort are saved in $KUMU_HOME/config.json under ui.`,
  render: "canvas.json --out <dir> [--format webp|png|svg] [--crop <id>]\n  Render the board or crop to a box.",
  lint: `canvas.json [--brief] [--hook]
    Check structure and text. Exit 1 on errors.
    ${LINT_HOOK_HELP}`,
  schema: "canvas\n  Print the JSON Schema.",
};
const BUILD_SETTINGS = `  Build settings: --theme-dir <dir>, --composer <name|module>, --assets <dir>
  Repeat --theme-dir or --assets for multiple directories. Search flag directories before environment directories.
  In KUMU_THEME_DIR and KUMU_ASSETS, separate paths with ":" on macOS/Linux or ";" on Windows.
  The --composer flag overrides KUMU_COMPOSER.`;
export const COMMANDS: Record<string, string[]> = { html: ["--out", "--theme-dir", "--composer", "--assets"], live: ["--port", "--no-open", "--feedback", "--claude", "--theme-dir", "--composer", "--assets"], render: ["--out", "--format", "--crop", "--theme-dir", "--composer", "--assets"], lint: ["--brief", "--hook", "--theme-dir", "--composer", "--assets"], schema: [] };
export async function main(argv: string[], start: PreviewStartOptions = {}): Promise<void> {
  const help = askedHelp(argv);
  if (help !== null) {
    if (!help || !Object.hasOwn(HELP, help)) {
      if (help) console.log(`Canvas does not support ${help}.`);
      console.log(Object.entries(HELP).map(([cmd, usage]) => `kumu ${cmd} ${usage.split("\n")[0]}`).join("\n"));
      return;
    }
    console.log(`usage: kumu ${help} ${HELP[help]}${COMMANDS[help]!.includes("--theme-dir") ? "\n" + BUILD_SETTINGS : ""}`);
    return;
  }
  const args = parseArgs(argv), cmd = args.pos[0] ?? "", allowed = COMMANDS[cmd];
  if (!allowed) throw new KumuError(`Canvas does not support ${cmd}. Use kumu html or live to preview, render for images, or lint to check the board.`);
  for (const key of [...args.flags.keys(), ...args.bools]) if (!allowed.includes(key)) { const near = nearKey(key, allowed); throw new KumuError(`Canvas ${cmd} does not accept ${key}.${near ? ` Did you mean ${near}?` : " See kumu " + cmd + " canvas.json --help"}`); }
  if (cmd === "schema") { if (args.pos.length !== 2 || args.pos[1] !== "canvas") throw new KumuError("Use kumu schema canvas"); console.log(JSON.stringify(canvasSchema(), null, 2)); return; }
  if (args.pos.length !== 2) throw new KumuError(`Pass one input file: kumu ${cmd} canvas.json`);
  if (["html", "render"].includes(cmd) && !one(args, "--out")) throw new KumuError(`Specify the output directory for ${cmd} with --out <dir>`);
  const format = one(args, "--format") ?? "webp";
  if (cmd === "render" && !["webp", "png", "svg"].includes(format)) throw new KumuError("Choose --format webp, png or svg");
  applySettings(args, resolveSettings(args, ["--theme-dir", "--composer", "--assets"], start.env));
  const file = resolve(args.pos[1]!), themeDirs = args.flags.get("--theme-dir");
  const composer = one(args, "--composer") === undefined ? undefined : await loadComposer(one(args, "--composer")!);
  // 読み込み前に名前を確かめ、組めない入力でも誤った設定を隠さない。
  resolveComposer(composer);
  type View = { canvas: CanvasScene; options: CanvasLayout };
  let latest: { source: string; views: Map<string, View>; view: CanvasView; canvas: CanvasScene; images: Record<string, string>; baseHash: string; revision: string; inputs: SourceInputs } | undefined;
  const settings = { themeDirs, composer, assetsDirs: args.flags.get("--assets") };
  const build = async (read: Set<string>) => {
    const inputs = new SourceInputs();
    const fs = trackingFs(nodeFs(), cmd === "live" ? inputs.tracking(read) : read);
    const source = fs.readText(file);
    const result = await compileCanvas(file, { fs, files: { [file]: source }, ...settings });
    return { fs, inputs, source, baseHash: sha256(source), ...result };
  };
  let buildId = 0, layoutHash = "";
  const viewRevision = (revision: string, view: CanvasLayout) => sha256(JSON.stringify([revision, view]));
  const compiled = async (read: Set<string>) => {
    const { fs, canvas, diagnostics, baseHash, inputs, source } = await build(read);
    if (!canvas) throw new KumuError(diagnostics.map((d) => d.message).join("\n"));
    const resolveImage = await imageResolver(canvas, fs);
    const input = canvasInput(canvas, { resolveImage });
    const { name, description, ...board } = JSON.parse(source);
    const { layout = "flow", direction = "right" } = board;
    // 名前と説明だけの保存では各タブの配置を保ち、指示に添える版は新しい原稿に合わせる。
    const dependencies = [...inputs].filter(([path]) => path !== file);
    const hash = sha256(JSON.stringify([board, { ...canvas, title: undefined }, input.images, dependencies]));
    const revision = sha256(JSON.stringify([file, hash, baseHash, inputs.get(file)]));
    const views = new Map<string, View>(), viewRevisions: Record<string, string> = {};
    if (latest && hash === layoutHash) {
      for (const view of latest.views.values()) {
        const id = viewRevision(revision, view.options);
        views.set(id, { options: view.options, canvas: { ...view.canvas, title: canvas.title } });
        viewRevisions[view.options.layout + ":" + view.options.direction] = id;
      }
    } else buildId++;
    layoutHash = hash;
    latest = { source, views, canvas, view: { layout, direction, preview: false }, images: input.images ?? {}, baseHash, revision, inputs };
    return { input: { ...input, revision, layout, direction, buildId, viewRevisions }, resolveImage, title: canvas.title };
  };
  if (cmd === "live") {
    const feedback = args.bools.has("--feedback");
    const live = canvasLive({
      file,
      current: (revision) => {
        if (!latest || typeof revision !== "string") return latest;
        const preview = latest.views.get(revision);
        return preview ? { ...latest, canvas: preview.canvas, view: { ...preview.options, preview: true }, revision } : latest;
      },
      preview: async (view) => {
        const snapshot = latest!;
        const revision = viewRevision(snapshot.revision, view);
        const cached = snapshot.views.get(revision);
        if (cached) return { canvas: cached.canvas, revision };
        const source = JSON.stringify({ ...JSON.parse(snapshot.source), ...view });
        const { canvas, diagnostics } = await compileCanvas(file, { ...settings, files: { [file]: source } });
        if (latest !== snapshot || snapshot.inputs.changed())
          throw liveError("The canvas changed. Try again after it refreshes.", "Canvas が変更されました。更新後にもう一度お試しください", ConflictError);
        if (!canvas) {
          const message = diagnostics.map((d) => d.message).join("\n");
          if (message.includes("mindmap")) throw liveError("Mind maps need one root and exactly one parent per other box. All boxes must be reachable from the root.",
            "マインドマップの根は 1 つにし、ほかの箱には親を 1 つずつ設定してください。根からすべての箱にたどれる必要があります。");
          throw new KumuError(message);
        }
        snapshot.views.set(revision, { options: view, canvas });
        return { canvas, revision };
      },
      claude: !feedback,
      // 指示の画像は Agent が字を読むので、手元の書体で描く。
      image: async (canvas, crop) => {
        const images = latest!.images;
        return (await renderCanvasImage(canvas, { fonts: await sceneFonts(fontsCacheDir(), canvas), resolveImage: (ref) => images[ref] ?? null, crop, format: "png" })).data;
      },
    });
    await servePreview({ ...start, kind: "canvas", feedback, file, port: one(args, "--port"), open: !args.bools.has("--no-open"), build: compiled, onBuild(error) { if (error) layoutHash = ""; }, routes: live.routes, state: live.state });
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
