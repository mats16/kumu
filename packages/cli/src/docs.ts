import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { paginateDocument } from "@kumu/docs-core/paginate";
import { resolveImageSizes } from "@kumu/docs-core/images";
import { lintDocumentLayout } from "@kumu/docs-core/layout-lint";
import { overlayFs, trackingFs } from "@kumu/core/fs";
import { documentPreview } from "./document-preview.ts";
import { docsLive } from "./live/server/docs.ts";
import { servePreview, type PreviewStartOptions } from "./live/server/preview.ts";
import { SourceInputs } from "./source-file.ts";
import { renderChanged, renderImages, type Size } from "@kumu/render/raster";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { diagramPath, mermaidPng } from "@kumu/docs-google/mermaid";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { DOCS, GoogleClient, needBrand, trash } from "@kumu/google";
import { fileId } from "@kumu/core/remote";
import { oldTarget, refuseNew, requireRemoteFileId, writeRemoteFileId } from "./remote.ts";
import { version } from "../package.json";
import { compareSkeleton, fidelity, skeleton, textOf } from "@kumu/docs-google/check";
import { conform } from "@kumu/docs-core/conform";
import type { Doc } from "@kumu/docs-core/doc";
import { build, builtFonts, exportDoc, newDoc } from "@kumu/docs-google/google";
import { lintDoc, lintGoogle } from "@kumu/docs-google/google-lint";
import { docSections } from "@kumu/docs-core/sections";
import { lintDocReferences, lintDocument, RULES, suppressDocDiagnostics, type Diagnostic, type SuppressedDiagnostic } from "@kumu/docs-core/lint";
import { refsDump } from "@kumu/core/refs-dump";
import { compileDocument, compileDocumentWithManifest, type CompileDocumentOptions } from "@kumu/docs-core/compile-document";
import { discoverDocument, documentSource } from "@kumu/docs-core/frontmatter";
import { documentSchema, documentBrief } from "@kumu/docs-core/schema";
import { formatOrigin } from "@kumu/core/origin";
import { API_VERSION, DEFAULT_NOTE, readDocTheme, STANDARD, themeIndex } from "@kumu/docs-core/theme";
import { defaultCopyright } from "@kumu/core/copyright";
import { askedHelp, liveLintFlags, one, parseArgs, type Args } from "./args.ts";
import { today, say } from "./runtime.ts";
import { DOCS_COMMANDS, USAGE, parseDocArgs } from "./doc-options.ts";

const mdOpts = (a: Args): CompileDocumentOptions => ({ fs: nodeFs(), themeFiles: a.flags.get("--theme-file") ?? [], defaultTheme: one(a, "--default-theme"), assetsDirs: a.flags.get("--assets") ?? [], logo: one(a, "--logo"), lang: one(a, "--lang") });
const renderedOpts = (a: Args, file: string): CompileDocumentOptions => ({ ...mdOpts(a), renderDiagram: (code, theme) => mermaidPng(code, theme, dirname(nodeFs().realpath(file))) });
const copyright = (a: Args) => one(a, "--copyright") || defaultCopyright(one(a, "--company"));
const printWarning = (message: string) => process.stderr.write(`Warning: ${message}\n`);
const warn = (d: Doc, emit: (message: string) => void = printWarning) => d.warnings.forEach(w => emit(`${w.origin ? formatOrigin(w.origin) + ": " : ""}${w.message}`));

/** テーマの名前と説明を 1 行ずつ出す。書けない値のあるファイルは、その行に誤りを出して続ける（ほかのテーマを選べるように）。 */
function themes(a: Args): void {
  const files = themeIndex(a.flags.get("--theme-file") ?? []), dflt = one(a, "--default-theme") ?? STANDARD;
  for (const name of new Set([STANDARD, ...Object.keys(files).sort()])) {
    let note: string | undefined;
    try {
      note = files[name] ? readDocTheme(files[name], nodeFs()).description : undefined;
    } catch (e) {
      note = ` (unavailable: ${(e as Error).message})`;
    }
    say(`${name}${name === dflt ? " (default)" : ""}\t${note || (name === STANDARD ? DEFAULT_NOTE : ` (missing description in ${name}.json)`)}`);
  }
}

/** standard のほかにテーマがあるのに theme がなければ、一覧を出して止める（選ぶものがあるときだけ）。 */
function needTheme(a: Args, d: Doc): void {
  if (d.meta.theme || one(a, "--default-theme") || !Object.keys(themeIndex(a.flags.get("--theme-file") ?? [])).some((n) => n !== STANDARD)) return;
  themes(a);
  throw new KumuError(`Choose a theme for the document and audience using the descriptions above. Set "theme": "<name>" in doc.md, or "theme": "${STANDARD}" for the default.`);
}

/** 全ファイルの競合を先に確認してから、依存する原稿と画像を写す。 */
export function copyTemplate(path: string, out: string, a: Args): void {
  // 既定ロゴは組むときに補う値なので、テンプレート内の依存ファイルには含めない。
  const options = { ...mdOpts(a), logo: undefined, applyTheme: false };
  const { document: d, manifest: root, body } = compileDocumentWithManifest(path, options), base = d.base;
  out = canonicalFile(out);
  const inside = (file: string) => { const p = relative(base, file); return p !== "" && p !== ".." && !p.startsWith(".." + sep) && !isAbsolute(p); };
  const manifests = new Set([resolve(path), d.fs.realpath(path)]);
  const copies = d.readFiles.filter((file) => inside(file) && !manifests.has(file)).map((file) => ({ from: file, to: join(out, relative(base, file)) }));
  const manifest = join(out, "doc.md");
  for (const file of [manifest, ...copies.map((c) => c.to)]) if (existsSync(file)) throw new KumuError(`${file} already exists. Choose an empty --out directory.`);
  // remote を写すと、新しい文書の apply がテンプレートの文書を書き換える
  const { original, skeletonOk, suppress, remote, ...meta } = root;
  meta.name = "<資料名>";
  meta.template = basename(base);
  const ledger = root.refs === undefined ? undefined : resolve(base, root.refs);
  const shared = ledger !== undefined && !inside(ledger) ? ledger : undefined;
  if (ledger) meta.refs = shared ? relative(resolve(out), ledger) : relative(base, ledger);
  const files: Record<string, string | Uint8Array> = Object.fromEntries(copies.map((c) => [resolve(c.to), readFileSync(c.from)]));
  files[resolve(manifest)] = documentSource(meta, body);
  const absent = (file: string): never => { throw new KumuError(`Missing from the files to copy: ${file}`); };
  // 共有台帳はテキスト読み込みだけを許す。画像の存在確認には公開しない。
  const sharedText = shared ? readFileSync(shared, "utf8") : undefined;
  const fs = overlayFs({ ...nodeFs(), exists: () => false, readText: absent, readBytes: absent, textSource: (file) => ({ file, read: () => file === shared ? sharedText! : absent(file) }) }, files);
  try { compileDocument(resolve(manifest), { ...options, fs }); } catch (error) {
    throw new KumuError(`copy-template cannot resolve all sources and images in the copy. Keep local images inside the template and reference them relative to the source (${(error as Error).message}).`, error instanceof KumuError ? error.origin : undefined);
  }
  mkdirSync(out, { recursive: true });
  for (const c of copies) { mkdirSync(dirname(c.to), { recursive: true }); writeFileSync(c.to, files[resolve(c.to)]!); }
  writeFileSync(manifest, files[resolve(manifest)]!);
  say(resolve(manifest));
}

/** 指摘を、決まりごとに 6 件まで出す。抑制した指摘も理由つきで出す。戻り: 要修正の数。 */
function show(ds: Diagnostic[], suppressed: SuppressedDiagnostic[] = []): number {
  let hard = 0;
  for (const [sev, title] of [["error", "Errors"], ["warn", "Review"]] as const) {
    const xs = ds.filter((d) => d.severity === sev);
    if (sev === "error") hard = xs.length;
    say(`\n== ${title}: ${xs.length} ==`);
    for (const rule of Object.keys(RULES)) {
      const hits = xs.filter((d) => d.rule === rule);
      for (const d of hits.slice(0, 6)) say(`[${d.label}] ${d.message}`);
      if (hits.length > 6) say(`[${RULES[rule]!.label}] and ${hits.length - 6} more`);
    }
  }
  if (suppressed.length) {
    say(`\n== Suppressed: ${suppressed.length} ==`);
    for (const d of suppressed) say(`[${d.rule}] ${d.message} (reason: ${d.reason})`);
  }
  return hard;
}

const themePages = (a: Args): [number, number][] =>
  (a.flags.get("--theme-file") ?? []).flatMap((f) => {
    try {
      const p = JSON.parse(readFileSync(f, "utf8")).page;
      return Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number") ? [[(p[0] * 72) / 25.4, (p[1] * 72) / 25.4] as [number, number]] : [];
    } catch {
      return []; // 読めないファイルは飛ばす（形の誤りは組むときに止まる）
    }
  });

function lint(a: Args, doc: any, md: Doc | null, font = FONT, mono = MONO_DEFAULT, comparisons: { diagnostics: Diagnostic[]; hasTemplate: boolean; hasDocument: boolean } = { diagnostics: [], hasTemplate: false, hasDocument: false }): number {
  const r = lintDoc(doc, { template: !!(md && (md.meta.template || md.meta.original)), font, mono, themePages: themePages(a) });
  // Google の文書には <!-- facts: … --> が残らず節と事実の対応を戻せないので、事実の検査は照合に使った原稿から行う
  const refs = md ? lintDocReferences(md, { today: today() }) : [];
  if (!md) say("\n== Facts unchecked. No comparison with the source doc.md. Run kumu lint doc.md to check facts. ==");
  const { diagnostics, suppressed } = suppressDocDiagnostics([...r.diagnostics, ...comparisons.diagnostics, ...refs], md?.suppress, { file: md?.manifestFile, hasLayout: false, hasSource: false, hasTemplate: comparisons.hasTemplate, hasDocument: comparisons.hasDocument });
  say("== Headings and first sentences. Do the headings tell the story? Do the first sentences summarize it? ==");
  say(r.outline.join("\n") || "(No headings or body text)");
  say(`\n== Body: ${r.bodyChars} characters excluding headings, tables, captions, sources and quotations. About ${roundHalfEven(r.perLine)} characters per line. ==`);
  return show(diagnostics, suppressed);
}

/** 壊れた Markdown も文書の診断と Live の再読み込みに渡す。 */
export const isDoc = (path: string) => {
  if (/\.md$/i.test(path)) return true;
  if (!/\.json$/i.test(path) || !existsSync(path)) return false;
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (value?.apiVersion === API_VERSION || value?.documentId || value?.body?.content) throw new KumuError(`${path}: Pass a Markdown file with docs/v1 YAML front matter. Use --document <file-or-URL> for a Google Docs API response.`);
  return false;
};

const has = (cmd: string) => spawnSync(cmd, ["-v"], { stdio: "ignore" }).error === undefined;

/** doc.md とテンプレート・元文書との照合を集め、本文 lint と一緒に suppress へ渡す。 */
async function sourceChecks(a: Args, doc: any, d: Doc | null, client: GoogleClient) {
  const result = { manifest: null as Doc | null, diagnostics: [] as Diagnostic[], hasTemplate: false, hasDocument: false };
  const add = (rule: string, severity: "error" | "warn", message: string) => result.diagnostics.push({ rule, severity, label: RULES[rule]!.label, message });
  if (!d) {
    say("\n== Comparison skipped. No docs/v1 source found. Pass the source doc.md or run from its directory. ==");
    return result;
  }
  if (!doc.title.includes(d.name.split("｜")[0])) {
    say(`\nComparison skipped. The document title "${doc.title}" does not contain the name "${d.name}" from doc.md. Check the source file.`);
    return result;
  }
  result.manifest = d;
  for (const message of fidelity(d, doc)) add("google/fidelity", "error", message);
  if (d.meta.template) {
    const tpl = one(a, "--template");
    if (!tpl) say(`\n== Template comparison skipped. Pass the doc.md for template ${d.meta.template} with --template. ==`);
    else {
      const [hard, soft] = conform(d, compileDocument(tpl, { ...mdOpts(a), applyTheme: false }));
      result.hasTemplate = true;
      for (const message of hard) add("build/template", "error", message);
      for (const message of soft) add("build/template", "warn", message);
    }
  }
  if (d.meta.original) {
    const all = compareSkeleton(skeleton(await client.request("GET", `${DOCS}/${fileId(d.meta.original as string)}`), d.theme), skeleton(doc, d.theme), d.meta.skeletonOk);
    result.hasDocument = true;
    for (const { accepted, message } of all) if (!accepted) add("google/skeleton", "warn", message);
  }
  return result;
}

function checkOutputs(out: string, source: string, template: string | undefined, phase: "initial" | "pdf") {
  const pages = existsSync(out) ? readdirSync(out).filter(f => /^p-\d+\.png$/.test(f)) : [];
  const inputs = [source, template].map(file => file && statSync(file, { bigint: true, throwIfNoEntry: false }));
  const files = phase === "initial" ? ["document.json", "text.md", "doc.pdf"] : ["doc.pdf"];
  for (const name of [...files, ...pages]) {
    const path = join(out, name);
    const target = statSync(path, { bigint: true, throwIfNoEntry: false });
    // 同じ実体へのハードリンクも書き込み前に検出する。
    if (!target) continue;
    if (inputs.some(input => input && input.dev === target.dev && input.ino === target.ino) ||
        (name === "text.md" && discoverDocument(readFileSync(path, "utf8"), path)))
      throw new KumuError(`check would overwrite an input file at ${path}. Choose a separate --out directory.`);
  }
  return pages;
}

async function check(a: Args, src: string, source: string | undefined, client: GoogleClient): Promise<number> {
  const mdPath = resolve(source ?? "doc.md");
  const did = fileId(src);
  const doc = await client.request("GET", `${DOCS}/${did}`);
  const out = one(a, "--out") ?? join(tmpdir(), `docs_${did.slice(0, 8)}`);
  const template = one(a, "--template");
  checkOutputs(out, mdPath, template, "initial");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "document.json"), JSON.stringify(doc));
  writeFileSync(join(out, "text.md"), textOf(doc));
  say(doc.title + "\n");
  const compare = source !== undefined || (nodeFs().exists(mdPath) && discoverDocument(readFileSync(mdPath, "utf8"), mdPath));
  const md = compare ? compileDocument(mdPath, renderedOpts(a, mdPath)) : null;
  const [font, mono] = await builtFonts(did, [FONT, MONO_DEFAULT], client); // 書体は組んだときのもの（doc.md のテーマではない）
  const comparisons = await sourceChecks(a, doc, md, client);
  const hard = lint(a, doc, comparisons.manifest, font, mono, comparisons) > 0;
  const pdf = await exportDoc(did, "pdf", client);
  for (const f of checkOutputs(out, mdPath, template, "pdf")) rmSync(join(out, f));
  writeFileSync(join(out, "doc.pdf"), pdf);
  let pages = 0;
  if (has("pdftoppm")) { // Google が描いたページ（A4 で 910 × 1286）
    spawnSync("pdftoppm", ["-png", "-r", "110", join(out, "doc.pdf"), join(out, "p")], { stdio: "inherit" });
    pages = readdirSync(out).filter((f) => /^p-\d+\.png$/.test(f)).length;
    const fonts = spawnSync("pdffonts", [join(out, "doc.pdf")], { encoding: "utf8" }).stdout?.split("\n").slice(2).filter(Boolean) ?? [];
    say(`\nPDF fonts: ${[...new Set(fonts.map((x) => x.split(/\s+/)[0]!.replace(/^[A-Z]{6}\+/, "").split("-")[0]))].sort().join(", ")} (the API fixes bullets and list numbers in Arial)`);
  } else say("\nPage images skipped because pdftoppm is missing. Install Poppler or open doc.pdf.");
  say(`\nText: ${join(out, "text.md")}\nImages: ${join(out, "p-N.png")} (${pages} pages)\nPDF: ${join(out, "doc.pdf")}\nJSON: ${join(out, "document.json")}`);
  if (hard) process.stderr.write("Fix the errors above.\n");
  return hard ? 1 : 0;
}

export async function main(argv: string[], client: GoogleClient = new GoogleClient(), start: PreviewStartOptions & { previewOnly?: boolean } = {}): Promise<number> {
  if (["--help", "-h"].includes(argv[0]!)) return say(USAGE), 0;
  if (askedHelp(argv) !== null) {
    const cmd = argv.find((x) => Object.hasOwn(DOCS_COMMANDS, x));
    if (!cmd) return say(USAGE), 0;
    const lines = USAGE.split("\n"), start = lines.findIndex((x) => x.trimStart().startsWith(cmd + " "));
    let end = start + 1;
    while (lines[end]?.startsWith("      ")) end++;
    const settings = lines.filter((line) => DOCS_COMMANDS[cmd]!.some((flag) => line.startsWith(`    ${flag} `)));
    say(`usage: kumu-docs ${[...lines.slice(start, end), ...settings].join("\n").trimStart()}`);
    return 0;
  }
  const a = parseDocArgs(argv, start.env);
  const assets = a.flags.get("--assets");
  if (assets && start.cwd) a.flags.set("--assets", assets.map(dir => resolve(start.cwd!, dir)));
  const [cmd, ...pos] = a.pos;
  if (a.bools.has("--version")) return say(version), 0;
  const mdPath = (i: number) => resolve(pos[i] ?? "doc.md");
  const loadForPublish = (p: string) => {
    if (!existsSync(p)) throw new KumuError(`${p} not found. Pass doc.md or run from its directory. To copy a template, run kumu copy-template <template-doc.md> --out <dir>`);
    const loaded = compileDocumentWithManifest(p, renderedOpts(a, p));
    warn(loaded.document);
    return loaded;
  };
  if (cmd === "themes" && !pos.length) return themes(a), 0;
  if (cmd === "schema" && !pos.length) return say(a.bools.has("--brief") ? documentBrief() : JSON.stringify(documentSchema(), null, 2)), 0;
  if (cmd === "lint" && pos.length === 1) {
    const document = one(a, "--document");
    const d = compileDocument(pos[0]!, document ? renderedOpts(a, pos[0]!) : { ...mdOpts(a), renderDiagram: diagramPath });
    const r = lintDocument(d, { external: a.bools.has("--external"), today: today() });
    const imageSizes = await resolveImageSizes(d, nodeFs(), (warning) => r.diagnostics.push({ rule: warning.rule!, severity: "warn", label: RULES[warning.rule!]!.label, message: warning.message, origin: warning.origin }), async () => { throw new Error("Offline checks do not fetch remote images"); });
    r.diagnostics.push(...lintDocumentLayout(paginateDocument(d, undefined, imageSizes), { tb: d.theme.marginTb * 72 / 25.4, lr: d.theme.marginLr * 72 / 25.4 }));
    const tpl = one(a, "--template");
    if (tpl) {
      const [hard, soft] = conform(d, compileDocument(tpl, { ...mdOpts(a), applyTheme: false }));
      for (const [xs, severity] of [[hard, "error"], [soft, "warn"]] as const) for (const message of xs) r.diagnostics.push({ rule: "build/template", severity, label: RULES["build/template"]!.label, message });
    }
    if (document) {
      const doc = existsSync(document) ? JSON.parse(readFileSync(document, "utf8")) : await client.request("GET", `${DOCS}/${fileId(document)}`);
      r.diagnostics.push(...lintGoogle(doc, { font: d.theme.font, mono: d.theme.mono, themePages: themePages(a) }));
      for (const message of fidelity(d, doc)) r.diagnostics.push({ rule: "google/fidelity", severity: "error", label: RULES["google/fidelity"]!.label, message });
      if (d.meta.original) {
        const original = await client.request("GET", `${DOCS}/${fileId(d.meta.original as string)}`);
        for (const { accepted, message } of compareSkeleton(skeleton(original, d.theme), skeleton(doc, d.theme), d.meta.skeletonOk)) {
          if (!accepted) r.diagnostics.push({ rule: "google/skeleton", severity: "warn", label: RULES["google/skeleton"]!.label, message });
        }
      }
    }
    const applied = a.bools.has("--no-suppress")
      ? { diagnostics: r.diagnostics, suppressed: [] }
      : suppressDocDiagnostics(r.diagnostics, d.suppress, { file: d.manifestFile, hasLayout: true, hasTemplate: !!tpl, hasDocument: !!document && !!d.meta.original });
    if (a.bools.has("--brief")) {
      for (const x of applied.diagnostics) say(`${x.origin ? formatOrigin(x.origin) : "doc.md"}\t${x.severity}\t${x.rule}\t${x.message}`);
      if (applied.suppressed.length) {
        say(`\n-- Suppressed: ${applied.suppressed.length} --`);
        for (const x of applied.suppressed) say(`${x.origin ? formatOrigin(x.origin) : "doc.md"}\tsuppressed\t${x.rule}\tReason: ${x.reason} (${x.message})`);
      }
    } else say(JSON.stringify({ ...r, diagnostics: applied.diagnostics, suppressed: applied.suppressed }, null, 2));
    return applied.diagnostics.some((x) => x.severity === "error") ? 1 : 0;
  }
  if (cmd === "refs-dump" && pos.length === 1) {
    // 照合に読むだけなので、テーマは解かず図も描かない（独自テーマの文書でもテーマのファイルなしで出せる）
    const { document: d, markdown } = compileDocumentWithManifest(pos[0]!, { ...mdOpts(a), resolveTheme: false });
    if (!d.refs) throw new KumuError(`${pos[0]} has no refs ledger path. To inspect a ledger directly, run kumu refs-dump <ledger>`);
    // 節の本文は、書いた Markdown の行をそのまま出す（照合する人が原稿と同じ形で読めるように）
    const sections = docSections(d), lines = markdown.split("\n");
    const units = sections.map((sec, i) => {
      const next = sections[i + 1], from = d.blocks[sec.start]!.kind === "heading" ? sec.origin?.line ?? 1 : 1;
      const to = next && d.blocks[next!.start]!.kind === "heading" ? (next!.origin?.line ?? 1) - 1 : undefined;
      return { name: `§${i + 1}`, title: `${sec.title}${sec.origin ? `, ${formatOrigin(sec.origin)}` : ""}`, factIds: sec.factIds ?? [],
        parts: [{ lang: "markdown", text: lines.slice(from - 1, to).join("\n").trim() }] };
    });
    return say(refsDump(units, { file: pos[0]!, today: today(), unit: "sections", ledgers: [{ scope: d.refs }] })), 0;
  }
  if (["render", "html", "live"].includes(cmd ?? "") && pos.length === 1) {
    const file = mdPath(0), out = one(a, "--out"), base64 = a.bools.has("--base64"), changed = a.bools.has("--changed");
    if (cmd === "html" && !out) throw new KumuError("Specify the output directory for html with --out <dir>");
    if (cmd === "render" && (base64 ? !!out || changed : !out)) throw new KumuError("For render, choose either --out <dir> or --base64. Use --changed only with --out.");
    const size = one(a, "--size") ?? "medium";
    if (!["large", "medium", "small"].includes(size)) throw new KumuError("Choose --size large, medium or small");
    const rawPages = one(a, "--pages");
    if (rawPages && !/^\d+(?:,\d+)*$/.test(rawPages)) throw new KumuError("Provide comma-separated page numbers, e.g. --pages 1,3");
    const pages = rawPages?.split(",").map(Number);
    const preview = async (reads?: Set<string>, emit: (message: string) => void = printWarning) => {
      const fs = reads ? trackingFs(nodeFs(), reads) : nodeFs();
      const d = compileDocument(file, { ...renderedOpts(a, file), fs });
      for (const f of d.readFiles) reads?.add(f);
      warn(d, emit);
      return documentPreview(d, { copyright: copyright(reads ? parseDocArgs(argv, start.env) : a), warn: w => emit(w.message) });
    };
    if (cmd === "live") {
      const live = start.previewOnly ? undefined : docsLive(file, liveLintFlags(parseArgs(argv), DOCS_COMMANDS.lint!));
      await servePreview({
        ...start, kind: "docs", file, port: one(a, "--port"), open: !a.bools.has("--no-open"),
        routes: live?.routes,
        build: async (read) => {
          const inputs = new SourceInputs();
          const messages: string[] = [];
          try {
            const p = await preview(live ? inputs.tracking(read) : read, start.warnings ? message => messages.push(message) : printWarning);
            return { input: p.input(), title: p.scene.title || basename(file), revision: live?.built(p.scene, inputs) };
          } finally { start.warnings?.(messages); }
        },
      });
      return 0;
    }
    const p = await preview();
    if (cmd === "html") { const path = resolve(out!, "index.html"); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, p.html()); say(path); }
    else {
      const options = { size: size as Size, pages, fonts: p.fonts, resolveImage: p.resolveImage };
      say(JSON.stringify(base64 ? await renderImages(p.scene, options) : await renderChanged(p.scene, { ...options, out: resolve(out!), version, all: !changed })));
    }
    return 0;
  }
  if (cmd === "export" && pos.length === 2) {
    const kind = pos[1]!.endsWith(".docx") ? "docx" : pos[1]!.endsWith(".pdf") ? "pdf" : null;
    if (!kind) throw new KumuError(`Choose a .docx or .pdf output file: ${pos[1]}`);
    writeFileSync(pos[1]!, await exportDoc(fileId(pos[0]!), kind, client));
    return say(pos[1]!), 0;
  }
  if (cmd === "check" && (pos.length === 1 || pos.length === 2)) return check(a, pos[0]!, pos[1], client);
  if (cmd === "apply") {
    if (pos.some(x => /\.json$/i.test(x))) throw new KumuError("Pass a Markdown file with docs/v1 YAML front matter to kumu-docs apply.");
    const old = pos.find((x) => !/\.md$/i.test(x));
    if (old !== undefined) throw oldTarget(old, pos.find((x) => /\.md$/i.test(x)) ?? "doc.md", "kumu-docs apply");
    if (pos.length > 1) throw new KumuError(`apply accepts only doc.md as a positional argument (received ${pos.join(" ")})`);
    const file = mdPath(0), { document: d, manifest } = loadForPublish(file);
    const did = requireRemoteFileId(file, manifest, "document", `kumu-docs new <Drive-folder> <YYYYMMDD_name> ${file}`);
    return say(JSON.stringify(await build(did, d, { copyright: copyright(a), force: a.bools.has("--force"), client }))), 0;
  }
  if (cmd === "new" && (pos.length === 2 || pos.length === 3)) {
    const file = mdPath(2);
    if (!/\.md$/i.test(file)) throw new KumuError(`new requires a .md input file: ${file}`);
    const { document: d, manifest } = loadForPublish(file);
    refuseNew(file, manifest, `kumu-docs apply ${file}`);
    needBrand(copyright(a)); // 作る前に止める（build でも止まる）
    needTheme(a, d);
    const did = await newDoc(pos[0]!, pos[1]!, client);
    try {
      say(JSON.stringify(await build(did, d, { copyright: copyright(a), force: true, client }))); // 作ったばかりなので、画面での修正もコメントもない
    } catch (e) {
      await trash(did, client); // 組めなかった文書を残さない。直してから new をやり直す
      process.stderr.write(`Build failed. Moved the new document ${did} to the trash.\n`);
      throw e;
    }
    writeRemoteFileId(file, did);
    return 0;
  }
  process.stderr.write(USAGE + "\n");
  return 2;
}
