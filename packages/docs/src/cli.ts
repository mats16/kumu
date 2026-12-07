#!/usr/bin/env bun
// kumu-docs の CLI。doc.md（markdown）を Google Docs に組み、組んだ文書を確かめる。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";
import { roundHalfEven } from "@kumu/core/py";
import { ApiError, DOCS, fileId, GoogleClient, needBrand, tempDir, trash } from "@kumu/google";
import { version } from "../package.json";
import { compareSkeleton, conform, fidelity, skeleton, textOf } from "./check.ts";
import type { Doc } from "./doc.ts";
import { build, builtFonts, exportDoc, newDoc } from "./google.ts";
import { lintDoc, RULES, type Diagnostic } from "./lint.ts";
import { fromMd, omitMeta, readMd, type MdOptions } from "./md.ts";
import { API_VERSION, DEFAULT_NOTE, readDocTheme, STANDARD, themeIndex } from "./theme.ts";

export const USAGE = `usage: kumu-docs <コマンド> [引数]
  kumu-docs --version
  kumu-docs --help
  手元（Google を呼ばない）:
    themes                                    テーマの名前と説明（--theme-file で渡したものと standard）
    init <テンプレートの doc.md>               テンプレートを写して ./doc.md を作る（name を仮にし、template を足す）
    lint <doc.json>                           documents.get の JSON を点検する。要修正があれば 1 で終わる
  Google（トークンは GOOGLE_OAUTH_ACCESS_TOKEN か、GOOGLE_APPLICATION_CREDENTIALS・gcloud の ADC）:
    new <Drive のフォルダ> <YYYYMMDD_名前> [doc.md]   空の Google Doc を作って組む。URL を出す
    build <文書> [doc.md] [--force]                   組み直す（本文をすべて入れ替える。URL は変わらない）。前に組んだあとに画面で
                                                      直されているか、未解決のコメントがあれば止まる。直しを doc.md に入れてから --force で組み直す
    check <文書> [doc.md] [--template <doc.md>] [--out <フォルダ>]
                                                      JSON・テキスト・lint・PDF（pdftoppm があればページの画像も）、doc.md と組んだ文書の照合、
                                                      テンプレートとの照合、元の文書との骨組みの比較。要修正があれば 1 で終わる
    export <文書> <出力.docx か .pdf>                 Word か PDF で書き出す（相手が Word を求めたときだけ）
  終了コード: 0 = 成功、1 = 点検（check・lint）で要修正が出た、2 = 動かせなかった（引数・ファイル・Google の誤り）
  doc.md を省くと ./doc.md。組むときの値（括弧の環境変数でも渡せる。引数が勝つ。何度でも渡せるものは、環境変数ではパスの区切り（: か ;）で並べる）:
    --copyright <文>     フッターの著作権表示（KUMU_COPYRIGHT）
    --theme-file <パス>  テーマのファイル（何度でも。ファイルの名前がテーマの名前。KUMU_DOCS_THEME_FILE）
    --default-theme <名前>  doc.md に theme: がないときのテーマ（KUMU_DOCS_DEFAULT_THEME）
    --assets <フォルダ>  doc.md のフォルダにない画像を探すフォルダ（何度でも。KUMU_ASSETS）
    --logo <URL かパス>  表紙のロゴ（KUMU_DOCS_LOGO）
    --lang <言語>        図表の題と出典の言語（既定 ja。KUMU_DOCS_LANG）`;

type Args = { pos: string[]; flags: Map<string, string[]>; bools: Set<string> };
// テーマのファイルはスライドと形が違うので、文書だけの値は KUMU_DOCS_ にする
const ENV: Record<string, string> = { "--copyright": "KUMU_COPYRIGHT", "--theme-file": "KUMU_DOCS_THEME_FILE", "--default-theme": "KUMU_DOCS_DEFAULT_THEME",
  "--assets": "KUMU_ASSETS", "--logo": "KUMU_DOCS_LOGO", "--lang": "KUMU_DOCS_LANG" };
const MANY = new Set(["--theme-file", "--assets"]);
const BOOLS = new Set(["--force", "--version"]);
const VALUES = new Set(["--copyright", "--theme-file", "--default-theme", "--assets", "--logo", "--lang", "--template", "--out"]);
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
function parse(argv: string[]): Args {
  const a: Args = { pos: [], flags: new Map(), bools: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]!;
    if (BOOLS.has(x)) a.bools.add(x);
    else if (x.startsWith("--")) {
      // 書き損じを黙って捨てると、渡したつもりの値なしで組むため止める
      if (!VALUES.has(x)) throw new KumuError(`知らないオプション: ${x}（文書で使えるもの: ${[...VALUES, ...BOOLS].join("・")}）`);
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new KumuError(`${x} の値がない`);
      a.flags.set(x, [...(a.flags.get(x) ?? []), v]);
    } else a.pos.push(x);
  }
  for (const [k, e] of Object.entries(ENV)) { // 引数で渡していない値を環境変数から埋める（slides/src/cli.ts も同じ）
    const v = process.env[e];
    if (v && !a.flags.has(k)) a.flags.set(k, MANY.has(k) ? v.split(delimiter).filter(Boolean) : [v]);
  }
  return a;
}
const one = (a: Args, k: string) => a.flags.get(k)?.at(-1);
const mdOpts = (a: Args): MdOptions => ({ themeFiles: a.flags.get("--theme-file") ?? [], defaultTheme: one(a, "--default-theme"), assetsDirs: a.flags.get("--assets") ?? [], logo: one(a, "--logo"), lang: one(a, "--lang") });
const copyright = (a: Args) => one(a, "--copyright") ?? "";
const say = (s: string) => process.stdout.write(s + "\n");
const warn = (d: Doc) => d.warnings.forEach((w) => process.stderr.write(`警告: ${w}\n`));

/** テーマの名前と説明を 1 行ずつ出す。書けない値のあるファイルは、その行に誤りを出して続ける（ほかのテーマを選べるように）。 */
function themes(a: Args): void {
  const files = themeIndex(a.flags.get("--theme-file") ?? []), dflt = one(a, "--default-theme") ?? STANDARD;
  for (const name of new Set([STANDARD, ...Object.keys(files).sort()])) {
    let note: string | undefined;
    try {
      note = files[name] ? readDocTheme(files[name]).description : undefined;
    } catch (e) {
      note = `（使えない: ${(e as Error).message}）`;
    }
    say(`${name}${name === dflt ? "（既定）" : ""}\t${note || (name === STANDARD ? DEFAULT_NOTE : `（説明がない。${name}.json の description に書く）`)}`);
  }
}

/** standard のほかにテーマがあるのに doc.md の先頭に theme: がなければ、一覧を出して止める（選ぶものがあるときだけ）。 */
function needTheme(a: Args, d: Doc): void {
  if (d.meta.theme || one(a, "--default-theme") || !Object.keys(themeIndex(a.flags.get("--theme-file") ?? [])).some((n) => n !== STANDARD)) return;
  themes(a);
  throw new KumuError(`テーマを選んでから組む。上の description と、資料の種類・聞き手を突き合わせて、doc.md の先頭に theme: <名前> を書く（既定のままなら theme: ${STANDARD}）`);
}

/** テンプレートの doc.md を写して ./doc.md にする。頭の name は仮にし、template を足し、テンプレートだけの項目（source・skeleton_ok）を外す。 */
function init(path: string): void {
  if (existsSync("doc.md")) throw new KumuError("doc.md がもうある。消してから");
  const { head: front, body } = readMd(path);
  if (front === null) throw new KumuError(`${path} の先頭に --- で挟んだ頭がない`);
  const name = basename(dirname(resolve(path)));
  const head = omitMeta(front, ["name", "source", "skeleton_ok", "template"]);
  writeFileSync("doc.md", `---\nname: <資料名>\ntemplate: ${name}\n${head}\n---\n${body}`);
  say("doc.md を作った。name: を直し、本文の [ ] の札と > <担当: …> の注記を中身に置き換える");
}

/** 指摘を、決まりごとに 6 件まで出す。戻り: 要修正の数。 */
function show(ds: Diagnostic[]): number {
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

function lint(a: Args, doc: any, md: Doc | null, font = FONT, mono = MONO_DEFAULT): number {
  const r = lintDoc(doc, { template: !!(md && (md.meta.template || md.meta.source)), font, mono, themePages: themePages(a) });
  say("== 見出しと段落の 1 文目。見出しだけで話が通るか、1 文目を順に読んで要約になるか ==");
  say(r.outline.join("\n") || "（見出しも本文もない）");
  say(`\n== 本文の字数: ${r.bodyChars} 字（見出し・表・図表の題・出典・引用を除く）、1 行 約 ${roundHalfEven(r.perLine)} 字 ==`);
  return show(r.diagnostics);
}

/** kumu が文書として組むファイルか（doc.md の頭の apiVersion が docs/v1）。 */
export const isDoc = (path: string) => readMd(path).meta.apiVersion === API_VERSION;

const has = (cmd: string) => spawnSync(cmd, ["-v"], { stdio: "ignore" }).error === undefined;

/** doc.md と比べる（doc.md と組んだ文書の照合、テンプレートとの照合、元の文書との骨組みの比較）。戻り: 要修正があるか。 */
async function sourceChecks(a: Args, doc: any, d: Doc | null, client: GoogleClient): Promise<boolean> {
  if (!d) {
    say("\n== 要確認（照合）: doc.md が見つからないので、doc.md とテンプレートとの照合をしなかった。資料の doc.md を渡すか、そのフォルダで動かす ==");
    return false;
  }
  if (!doc.title.includes(d.name.split("｜")[0])) {
    say(`\n（doc.md の name「${d.name}」が文書の名前「${doc.title}」にないので、照合をしなかった。資料の doc.md を渡しているか）`);
    return false;
  }
  const diff = fidelity(d, doc);
  say(`\n== 要修正（doc.md と組んだ文書の差。- が doc.md、+ が組んだ文書）: ${diff.filter((x) => "+-".includes(x[0]!)).length} ==`);
  if (diff.length) say(diff.slice(0, 60).join("\n") + (diff.length > 60 ? "\n…" : ""));
  let hard = diff.length > 0;
  if (d.meta.template) {
    const tpl = one(a, "--template");
    if (!tpl) say(`\n== 要確認（テンプレートとの照合）: テンプレート ${d.meta.template} の doc.md を --template で渡していないので、照合をしなかった ==`);
    else {
      const [h, soft] = conform(d, fromMd(tpl, { ...mdOpts(a), applyTheme: false }));
      say([`\n== 要修正（テンプレート ${d.meta.template} との照合）: ${h.length} ==`, ...h].join("\n"));
      say([`\n== 要確認（テンプレートとの照合）: ${soft.length} ==`, ...soft].join("\n"));
      hard ||= h.length > 0;
    }
  }
  if (d.meta.source) { // 頭の skeleton_ok: に「<組んだ文書の節の名前>: <理由>」と書いた節の違いは、認めたものとして数だけ出す
    const ok = new Set(((d.meta.skeleton_ok as string[] | undefined) || []).map((x) => x.split(": ")[0]));
    const all = compareSkeleton(skeleton(await client.request("GET", `${DOCS}/${fileId(d.meta.source as string)}`), d.theme), skeleton(doc, d.theme));
    const left = all.filter((x) => !ok.has(/組んだ文書「(.*?)」/.exec(x)![1]!));
    say([`\n== 要確認（元の文書との骨組みの違い。${d.meta.source}）: ${left.length}（skeleton_ok: で認めた違い ${all.length - left.length}）==`, ...left].join("\n"));
  }
  return hard;
}

async function check(a: Args, src: string, mdPath: string, client: GoogleClient): Promise<number> {
  const did = fileId(src);
  const doc = await client.request("GET", `${DOCS}/${did}`);
  const out = one(a, "--out") ?? join(tempDir(), `docs_${did.slice(0, 8)}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "doc.json"), JSON.stringify(doc));
  writeFileSync(join(out, "text.md"), textOf(doc));
  say(doc.title + "\n");
  const md = existsSync(mdPath) ? fromMd(mdPath, mdOpts(a)) : null;
  const [font, mono] = await builtFonts(did, [FONT, MONO_DEFAULT], client); // 書体は組んだときのもの（doc.md のテーマではない）
  let hard = lint(a, doc, md, font, mono) > 0;
  for (const f of readdirSync(out)) if (/^p-\d+\.png$/.test(f)) rmSync(join(out, f));
  writeFileSync(join(out, "doc.pdf"), await exportDoc(did, "pdf", client));
  let pages = 0;
  if (has("pdftoppm")) { // Google が描いたページ（A4 で 910 × 1286）
    spawnSync("pdftoppm", ["-png", "-r", "110", join(out, "doc.pdf"), join(out, "p")], { stdio: "inherit" });
    pages = readdirSync(out).filter((f) => /^p-\d+\.png$/.test(f)).length;
    const fonts = spawnSync("pdffonts", [join(out, "doc.pdf")], { encoding: "utf8" }).stdout?.split("\n").slice(2).filter(Boolean) ?? [];
    say(`\nPDF の書体: ${[...new Set(fonts.map((x) => x.split(/\s+/)[0]!.replace(/^[A-Z]{6}\+/, "").split("-")[0]))].sort().join(", ")}（箇条書きの記号と番号は Arial になる。API で変えられない）`);
  } else say("\n（pdftoppm がないので、ページの画像を作らなかった。poppler を入れるか、doc.pdf を開いて見る）");
  hard = (await sourceChecks(a, doc, md, client)) || hard;
  say(`\nテキスト: ${join(out, "text.md")}\n画像: ${join(out, "p-N.png")}（${pages} ページ）\nPDF: ${join(out, "doc.pdf")}\nJSON: ${join(out, "doc.json")}`);
  if (hard) process.stderr.write("要修正が残っている（上の出力を直す）\n");
  return hard ? 1 : 0;
}

export async function main(argv: string[], client: GoogleClient = new GoogleClient()): Promise<number> {
  if (["--help", "-h", "help"].includes(argv[0]!)) return say(USAGE), 0;
  const a = parse(argv);
  const [cmd, ...pos] = a.pos;
  if (a.bools.has("--version")) return say(version), 0;
  const mdPath = (i: number) => resolve(pos[i] ?? "doc.md");
  const load = (p: string) => {
    if (!existsSync(p)) throw new KumuError(`${p} がない。資料の doc.md を渡すか、そのフォルダで動かす（テンプレートから書き始めるなら kumu-docs init <テンプレートの doc.md>）`);
    const d = fromMd(p, mdOpts(a));
    warn(d);
    return d;
  };
  if (cmd === "themes" && !pos.length) return themes(a), 0;
  if (cmd === "init" && pos.length === 1) return init(pos[0]!), 0;
  if (cmd === "lint" && pos.length === 1) return lint(a, JSON.parse(readFileSync(pos[0]!, "utf8")), null) ? 1 : 0;
  if (cmd === "export" && pos.length === 2) {
    const kind = pos[1]!.endsWith(".docx") ? "docx" : pos[1]!.endsWith(".pdf") ? "pdf" : null;
    if (!kind) throw new KumuError(`書き出す先は .docx か .pdf: ${pos[1]}`);
    writeFileSync(pos[1]!, await exportDoc(fileId(pos[0]!), kind, client));
    return say(pos[1]!), 0;
  }
  if (cmd === "check" && (pos.length === 1 || pos.length === 2)) return check(a, pos[0]!, mdPath(1), client);
  if (cmd === "build" && (pos.length === 1 || pos.length === 2)) {
    return say(JSON.stringify(await build(fileId(pos[0]!), load(mdPath(1)), { copyright: copyright(a), force: a.bools.has("--force"), client }))), 0;
  }
  if (cmd === "new" && (pos.length === 2 || pos.length === 3)) {
    const d = load(mdPath(2));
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
    return 0;
  }
  process.stderr.write(USAGE + "\n");
  return 2;
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname)
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e); // API のエラーは、状態コード・URL・本文だけ
    process.exit(2); // 1 は点検で要修正が出たときだけ
  });
