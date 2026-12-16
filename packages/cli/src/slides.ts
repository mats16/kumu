#!/usr/bin/env node
import { fontsCacheDir, writeFileAtomic } from "@kumu/core/home";
import { existsSync, realpathSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { version } from "../package.json";
import { loadComposer } from "./composer-input.ts";
import { doctorLines, runDoctor } from "./doctor.ts";
import { slidesLive } from "./live/server/slides.ts";
import { slideRevision } from "./live/server/slide-source.ts";
import { pollLiveFeedback } from "./live-feedback.ts";
import { servePreview, type PreviewStartOptions } from "./live/server/preview.ts";
import { installSkills } from "./skills.ts";
import { update } from "./update.ts";
import { applyManifestVariant, writeVariantOutput } from "./variants/output.ts";
import { evaluateVariants, parseCandidates } from "./variants/evaluate.ts";
import { inspectTarget, resolveTargetSpec } from "./variants/target.ts";
import { KumuError } from "@kumu/core/errors";
import type { SceneDeck } from "@kumu/core/scene";
import { isHtml, htmlManifest, encodePreparedDeck, encodeWithFonts, loadDeckWithFonts, prepareDeck, prepareInput, presentationOf, type HtmlHost, type PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { resolveComposer } from "@kumu/elements/composer";
import { GoogleClient, SLIDES } from "@kumu/google";
import { fileId } from "@kumu/core/remote";
import { DECK_FIELDS } from "@kumu/slides-google/google/plan";
import { inspect } from "@kumu/slides-google/google/inspect";
import { thumbnails } from "@kumu/slides-google/google/thumbnails";
import { compare } from "@kumu/slides-google/compare/compare";
import { googleReference } from "@kumu/slides-google/google/reference";
import { readReference } from "@kumu/slides-google/compare/reference";
import { sceneFonts, imageResolver } from "@kumu/render/html";
import { htmlLoaded, loadedViewerInput } from "@kumu/slides-google/html-deck";
import { renderChanged, renderImages } from "@kumu/render/raster";
import { refsSchema } from "@kumu/core/references";
import { specBrief, specSchema } from "@kumu/slides-core/spec/schema";
import type { Presentation } from "@kumu/slides-google/presentation/decode";
import { one, askedHelp, liveLintFlags, parseArgs } from "./args.ts";
import { today, out, runCli } from "./runtime.ts";
import { USAGE, COMMANDS, helpOf, need } from "./commands.ts";
import { slideArgs, pages, size, outDir, liveBrand, slideHeader, slideLoadOptions, targetThemeOptions, type SlideArgs } from "./slide-options.ts";
import { dumpReferences, mergeReferences } from "./references.ts";
import { listPages } from "./slide-pages.ts";
import { lintSlides } from "./slide-lint.ts";
import { publishSlides } from "./slide-publish.ts";

async function sceneAssets(scene: SceneDeck, selection?: number[]) {
  const selected = selection ? new Set(selection) : undefined;
  const source = selected ? { ...scene, pages: scene.pages.filter((_, i) => selected.has(i + 1)) } : scene;
  return { fonts: await sceneFonts(fontsCacheDir(), source), resolveImage: await imageResolver(source) };
}

export async function main(argv = process.argv.slice(2), providedClient?: GoogleClient, o: PreviewStartOptions & { iconsCacheFile?: string } = {}): Promise<void> {
  if (argv[0] === "--version") return out(version);
  // --help は値を取るオプションとして読まないよう、引数を分ける前に見る
  const asked = askedHelp(argv);
  if (asked !== null) return out(Object.hasOwn(COMMANDS, asked ?? "") ? helpOf(asked!) : USAGE);
  const a = await slideArgs(argv, o.env);
  const cmd = a.pos[0]!;
  if (cmd === "live") return live(a, o, argv, providedClient);
  const client = providedClient ?? new GoogleClient();
  switch (cmd) {
    case "skills":
      if (a.pos.length > 1) throw new KumuError(`skills takes no positional arguments (received ${a.pos.slice(1).join(" ")}). Use --agent for an agent or --out for a custom directory.`);
      return out(installSkills({ agents: a.flags.get("--agent"), scope: one(a, "--scope"), out: one(a, "--out"), dryRun: a.bools.has("--dry-run") }));
    case "doctor": {
      if (a.pos.length > 1) throw new KumuError(`doctor takes no positional arguments (received ${a.pos.slice(1).join(" ")})`);
      const report = await runDoctor({
        online: a.bools.has("--online"),
        executeComposer: a.bools.has("--execute-composer"),
        composer: one(a, "--composer"),
        themeDirs: a.flags.get("--theme-dir"),
        loadComposer,
      });
      out(a.bools.has("--brief") ? doctorLines(report) : report);
      if (!report.ok) process.exitCode = 1;
      return;
    }
    case "schema":
      if (a.pos[1] === "refs") return out(refsSchema());
      return out(a.bools.has("--brief") ? specBrief(resolveComposer(a.composer).schemas) : specSchema(resolveComposer(a.composer).schemas));
    case "pages":
      return listPages(a);
    case "lint":
      return lintSlides(a, client);
    case "refs-dump":
      return dumpReferences(a);
    case "refs-merge":
      return mergeReferences(a);
    case "requests":
      need(a, 2);
      return out((await loadDeckWithFonts(a.pos[1]!, slideLoadOptions(a), fontsCacheDir())).loaded.requests);
    case "render": {
      need(a, 2);
      const { scene, htmlPages } = await prepareInput(a.pos[1]!, slideLoadOptions(a), undefined, undefined, size(a) === "large" ? 2 : 1);
      const selected = pages(a);
      const warnings: string[] = [];
      const o = { size: size(a), pages: selected, ...await sceneAssets(scene, selected), warnings: htmlPages ? warnings : undefined };
      const result = a.bools.has("--base64")
        ? await renderImages(scene, o)
        : await renderChanged(scene, { ...o, out: outDir(a), version: htmlPages ? version + "/html" : version, all: !a.bools.has("--changed") });
      for (const warning of new Set(warnings)) console.error(`Warning: ${warning}`);
      return out(result);
    }
    case "html": {
      need(a, 2);
      const dir = outDir(a);
      const options = slideLoadOptions(a);
      const deck = await prepareInput(a.pos[1]!, options);
      const f = join(dir, "index.html");
      if (deck.htmlPages && existsSync(f) && deck.meta.readFiles.some(path => realpathSync(path) === realpathSync(f)))
        throw new KumuError("The viewer would overwrite an input file. Choose a separate --out directory.");
      const html = await htmlLoaded(deck, { ...options, fontsDir: fontsCacheDir(), today: today() });
      writeFileAtomic(f, html);
      return out(f);
    }
    case "variants":
      return cmdVariants(a);
    case "live-poll":
      need(a, 2);
      return out(await pollLiveFeedback(a.pos[1]!, one(a, "--out"), one(a, "--ack")));
    case "new":
    case "plan":
    case "apply":
      return out(await publishSlides(cmd, a, client, o.iconsCacheFile));
    case "thumbnails": {
      need(a, 2);
      return out(await thumbnails(fileId(a.pos[1]!), { size: size(a), pages: pages(a), lossless: a.bools.has("--lossless"), out: a.bools.has("--base64") ? undefined : outDir(a), client }));
    }
    case "compare": {
      need(a, 2);
      const dir = outDir(a), saved = one(a, "--google"), pid = one(a, "--presentation");
      if (!saved === !pid) throw new KumuError("For compare, specify exactly one of --presentation and --google");
      const file = a.pos[1]!;
      const header = saved || isHtml(file) ? undefined : (await slideHeader(file)).data;
      const opts = !header || htmlManifest(header) ? slideLoadOptions(a)
        : (await targetThemeOptions(a, await client.request("GET", `${SLIDES}/${fileId(pid!)}?fields=${DECK_FIELDS}`), file, header)).options;
      const input = await prepareInput(file, opts);
      const { loaded: l } = input.htmlPages ? await encodeWithFonts(input, fontsCacheDir()) : encodePreparedDeck(input);
      const p = presentationOf(l) as Presentation, scene = l.deck.scene!;
      const ref = saved ? readReference(saved, pages(a)) : await googleReference(fileId(pid!), { size: size(a), pages: pages(a), out: join(dir, "google", size(a)), client });
      const tol = one(a, "--tolerance");
      if (tol !== undefined && !(Number(tol) >= 0 && Number(tol) < 1)) throw new KumuError(`--tolerance must be a fraction of page width or height in [0, 1). Received: ${tol}`);
      return out(await compare({ scene, presentation: p }, ref, { ...await sceneAssets(scene, ref.images.map((r) => r.page)), tolerance: tol === undefined ? undefined : Number(tol), browser: one(a, "--browser"), out: dir, text: a.bools.has("--text") }));
    }
    case "update":
      if (a.pos.length > 1) throw new KumuError(`update takes no arguments (received ${a.pos.slice(1).join(" ")}). To install a specific version, pass KUMU_VERSION to install.sh`);
      return out(await update());
    case "inspect": {
      need(a, 2);
      return out({ file: await inspect(fileId(a.pos[1]!), outDir(a), client) });
    }
  }
}

/** 複数バリアント比較 HTML の生成（--out）または選択案の安全なソース反映（--apply --variant）。 */
async function cmdVariants(a: SlideArgs): Promise<void> {
  need(a, 2);
  const file = resolve(a.pos[1]!);
  const opts = slideLoadOptions(a);
  if (isHtml(file)) throw new KumuError("Variants require JSON pages. Edit the HTML source and check the Live preview.");
  const applyFile = one(a, "--apply");
  if (applyFile !== undefined) {
    return out(applyManifestVariant(file, applyFile, one(a, "--variant")!, opts));
  }
  const prepared = prepareDeck(file, { ...opts, logWarnings: false });
  const spec = resolveTargetSpec(file, one(a, "--target"), prepared);
  const target = inspectTarget(file, spec.file, spec.pointer, prepared, spec.page);
  const candArg = one(a, "--candidates");
  let candidates;
  if (candArg !== undefined) {
    const raw = candArg === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(candArg), "utf8");
    candidates = parseCandidates(raw, candArg === "-" ? "stdin" : candArg);
  }
  const evaluated = await evaluateVariants(file, target, candidates, { loadOpts: opts, fontsDir: fontsCacheDir(), today: today() });
  if (!evaluated.variants.length) throw new KumuError(`${target.target}: No built-in variants available. Provide alternatives with --candidates <JSON>`);
  const { html, manifest, manifestData } = writeVariantOutput(file, outDir(a), evaluated);
  return out({
    html,
    manifest,
    file: manifestData.file,
    target: manifestData.target,
    pointer: manifestData.pointer,
    page: manifestData.page,
    baseHash: manifestData.baseHash,
    original: { errors: manifestData.original.errors, warnings: manifestData.original.warnings },
    variants: manifestData.variants.map((v) => ({
      id: v.id, label: v.label, description: v.description,
      errors: v.errors, warnings: v.warnings, deltaErrors: v.deltaErrors, deltaWarnings: v.deltaWarnings,
    })),
    rejected: manifestData.rejected,
  });
}

/** HTML と JSON のどちらも、組み立て時に読んだ原稿や素材の変更を監視する。 */
async function live(a: SlideArgs, start: PreviewStartOptions, argv: string[], client?: GoogleClient): Promise<void> {
  need(a, 2);
  const file = resolve(a.pos[1]!);
  const opts = slideLoadOptions(a);
  const feedback = a.bools.has("--feedback");
  const explicit = parseArgs(argv);
  const lintFlags = liveLintFlags(explicit, COMMANDS.lint!);
  const host: HtmlHost = {};
  let html: PreparedDeck | undefined;
  const live = slidesLive({ html: () => html, deckFile: file, loadOpts: opts, lintFlags, fontsDir: fontsCacheDir(), today: today(), feedback, client });
  await servePreview({
    ...start,
    kind: "slides",
    previewOnly: () => !!host.htmlSource && (feedback || !html),
    feedback,
    file,
    port: one(a, "--port"),
    open: !a.bools.has("--no-open"),
    routes: live.routes,
    state: live.state,
    onBuild: live.onBuild,
    // 保存のたびに組み直すので書体は埋め込まず、画面が Google Fonts から読む（行は手元の書体のファイルで決める）
    build: async (read, fs) => {
      Object.assign(opts, liveBrand(explicit, start.env));
      const deck = await prepareInput(file, { ...opts, fs }, read, host);
      const source = slideRevision(deck);
      const { input, title } = await loadedViewerInput(deck, { ...opts, fontsDir: fontsCacheDir(), today: today(), webFonts: true });
      html = deck.htmlPages ? deck : undefined;
      return { title, revision: source.revision, input: { ...input, pageSources: feedback ? undefined : source.pageSources } };
    },
  });
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) runCli(main);
