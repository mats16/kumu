// kumu-docs の CLI。doc.json（markdown）を Google Docs に組み、組んだ文書を確かめる。
import { applySettings, resolveSettings } from "./config.ts";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { paginateDocument } from "@kumu/docs-core/paginate";
import { resolveImageSizes } from "@kumu/docs-core/images";
import { lintDocumentLayout } from "@kumu/docs-core/layout-lint";
import { overlayFs, trackingFs } from "@kumu/core/fs";
import { documentPreview } from "./document-preview.ts";
import { servePreview } from "./live/server/preview.ts";
import { renderChanged, renderImages, type Size } from "@kumu/slides-render/raster";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { diagramPath, mermaidPng } from "@kumu/docs-google/mermaid";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { DOCS, GoogleClient, needBrand, trash } from "@kumu/google";
import { fileId } from "@kumu/core/remote";
import { readJson } from "@kumu/core/fs";
import { oldTarget, refuseNew, requireRemoteFileId, writeRemoteFileId } from "./remote.ts";
import { version } from "../package.json";
import { compareSkeleton, fidelity, skeleton, textOf } from "@kumu/docs-google/check";
import { conform } from "@kumu/docs-core/conform";
import type { Doc } from "@kumu/docs-core/doc";
import { build, builtFonts, exportDoc, newDoc } from "@kumu/docs-google/google";
import { lintDoc, lintGoogle } from "@kumu/docs-google/google-lint";
import { docSections, lintDocReferences, lintDocument, RULES, suppressDocDiagnostics, type Diagnostic, type SuppressedDiagnostic } from "@kumu/docs-core/lint";
import { refsDump } from "@kumu/core/refs-dump";
import { compileDocument, type CompileDocumentOptions } from "@kumu/docs-core/compile-document";
import { documentSchema, documentBrief } from "@kumu/docs-core/schema";
import { nearKey } from "@kumu/core/schema";
import { formatOrigin } from "@kumu/core/origin";
import { API_VERSION, DEFAULT_NOTE, readDocTheme, STANDARD, themeIndex } from "@kumu/docs-core/theme";

const COMPILE = ["--copyright", "--theme-file", "--default-theme", "--assets", "--logo", "--lang"];
export const DOCS_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  schema: ["--brief"], themes: ["--theme-file", "--default-theme"],
  init: ["--out", ...COMPILE],
  lint: ["--document", "--template", "--brief", "--external", "--no-suppress", ...COMPILE],
  "refs-dump": COMPILE,
  render: ["--out", "--size", "--pages", "--changed", "--base64", ...COMPILE],
  html: ["--out", ...COMPILE], serve: ["--port", "--no-open", ...COMPILE],
  new: COMPILE, apply: ["--force", ...COMPILE], check: ["--template", "--out", ...COMPILE], export: [],
};
export const USAGE = `usage: kumu-docs <コマンド> [引数]
  kumu-docs --version
  kumu-docs --help・kumu-docs <コマンド> --help
  手元（Google を呼ばない）:
    schema [--brief]                          doc.json の JSON Schema / 早見表（kumu schema docs）
    themes                                    テーマの一覧（standard と --theme-file）
    init <テンプレートの doc.json> --out <フォルダ>  doc.json と body の原稿・画像を写す（remote は写さない）。既存ファイルは上書きしない
    lint <doc.json> [--document <文書>] [--template <doc.json>] [--brief] [--external] [--no-suppress]  構造・表記・配置と、refs の台帳に対する節の事実（ref/*）を点検。--document は Google 固有点検を追加。
                                               --external は社外向けとして点検する（公開でない出典へのリンクを止める）。--no-suppress は suppress を無視して全件出す
    refs-dump <doc.json>                      出典の照合に読む Markdown（テーマは解かない。原稿の外の画像は --assets で渡す）。refs の台帳の事実・出典と、節ごとの本文（<!-- facts: … --> で紐付けた事実）を並べる
    render <doc.json> [--size large|medium|small] [--pages 1,3] (--out <フォルダ> [--changed] | --base64)
                                               WebP の絶対パス {rendered, unchanged, removed} または base64 を返す
    html <doc.json> --out <フォルダ>           書体・画像と Viewer を埋め込んだ index.html
    serve <doc.json> [--port 8080] [--no-open]  原稿の変更を監視してブラウザーを再描画
  Google:
    new <Drive のフォルダ> <YYYYMMDD_名前> [doc.json]   空の Google Doc を作って組み、作った文書の ID を doc.json の remote.google.fileId に書き込む（remote.google がもうあれば、作らずに止める）
    apply [doc.json] [--force]                  doc.json の remote.google.fileId が指す Google Docs の本文を置き換える。画面での修正・未解決コメントがあれば止まる。--force はこの確認を省く
    check <文書> [doc.json] [--template <doc.json>] [--out <フォルダ>]  document.json・text.md・doc.pdf・ページ画像と実物の点検
    export <文書> <出力.docx か .pdf>          Word / PDF で書き出す
  組むときの値（--assets は探索先の追加。それ以外は引数 > 環境変数 > $KUMU_HOME/config.json（既定 ~/.kumu/config.json）> 既定値。繰り返すパスは環境変数では : か ; で区切る）:
    --copyright <文>       著作権表示（KUMU_COPYRIGHT）
    --theme-file <パス>    テーマ JSON（繰り返し可。KUMU_DOCS_THEME_FILE）
    --default-theme <名前> theme の省略値（KUMU_DOCS_DEFAULT_THEME）
    --assets <フォルダ>    原稿の隣にない素材の追加探索先（引数 → KUMU_ASSETS → $KUMU_HOME/assets の順。繰り返し可。KUMU_ASSETS）
    --logo <URL かパス>    cover.logo の省略値（KUMU_DOCS_LOGO）
    --lang <言語>          図表の題・出典の言語（KUMU_DOCS_LANG）
  終了コード: 0 = 成功、1 = 点検の要修正、2 = 引数・入力・実行環境の誤り`;

type Args = { pos: string[]; flags: Map<string, string[]>; bools: Set<string> };
const BOOLS = new Set(["--force", "--version", "--brief", "--external", "--no-suppress", "--changed", "--base64", "--no-open"]);
const VALUES = new Set(["--copyright", "--theme-file", "--default-theme", "--assets", "--logo", "--lang", "--template", "--out", "--document", "--size", "--pages", "--port"]);
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
function parse(argv: string[]): Args {
  const a: Args = { pos: [], flags: new Map(), bools: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]!;
    if (BOOLS.has(x)) a.bools.add(x);
    else if (x.startsWith("--")) {
      // 書き損じを黙って捨てると、渡したつもりの値なしで組むため止める
      if (["--composer", "--company", "--presentation", "--lossless"].includes(x)) throw new KumuError(`${x} はスライド用のオプション（文書では使えない）`);
      if (!VALUES.has(x)) {
        const near = nearKey(x, [...VALUES, ...BOOLS]);
        throw new KumuError(`知らないオプション: ${x}${near ? `（${near} のことなら、そう書く）` : ""}（文書で使えるもの: ${[...VALUES, ...BOOLS].join("・")}）`);
      }
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new KumuError(`${x} の値がない`);
      a.flags.set(x, [...(a.flags.get(x) ?? []), v]);
    } else a.pos.push(x);
  }
  const cmd = a.pos[0] ?? "";
  if (cmd && !Object.hasOwn(DOCS_COMMANDS, cmd)) {
    if (cmd === "build") throw new KumuError("kumu-docs build は kumu-docs apply に変わった。既存の Google Docs を更新するには kumu-docs apply doc.json を使う");
    const near = nearKey(cmd, Object.keys(DOCS_COMMANDS));
    throw new KumuError(`知らないコマンド: ${cmd}${near ? `（${near} のことなら、そう書く）` : ""}`);
  }
  for (const key of [...a.flags.keys(), ...a.bools]) {
    if (key === "--version") continue;
    if (!DOCS_COMMANDS[cmd]?.includes(key)) {
      const owners = Object.keys(DOCS_COMMANDS).filter((c) => DOCS_COMMANDS[c]!.includes(key));
      throw new KumuError(`${key} は ${owners.join("・")} のオプション（${cmd} では使えない）`);
    }
  }
  applySettings(a, resolveSettings(a, DOCS_COMMANDS[cmd] ?? []));
  return a;
}
const one = (a: Args, k: string) => a.flags.get(k)?.at(-1);
const mdOpts = (a: Args): CompileDocumentOptions => ({ fs: nodeFs(), themeFiles: a.flags.get("--theme-file") ?? [], defaultTheme: one(a, "--default-theme"), assetsDirs: a.flags.get("--assets") ?? [], logo: one(a, "--logo"), lang: one(a, "--lang") });
const renderedOpts = (a: Args, file: string): CompileDocumentOptions => ({ ...mdOpts(a), renderDiagram: (code, theme) => mermaidPng(code, theme, dirname(nodeFs().realpath(file))) });
const copyright = (a: Args) => one(a, "--copyright") ?? "";
const say = (s: string) => process.stdout.write(s + "\n");
const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const warn = (d: Doc) => d.warnings.forEach((w) => process.stderr.write(`警告: ${w.origin ? formatOrigin(w.origin) + ": " : ""}${w.message}\n`));

/** テーマの名前と説明を 1 行ずつ出す。書けない値のあるファイルは、その行に誤りを出して続ける（ほかのテーマを選べるように）。 */
function themes(a: Args): void {
  const files = themeIndex(a.flags.get("--theme-file") ?? []), dflt = one(a, "--default-theme") ?? STANDARD;
  for (const name of new Set([STANDARD, ...Object.keys(files).sort()])) {
    let note: string | undefined;
    try {
      note = files[name] ? readDocTheme(files[name], nodeFs()).description : undefined;
    } catch (e) {
      note = `（使えない: ${(e as Error).message}）`;
    }
    say(`${name}${name === dflt ? "（既定）" : ""}\t${note || (name === STANDARD ? DEFAULT_NOTE : `（説明がない。${name}.json の description に書く）`)}`);
  }
}

/** standard のほかにテーマがあるのに theme がなければ、一覧を出して止める（選ぶものがあるときだけ）。 */
function needTheme(a: Args, d: Doc): void {
  if (d.meta.theme || one(a, "--default-theme") || !Object.keys(themeIndex(a.flags.get("--theme-file") ?? [])).some((n) => n !== STANDARD)) return;
  themes(a);
  throw new KumuError(`テーマを選んでから組む。上の description と、資料の種類・聞き手を突き合わせて、doc.json に "theme": "<名前>" を書く（既定のままなら "theme": "${STANDARD}"）`);
}

/** 全ファイルの競合を先に確認してから、依存する原稿と画像を写す。 */
function init(path: string, out: string, a: Args): void {
  // 既定ロゴは組むときに補う値なので、テンプレート内の依存ファイルには含めない。
  const options = { ...mdOpts(a), logo: undefined, applyTheme: false };
  const d = compileDocument(path, options), base = d.base;
  out = canonicalFile(out);
  const root = JSON.parse(readFileSync(path, "utf8"));
  const inside = (file: string) => { const p = relative(base, file); return p !== "" && p !== ".." && !p.startsWith(".." + sep) && !isAbsolute(p); };
  const manifests = new Set([resolve(path), d.fs.realpath(path)]);
  const copies = d.readFiles.filter((file) => inside(file) && !manifests.has(file)).map((file) => ({ from: file, to: join(out, relative(base, file)) }));
  for (const name of root.body) if (!inside(resolve(base, name))) throw new KumuError(`init はテンプレートの外の原稿を写せない: ${name}。doc.json のフォルダ内に移す`);
  const manifest = join(out, "doc.json");
  for (const file of [manifest, ...copies.map((c) => c.to)]) if (existsSync(file)) throw new KumuError(`${file} がもうある。空の --out フォルダを指定する`);
  // remote を写すと、新しい文書の apply がテンプレートの文書を書き換える
  const { original, skeletonOk, suppress, remote, ...meta } = root;
  meta.name = "<資料名>";
  meta.template = basename(base);
  const ledger = root.refs === undefined ? undefined : resolve(base, root.refs);
  const shared = ledger !== undefined && !inside(ledger) ? ledger : undefined;
  if (ledger) meta.refs = shared ? relative(resolve(out), ledger) : relative(base, ledger);
  const files: Record<string, string | Uint8Array> = Object.fromEntries(copies.map((c) => [resolve(c.to), readFileSync(c.from)]));
  files[resolve(manifest)] = JSON.stringify(meta, null, 2) + "\n";
  const absent = (file: string): never => { throw new KumuError(`複製予定のファイルにない: ${file}`); };
  // 共有台帳はテキスト読み込みだけを許す。画像の存在確認には公開しない。
  const sharedText = shared ? readFileSync(shared, "utf8") : undefined;
  const fs = overlayFs({ ...nodeFs(), exists: () => false, readText: absent, readBytes: absent, textSource: (file) => ({ file, read: () => file === shared ? sharedText! : absent(file) }) }, files);
  try { compileDocument(resolve(manifest), { ...options, fs }); } catch (error) {
    throw new KumuError(`init は複製先だけで解決できない原稿・画像を写せない。ローカル画像をテンプレート内に置き、原稿からの相対パスで参照する（${(error as Error).message}）`, error instanceof KumuError ? error.origin : undefined);
  }
  mkdirSync(out, { recursive: true });
  for (const c of copies) { mkdirSync(dirname(c.to), { recursive: true }); writeFileSync(c.to, files[resolve(c.to)]!); }
  writeFileSync(manifest, files[resolve(manifest)]!);
  say(resolve(manifest));
}

/** 指摘を、決まりごとに 6 件まで出す。抑制した指摘も理由つきで出す。戻り: 要修正の数。 */
function show(ds: Diagnostic[], suppressed: SuppressedDiagnostic[] = []): number {
  let hard = 0;
  for (const [sev, title] of [["error", "要修正"], ["warn", "要確認"]] as const) {
    const xs = ds.filter((d) => d.severity === sev);
    if (sev === "error") hard = xs.length;
    say(`\n== ${title}: ${xs.length} ==`);
    for (const rule of Object.keys(RULES)) {
      const hits = xs.filter((d) => d.rule === rule);
      for (const d of hits.slice(0, 6)) say(`[${d.label}] ${d.message}`);
      if (hits.length > 6) say(`[${RULES[rule]!.label}] ほか ${hits.length - 6} 件`);
    }
  }
  if (suppressed.length) {
    say(`\n== 抑制: ${suppressed.length} ==`);
    for (const d of suppressed) say(`[${d.rule}] ${d.message}（理由: ${d.reason}）`);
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
  if (!md) say("\n== 要確認（事実）: 原稿の doc.json と照合しなかったので、事実の検査をしなかった。kumu lint doc.json で行う ==");
  const { diagnostics, suppressed } = suppressDocDiagnostics([...r.diagnostics, ...comparisons.diagnostics, ...refs], md?.suppress, { file: md?.manifestFile, hasLayout: false, hasSource: false, hasTemplate: comparisons.hasTemplate, hasDocument: comparisons.hasDocument });
  say("== 見出しと段落の 1 文目。見出しだけで話が通るか、1 文目を順に読んで要約になるか ==");
  say(r.outline.join("\n") || "（見出しも本文もない）");
  say(`\n== 本文の字数: ${r.bodyChars} 字（見出し・表・図表の題・出典・引用を除く）、1 行 約 ${roundHalfEven(r.perLine)} 字 ==`);
  return show(diagnostics, suppressed);
}

/** kumu が文書として組むファイルか（doc.json の頭の apiVersion が docs/v1）。 */
export const isDoc = (path: string) => {
  const value = JSON.parse(readFileSync(path, "utf8"));
  return value?.apiVersion === API_VERSION || !!value?.documentId || !!value?.body?.content;
};

const has = (cmd: string) => spawnSync(cmd, ["-v"], { stdio: "ignore" }).error === undefined;

/** doc.json とテンプレート・元文書との照合を集め、本文 lint と一緒に suppress へ渡す。 */
async function sourceChecks(a: Args, doc: any, d: Doc | null, client: GoogleClient) {
  const result = { manifest: null as Doc | null, diagnostics: [] as Diagnostic[], hasTemplate: false, hasDocument: false };
  const add = (rule: string, severity: "error" | "warn", message: string) => result.diagnostics.push({ rule, severity, label: RULES[rule]!.label, message });
  if (!d) {
    say("\n== 要確認（照合）: doc.json が見つからないので、doc.json とテンプレートとの照合をしなかった。資料の doc.json を渡すか、そのフォルダで動かす ==");
    return result;
  }
  if (!doc.title.includes(d.name.split("｜")[0])) {
    say(`\n（doc.json の name「${d.name}」が文書の名前「${doc.title}」にないので、照合をしなかった。資料の doc.json を渡しているか）`);
    return result;
  }
  result.manifest = d;
  for (const message of fidelity(d, doc)) add("google/fidelity", "error", message);
  if (d.meta.template) {
    const tpl = one(a, "--template");
    if (!tpl) say(`\n== 要確認（テンプレートとの照合）: テンプレート ${d.meta.template} の doc.json を --template で渡していないので、照合をしなかった ==`);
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

async function check(a: Args, src: string, mdPath: string, client: GoogleClient): Promise<number> {
  const did = fileId(src);
  const doc = await client.request("GET", `${DOCS}/${did}`);
  const out = one(a, "--out") ?? join(tmpdir(), `docs_${did.slice(0, 8)}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "document.json"), JSON.stringify(doc));
  writeFileSync(join(out, "text.md"), textOf(doc));
  say(doc.title + "\n");
  const md = existsSync(mdPath) ? compileDocument(mdPath, renderedOpts(a, mdPath)) : null;
  const [font, mono] = await builtFonts(did, [FONT, MONO_DEFAULT], client); // 書体は組んだときのもの（doc.json のテーマではない）
  const comparisons = await sourceChecks(a, doc, md, client);
  const hard = lint(a, doc, comparisons.manifest, font, mono, comparisons) > 0;
  for (const f of readdirSync(out)) if (/^p-\d+\.png$/.test(f)) rmSync(join(out, f));
  writeFileSync(join(out, "doc.pdf"), await exportDoc(did, "pdf", client));
  let pages = 0;
  if (has("pdftoppm")) { // Google が描いたページ（A4 で 910 × 1286）
    spawnSync("pdftoppm", ["-png", "-r", "110", join(out, "doc.pdf"), join(out, "p")], { stdio: "inherit" });
    pages = readdirSync(out).filter((f) => /^p-\d+\.png$/.test(f)).length;
    const fonts = spawnSync("pdffonts", [join(out, "doc.pdf")], { encoding: "utf8" }).stdout?.split("\n").slice(2).filter(Boolean) ?? [];
    say(`\nPDF の書体: ${[...new Set(fonts.map((x) => x.split(/\s+/)[0]!.replace(/^[A-Z]{6}\+/, "").split("-")[0]))].sort().join(", ")}（箇条書きの記号と番号は Arial になる。API で変えられない）`);
  } else say("\n（pdftoppm がないので、ページの画像を作らなかった。poppler を入れるか、doc.pdf を開いて見る）");
  say(`\nテキスト: ${join(out, "text.md")}\n画像: ${join(out, "p-N.png")}（${pages} ページ）\nPDF: ${join(out, "doc.pdf")}\nJSON: ${join(out, "document.json")}`);
  if (hard) process.stderr.write("要修正が残っている（上の出力を直す）\n");
  return hard ? 1 : 0;
}

export async function main(argv: string[], client: GoogleClient = new GoogleClient()): Promise<number> {
  if (["--help", "-h", "help"].includes(argv[0]!)) return say(USAGE), 0;
  if (argv.includes("--help") || argv.includes("-h") || argv[0] === "help") {
    const cmd = argv.find((x) => Object.hasOwn(DOCS_COMMANDS, x));
    if (!cmd) return say(USAGE), 0;
    const lines = USAGE.split("\n"), start = lines.findIndex((x) => x.trimStart().startsWith(cmd + " "));
    say(`usage: kumu-docs ${lines[start]?.trimStart() ?? cmd}\n` + DOCS_COMMANDS[cmd]!.map((k) => lines.find((x) => x.trimStart().startsWith(k + " ")) ?? `  ${k}`).join("\n"));
    return 0;
  }
  const a = parse(argv);
  const [cmd, ...pos] = a.pos;
  if (a.bools.has("--version")) return say(version), 0;
  const mdPath = (i: number) => resolve(pos[i] ?? "doc.json");
  const load = (p: string) => {
    if (!existsSync(p)) throw new KumuError(`${p} がない。資料の doc.json を渡すか、そのフォルダで動かす（テンプレートから書き始めるなら kumu-docs init <テンプレートの doc.json>）`);
    const d = compileDocument(p, renderedOpts(a, p));
    warn(d);
    return d;
  };
  if (cmd === "themes" && !pos.length) return themes(a), 0;
  if (cmd === "schema" && !pos.length) return say(a.bools.has("--brief") ? documentBrief() : JSON.stringify(documentSchema(), null, 2)), 0;
  if (cmd === "init" && pos.length === 1) {
    const out = one(a, "--out");
    if (!out) throw new KumuError("init は書き出すフォルダを --out <フォルダ> で渡す");
    return init(pos[0]!, resolve(out), a), 0;
  }
  if (cmd === "lint" && pos.length === 1) {
    const document = one(a, "--document");
    const d = compileDocument(pos[0]!, document ? renderedOpts(a, pos[0]!) : { ...mdOpts(a), renderDiagram: diagramPath });
    const r = lintDocument(d, { external: a.bools.has("--external"), today: today() });
    const imageSizes = await resolveImageSizes(d, nodeFs(), (warning) => r.diagnostics.push({ rule: warning.rule!, severity: "warn", label: RULES[warning.rule!]!.label, message: warning.message, origin: warning.origin }), async () => { throw new Error("オフライン点検では外部画像を取得しない"); });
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
      for (const x of applied.diagnostics) say(`${x.origin ? formatOrigin(x.origin) : "doc.json"}\t${x.severity}\t${x.rule}\t${x.message}`);
      if (applied.suppressed.length) {
        say(`\n-- 抑制 ${applied.suppressed.length} 件 --`);
        for (const x of applied.suppressed) say(`${x.origin ? formatOrigin(x.origin) : "doc.json"}\tsuppressed\t${x.rule}\t理由: ${x.reason}（${x.message}）`);
      }
    } else say(JSON.stringify({ ...r, diagnostics: applied.diagnostics, suppressed: applied.suppressed }, null, 2));
    return applied.diagnostics.some((x) => x.severity === "error") ? 1 : 0;
  }
  if (cmd === "refs-dump" && pos.length === 1) {
    // 照合に読むだけなので、テーマは解かず図も描かない（独自テーマの文書でもテーマのファイルなしで出せる）
    const d = compileDocument(pos[0]!, { ...mdOpts(a), resolveTheme: false });
    if (!d.refs) throw new KumuError(`${pos[0]} に refs（台帳ファイルのパス）がない。台帳だけを見るなら kumu refs-dump <台帳> を使う`);
    // 節の本文は、書いた Markdown の行をそのまま出す（照合する人が原稿と同じ形で読めるように）
    const sections = docSections(d), base = d.base, lines = new Map<string, string[]>();
    const text = (file: string) => lines.get(file) ?? lines.set(file, readFileSync(resolve(base, file), "utf8").replace(/\r\n?/g, "\n").split("\n")).get(file)!;
    const units = sections.map((sec, i) => {
      const file = sec.origin?.file, next = sections[i + 1], from = d.blocks[sec.start]!.kind === "heading" ? sec.origin?.line ?? 1 : 1;
      const to = next?.origin?.file === file && d.blocks[next!.start]!.kind === "heading" ? (next!.origin?.line ?? 1) - 1 : undefined;
      return { name: `§${i + 1}`, title: `${sec.title}${sec.origin ? `・${formatOrigin(sec.origin)}` : ""}`, factIds: sec.factIds ?? [],
        parts: [{ lang: "markdown", text: file ? text(file).slice(from - 1, to).join("\n").trim() : "" }] };
    });
    return say(refsDump(units, { file: pos[0]!, today: today(), unit: "節", ledgers: [{ scope: d.refs }] })), 0;
  }
  if (["render", "html", "serve"].includes(cmd ?? "") && pos.length === 1) {
    const file = mdPath(0), out = one(a, "--out"), base64 = a.bools.has("--base64"), changed = a.bools.has("--changed");
    if (cmd === "html" && !out) throw new KumuError("html は --out <フォルダ> で書き出し先を渡す");
    if (cmd === "render" && (base64 ? !!out || changed : !out)) throw new KumuError("render は --out <フォルダ> または --base64 のどちらかを渡す（--changed は --out と使う）");
    const size = one(a, "--size") ?? "medium";
    if (!["large", "medium", "small"].includes(size)) throw new KumuError("--size は large・medium・small から選ぶ");
    const rawPages = one(a, "--pages");
    if (rawPages && !/^\d+(?:,\d+)*$/.test(rawPages)) throw new KumuError("--pages は 1,3 のようにページ番号をカンマで区切る");
    const pages = rawPages?.split(",").map(Number);
    const preview = async (reads?: Set<string>) => {
      const fs = reads ? trackingFs(nodeFs(), reads) : nodeFs();
      const d = compileDocument(file, { ...renderedOpts(a, file), fs });
      for (const f of d.readFiles) reads?.add(f);
      warn(d);
      return documentPreview(d, { copyright: copyright(a), warn: (w) => process.stderr.write(`警告: ${w.message}\n`) });
    };
    if (cmd === "serve") { await servePreview({ kind: "docs", file, port: Number(one(a, "--port") ?? 8080), open: !a.bools.has("--no-open"), build: async (read) => { const p = await preview(read); return { input: p.input(), title: p.scene.title || basename(file) }; } }); return 0; }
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
    if (!kind) throw new KumuError(`書き出す先は .docx か .pdf: ${pos[1]}`);
    writeFileSync(pos[1]!, await exportDoc(fileId(pos[0]!), kind, client));
    return say(pos[1]!), 0;
  }
  if (cmd === "check" && (pos.length === 1 || pos.length === 2)) return check(a, pos[0]!, mdPath(1), client);
  if (cmd === "apply") {
    const old = pos.find((x) => !/\.json$/i.test(x));
    if (old !== undefined) throw oldTarget(old, pos.find((x) => /\.json$/i.test(x)) ?? "doc.json", "kumu-docs apply");
    if (pos.length > 1) throw new KumuError(`apply が受ける位置引数は doc.json だけ（${pos.join(" ")}）`);
    const file = mdPath(0), d = load(file);
    const did = requireRemoteFileId(file, readJson(file, nodeFs()), "文書", `kumu-docs new <Drive のフォルダ> <YYYYMMDD_名前> ${file}`);
    return say(JSON.stringify(await build(did, d, { copyright: copyright(a), force: a.bools.has("--force"), client }))), 0;
  }
  if (cmd === "new" && (pos.length === 2 || pos.length === 3)) {
    const file = mdPath(2);
    if (!/\.json$/i.test(file)) throw new KumuError(`new の入力は .json のファイルにする: ${file}`);
    const d = load(file);
    refuseNew(file, readJson(file, nodeFs()), `kumu-docs apply ${file}`); // remote は文書の IR に入れないので、確かめた doc.json から読む
    needBrand(copyright(a)); // 作る前に止める（build でも止まる）
    needTheme(a, d);
    const did = await newDoc(pos[0]!, pos[1]!, client);
    try {
      say(JSON.stringify(await build(did, d, { copyright: copyright(a), force: true, client }))); // 作ったばかりなので、画面での修正もコメントもない
    } catch (e) {
      await trash(did, client); // 組めなかった文書を残さない。直してから new をやり直す
      process.stderr.write(`組めなかったので、作った文書 ${did} をゴミ箱に移した\n`);
      throw e;
    }
    writeRemoteFileId(file, did);
    return 0;
  }
  process.stderr.write(USAGE + "\n");
  return 2;
}
