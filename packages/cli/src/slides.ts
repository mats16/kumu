#!/usr/bin/env node
// kumu の CLI。JSON のページを解いて、手元に描く（SVG・WebP・index.html）か、Google Slides に組む。
import { applySettings, resolveSettings } from "./config.ts";
import { fontsCacheDir, writeFileAtomic } from "@kumu/core/home";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { version } from "../package.json";
import { composerModulePath } from "./composer-input.ts";
import { doctorLines, runDoctor } from "./doctor.ts";
import { slidesLive } from "./live/server/slides.ts";
import { pollLiveFeedback } from "./live-feedback.ts";
import { servePreview, type PreviewStartOptions } from "./live/server/preview.ts";
import { installSkills } from "./skills.ts";
import { update } from "./update.ts";
import { applyManifestVariant, evaluateVariants, inspectTarget, parseCandidates, resolveTargetSpec, writeVariantOutput } from "./variants.ts";
import { KumuError } from "@kumu/core/errors";
import type { SceneDeck } from "@kumu/core/scene";
import { loadDeck, prepareDeck, presentationOf, type Loaded } from "@kumu/slides-google/engine";
import { compileToSceneDetailed, type LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { inputFile, readJson } from "@kumu/core/fs";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { resolveComposer, type Composer } from "@kumu/slides-core/composer";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ApiError, GoogleClient, SLIDES } from "@kumu/google";
import { fileId } from "@kumu/core/remote";
import { build, checkIcons, cmdPlan, pagesOf, pickPages, resolveBuild, PLAN_FIELDS } from "@kumu/slides-google/google/build";
import { oldTarget, refuseNew, requireRemoteFileId, writeRemoteFileId } from "./remote.ts";
import { DECK_FIELDS } from "@kumu/slides-google/google/notes";
import { inspect } from "@kumu/slides-google/google/pages";
import { thumbnails } from "@kumu/slides-google/google/thumbs";
import { compare, googleReference, readReference } from "@kumu/slides-google/compare";
import { deckFonts as fontsFor, imageResolver } from "@kumu/slides-render/html";
import { fixLines, htmlLoaded, loadedViewerInput } from "@kumu/slides-google/html-deck";
import { createDeck } from "@kumu/slides-google/create";
import { renderChanged, renderImages, SIZES, type FontFile, type Size } from "@kumu/slides-render/raster";
import { lint, lintLedgerFile, locate, sourcePageMap, suppressDiagnostics, type Diagnostic, type SuppressedDiagnostic } from "@kumu/slides-google/lint";
import { refsDump } from "@kumu/core/refs-dump";
import { refsSearch } from "@kumu/core/refs-search";
import { refsMerge } from "@kumu/core/refs-merge";
import { isRefsFile, refsSchema, validateReferences, type ReferenceScope } from "@kumu/core/references";
import { sameLink } from "@kumu/core/reference-lint";
import { attachOrigins, getOrigin } from "@kumu/core/origin";
import { readFont } from "@kumu/core/font";
import { specFiles } from "@kumu/slides-core/spec/files";
import { resolveReferences, type ReferenceContext } from "@kumu/slides-core/spec/references";
import { checkThemeSelection, nearKey, specBrief, specSchema } from "@kumu/slides-core/spec/schema";
import type { Presentation } from "@kumu/slides-google/google/decode";
import { deckTheme, isBlank, loadTheme, themePages, resolveDeckTheme, themeSelection, type Dict } from "@kumu/slides-core/theme";

export const USAGE = `usage: kumu <コマンド> [引数]
  kumu --version                         版（リリースのタグと npm の版と同じ）
  kumu --help・kumu <コマンド> --help     使い方（コマンドを付けると、そのコマンドの行と、受け取る組むときの値）
  導入・診断・更新:
    skills [--agent <名前>] [--scope user|project] [--out <フォルダ>] [--dry-run]
                                                 AI エージェント（claude・codex・cursor・copilot・gemini・agents・all）へ kumu のスキルを配置する。
                                                 --agent 省略時は環境にあるエージェントを自動検出する（既定は user スコープ。project はカレントディレクトリ配下）。
                                                 任意のフォルダに出すときは --out（--agent・--scope と併用不可）。--dry-run は書かずに予定だけ返す
    doctor [--brief] [--online] [--execute-composer] [--composer <名前|パス>] [--theme-dir <フォルダ>]
                                                 実行環境・スキル配置・書体キャッシュ・Google 認証・composer・テーマ・外部ツール（npx・poppler・Chrome）を診断する。
                                                 既定はオフラインの JSON。--brief は 1 項目 1 行、--online は最新版と Google トークン更新も確認する。
                                                 custom composer は既定ではパスと依存の版だけ調べる。--execute-composer はモジュールのコードを実行して読み込みも検証する。error があれば 1 で終わる
    update                                   入れた経路で最新の正式な版にする（単体バイナリは GitHub Releases から取って SHA256SUMS で確かめて置き換える。
                                                 npm・bun・uv・pipx・venv の pip はそのコマンドを動かす。npx・bunx・uvx・プロジェクトの依存では、直し方を示して止める）
  手元（Google を呼ばない）:
    schema [--brief] [--composer <名前|パス>]     JSON のページの書く形（JSON Schema か早見表）。--composer の部品と足したキーも入れる
    pages <deck.json> [--brief]               ページの一覧（lint・render の page と同じ番号・type・deck.json の実ディレクトリを基準とするファイル・kicker・num・title・lead・takeaway）。
                                                 入れ子のデッキも展開する。相対にできないファイルは絶対パス。--brief は 1 ページ 1 行の表（番号・type・ファイル・kicker か num・title）
    lint <deck.json> [--presentation <デッキ>] [--pages 3,5] [--brief] [--external] [--no-suppress]   JSON・配置の点検と組むときの警告（規則は kumu-slides スキルの references/lint.md）。--presentation は保存したデッキに
                                                 Google 固有の点検も足す。--pages は点検をデッキ全体で行い、出すのを選んだページとデッキ全体の指摘に絞る。
                                                 --brief は 1 件 1 行（ページ・severity・rule・where・message）で出す。出した中に要修正（error）があれば 1 で終わる。
                                                 --external は社外向けとして点検する。省略時は社内向け。環境変数・config.json・deck.json では指定しない。
                                                 --no-suppress は deck.json・ページの suppress を無視して全件出す。
                                                 台帳のファイル（apiVersion: refs/v1。形は kumu-refs スキル）を渡すと、資料がなくても台帳だけを検証し、どのページも使っていない事実も含めて
                                                 事実と出典だけで決まる ref/* の規則を事実ごとに出す（where は <ファイル>.facts.<ID>）
    refs-dump <deck.json|doc.json|台帳> [--pages 3,5]  出典の照合に読む Markdown。事実（claim・category・verifiedAt・basis の refs・quotes・note・紐付けたページ）、出典（台帳の値・それを basis.refs に持つ事実・
                                                 その事実のページ）、ページ（書いた JSON。authorNotes・speakerNotes も入る。doc.json なら節の本文）を並べる。lint は事実と出典だけで決まる ref/* の規則。
                                                 書体の取得・図の描画・Google の呼び出しはしない。doc.json はローカル画像の存在も点検する（追加探索先の指定は kumu-docs help refs-dump）。
                                                 出典が事実を裏づけるかは判定しない。台帳だけを渡すとページの欄を出さない。
                                                 --pages は出すページと、そこから届く事実・出典に絞る（deck.json だけ）
    refs-merge <台帳>… --out <refs.json>       台帳（refs/v1）を 1 つにまとめて書く。同じ ID で中身も同じなら 1 つにし、違えば止める（何も書かない）。相対パスの location は出力先から
                                                 同じファイルを指すように書き直す。--out は入力のどれかと同じでよい（すべての検査が通ってから一度に書く）。同じ文書の別 ID は警告する
    refs-search <語> <フォルダ|台帳>…           前に使った出典と事実を、フォルダの下の台帳（apiVersion: refs/v1 のファイル）から探す Markdown。
                                                 語は空白で区切ったすべてを含むもの（大文字小文字・全角半角は区別しない）。同じ scheme://… 形式の URL（Google の文書はファイルの ID）と同じ手元のファイル（絶対パス・~/・file://、台帳のフォルダから在る相対パス）の出典を 1 行にまとめ、それ以外の場所は同じ台帳内だけでまとめる。
                                                 checkedAt の新しい順に並べ、書いた台帳と ID を付ける。ページや文書の本文は探さない（本文は grep）。. で始まるフォルダと node_modules は読まない。
                                                 読めない台帳は飛ばして末尾に出す。見つからなくても 0 で終わる
    requests <deck.json>                      Google Slides の batchUpdate の要求
    render <deck.json> [--size large|medium|small] [--pages 3,5] (--out <フォルダ> [--changed] | --base64)
                                                 --out は画像を書き、{rendered, unchanged, removed}（絶対パス）を返す。--changed は、前に --out に描いたときから
                                                 変わったページだけを描く（unchanged・removed は --changed のときだけ埋まる。印は <out>/.kumu-render.json。
                                                 --out の render が書く。ページが減って余った画像は、kumu が描いたものだけを消す）。
                                                 --base64 はファイルを書かず、[{page, mimeType, data}] を返す（画像を MCP・SDK のツールで返す経路だけ）
    html <deck.json> --out <フォルダ>         JSON・JS・書体を埋め込んだ index.html を 1 つ書く
    variants <deck.json> ([--target <場所>] [--candidates <JSON|->] --out <フォルダ> | --apply <manifest.json> --variant <ID>)
                                                 要素やページの複数案を並べて比べる単一 HTML と manifest.json を --out に書く（--candidates 省略時は組み込み変換で最大 3 案を生成、- は標準入力）。
                                                 --apply と --variant で選んだ案（original で元に戻す）を元の JSON に安全に書き戻す
    live [deck.json] [--port 8080] [--no-open] [--feedback]   スライドの編集画面をブラウザーで開く（--no-open は URL を出すだけ）。JSON が変わったら描き直し、
                                                 左のページの一覧と中央のページで要素を選び、案の比較・ソースへの反映・Agent への指示ができる。
                                                 スライドショーはウィンドウ内で開始し、横のメニューから全画面で開始できる。canvas.json を渡すと Canvas の live になり、画面のチャット欄から指示を送る。
                                                 ファイルを省くと今のフォルダの deck（slides/v1）か canvas（canvas/v1）を開き、複数あればブラウザーで選ぶ。
                                                 --feedback は、画面の指示の欄（Agent に送信・コメント・手書き）と、live-poll での受け取りを有効にする（AI の Agent が起動するとき付ける）。
                                                 終わらないコマンドなのでバックグラウンドで起動し、標準出力の JSON の next（次に打つ live-poll）に従う
    live-poll <URL> (--out <フォルダ> | --ack <指示ID> [--out <フォルダ>])   ブラウザーの指示を最大 50 秒待ち、注釈画像と JSON を保存して返す（kind は slides か canvas）。--ack は処理完了を伝える。--out は次の受信にも使う。結果の next に次のコマンドがある
  Google（トークンは GOOGLE_OAUTH_ACCESS_TOKEN か、GOOGLE_APPLICATION_CREDENTIALS・gcloud の ADC）:
    new <Drive のフォルダ> <YYYYMMDD_名前> <deck.json>                  白紙のデッキを作り、deck.json のテーマで組む。作ったデッキの ID を deck.json の remote.google.fileId に書き込む
                                                 （remote.google がもうあれば、作らずに止める）
    plan <deck.json> [--pages 3,5]                                     Google Slides に書き込まず、apply の変更予定と対象デッキの題・URL を出す。--pages なら選んだページのファイルと題も出す
    apply <deck.json> [--pages 3,5] [--force]                          deck.json の remote.google.fileId が指す Google Slides のデッキに、実行時の差分を反映する
                                                 --pages はページ番号（kumu pages と同じ）で指定する。選んだページの spotlight やリンク元も組み直すことがある
                                                 画面での修正・未解決コメントがあれば止まる。--force はこの確認を省き、全体に実行すると全ページを置き換える
    thumbnails <デッキ> [--size …] [--pages 3,5] [--lossless] (--out <フォルダ> | --base64)
                                                 --out は画像を書き、絶対パスの並びを返す
    compare <deck.json> (--presentation <デッキ> [--size …] | --google <フォルダ>) [--pages 3,5] [--tolerance 0.0025] [--browser <Chrome>] [--text] --out <フォルダ>
                                                 Google の画像の幅・高さで手元を描いて比べる。--presentation は Google の画像と形を <out>/google/<size> に保存し、
                                                 デッキのリビジョンが同じなら次から取り直さない。--google は保存したもの（thumbnails --out の
                                                 p-NN.png・webp と presentation.json）を読む（Google を呼ばない）。--text は文字を行の単位（改行・位置・字の比）で比べ、
                                                 文字の外の画素の割合も出す（large だけ）。pixels.gslides は Google ↔ resvg。--browser は
                                                 Chrome ↔ resvg（pixels.browser）と Chrome ↔ engine の字幅差（drift、pt）を追加する
    inspect <デッキ> --out <フォルダ>                                   既存のデッキを読み出す（presentation.json・画像・ページの画像）。テーマを書く材料。
                                                 ページの文や画像も書くので、書いたフォルダを共有しない
  組むときの値（lint・requests・render・html・variants・live・new・plan・apply・compare が受ける。schema は --composer、doctor は --composer・--theme-dir。
  探索先の追加は括弧の環境変数で渡せる。それ以外は環境変数か $KUMU_HOME/config.json（既定 ~/.kumu/config.json）でも渡せる。引数 > 環境変数 > 設定ファイル > 既定値。使わない値はコマンドを止めない。何度でも渡せるものは、環境変数ではパスの区切り（: か ;）で並べる）:
    --copyright <文>   全ページの左下の著作権表示（KUMU_COPYRIGHT）
    --company <名前>   表紙の左下の社名（KUMU_COMPANY）
    --theme-dir <フォルダ>  テーマ名の追加探索先（引数 → KUMU_THEME_DIR → $KUMU_HOME/theme → 組み込みの順。指定時はカレントディレクトリ基準。何度でも。KUMU_THEME_DIR）
    --assets <フォルダ>  asset() の追加探索先（引数 → KUMU_ASSETS → $KUMU_HOME/assets の順。指定時は deck.json のフォルダ基準。何度でも。KUMU_ASSETS）
    --composer <名前|パス>   組み方（composer。KUMU_COMPOSER）。組み込みの名前（default・sharp）か、defineComposer で作った composer を export default するモジュール（型付きの .ts をそのまま渡せる。.mjs・.js も）。
                           書かなければ default。Google のデッキに名前を残し、違う composer で組み直すときは --force で全ページを組む（skills/kumu-slides-composers/references/api.md）
  文書: apiVersion: docs/v1 の doc.json を渡すと文書のコマンドとして動く。kumu schema docs で書く形、kumu-docs --help でコマンド一覧
  台帳: apiVersion: refs/v1 の出典と事実の台帳（kumu-refs スキル）。kumu schema refs で書く形。lint・refs-dump・refs-merge・refs-search が受ける
  Canvas: apiVersion: canvas/v1 の canvas.json を渡すと Canvas のコマンドとして動く。live の --feedback は、画面から AI の Agent への指示を受け付ける（チャット欄を出す）。kumu live canvas.json --help でコマンド一覧
  終了コード: 0 = 成功、1 = 点検（lint・doctor・文書の check・lint）で要修正が出た、2 = 動かせなかった（引数・ファイル・書体・Google の誤り）`;

const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

type Args = { pos: string[]; flags: Map<string, string[]>; bools: Set<string>; composer?: string | Composer };
const BOOLS = new Set(["--brief", "--base64", "--changed", "--lossless", "--force", "--text", "--no-open", "--feedback", "--external", "--dry-run", "--online", "--execute-composer", "--no-suppress"]);
const VALUES = new Set(["--presentation", "--size", "--pages", "--out", "--port", "--google", "--tolerance", "--browser",
  "--target", "--candidates", "--apply", "--variant", "--ack",
  "--copyright", "--company", "--theme-dir", "--assets", "--composer", "--agent", "--scope"]);
const COMPILE = ["--copyright", "--company", "--theme-dir", "--assets", "--composer"];
/** コマンドごとに受け取るオプション（USAGE のコマンドの行と、組むときの値の節。cli-args.test.ts で照らす）。 */
export const COMMANDS: Readonly<Record<string, readonly string[]>> = {
  skills: ["--agent", "--scope", "--out", "--dry-run"],
  doctor: ["--brief", "--online", "--execute-composer", "--composer", "--theme-dir"],
  schema: ["--brief", "--composer"],
  pages: ["--brief"],
  lint: ["--presentation", "--pages", "--brief", "--external", "--no-suppress", ...COMPILE],
  "refs-dump": ["--pages"],
  "refs-merge": ["--out"],
  "refs-search": [],
  requests: COMPILE,
  render: ["--size", "--pages", "--out", "--changed", "--base64", ...COMPILE],
  html: ["--out", ...COMPILE],
  variants: ["--target", "--candidates", "--out", "--apply", "--variant", ...COMPILE],
  live: ["--port", "--no-open", "--feedback", ...COMPILE],
  "live-poll": ["--out", "--ack"],
  new: COMPILE,
  plan: ["--pages", ...COMPILE],
  apply: ["--pages", "--force", ...COMPILE],
  thumbnails: ["--size", "--pages", "--lossless", "--out", "--base64"],
  compare: ["--presentation", "--google", "--size", "--pages", "--tolerance", "--browser", "--text", "--out", ...COMPILE],
  inspect: ["--out"],
  update: [],
};
const HELP = ["--help", "-h", "help"];

/** argv だけを読む。環境変数は、コマンドのオプションを確かめた後に設定を埋める（使わないコマンドを止めないように）。 */
export function parse(argv: string[]): Args {
  const a: Args = { pos: [], flags: new Map(), bools: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]!;
    if (BOOLS.has(x)) a.bools.add(x);
    else if (x.startsWith("--")) {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new KumuError(`${x} の値がない`);
      a.flags.set(x, [...(a.flags.get(x) ?? []), v]);
    } else a.pos.push(x);
  }
  return a;
}

/** USAGE からコマンドの行（と続く説明の行）だけを抜く。 */
export function usageOf(cmd: string): string {
  const lines = USAGE.split("\n"), i = lines.findIndex((l) => l.startsWith(`    ${cmd} `));
  let j = i + 1;
  while (j < lines.length && /^ {5,}/.test(lines[j]!)) j++;
  return lines.slice(i, j).join("\n");
}

/** kumu <コマンド> --help。組むときの値を受けるコマンドには、その節も付ける。 */
function helpOf(cmd: string): string {
  const compile = USAGE.slice(USAGE.indexOf("  組むときの値"), USAGE.indexOf("  文書:"))
    .split(/\n(?=    --)/).filter((block, i) => i === 0 || COMMANDS[cmd]!.includes(block.match(/^    (--[a-z-]+)/)![1]!)).join("\n");
  return `usage: kumu ${usageOf(cmd).trimStart()}${COMMANDS[cmd]!.some((k) => COMPILE.includes(k)) ? `\n${compile.trimEnd()}` : ""}`;
}

function unknownCommand(cmd: string): KumuError {
  if (cmd === "build") return new KumuError("kumu build は kumu apply に変わった。引数はそのままで、コマンド名だけを apply に変える");
  if (cmd === "check" || cmd === "init") return new KumuError(`${cmd} は文書のコマンド。頭に apiVersion: docs/v1 と書いた doc.json を渡す（kumu ${cmd === "check" ? "check <文書> doc.json" : "init <テンプレートの doc.json>"}）`);
  const near = cmd === "serve" ? "live" : nearKey(cmd, Object.keys(COMMANDS));
  return new KumuError(`知らないコマンド: ${cmd}${near ? `（${near} のことなら、そう書く）` : ""}。使えるもの: ${Object.keys(COMMANDS).join("・")}（kumu --help）`);
}

/** コマンドが受け取らないオプションで止める（書き損じや、別のコマンドのオプションを渡したつもりのまま組まないように）。docs に渡した後は呼ばない（文書のオプションは docs が確かめる）。 */
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
function checkFlags(a: Args, cmd: string): void {
  const mine = COMMANDS[cmd]!;
  for (const k of [...a.flags.keys(), ...a.bools]) {
    // shortcut: 文書の CLI が --theme-file のままのため専用案内を出している. kumu-docs を --theme-dir にそろえたときに外す
    if (k === "--theme-file") throw new KumuError("スライドは --theme-dir にフォルダを渡す。1 ファイルだけなら deck.json の theme_file にパスを書く（--theme-file は文書 kumu-docs のオプション）");
    if (mine.includes(k)) continue;
    const owners = Object.keys(COMMANDS).filter((c) => COMMANDS[c]!.includes(k));
    if (owners.length) throw new KumuError(`${k} は ${owners.join("・")} のオプション（${cmd} では使えない）。${cmd} で使えるものは kumu ${cmd} --help で出る`);
    const near = nearKey(k, [...mine]) ?? nearKey(k, [...OPTIONS]);
    throw new KumuError(`知らないオプション: ${k}${near ? `（${near} のことなら、そう書く）` : ""}。${cmd} で使えるものは kumu ${cmd} --help で出る`);
  }
  if (cmd === "compare" && a.flags.has("--google") && a.flags.has("--size")) throw new KumuError("--google と --size は一緒に書けない。保存画像の幅・高さで比べるので、必要な大きさの画像があるフォルダを --google に渡す（--size は --presentation と使う）");
  if (cmd === "variants") {
    const hasOut = a.flags.has("--out"), hasApply = a.flags.has("--apply"), hasVar = a.flags.has("--variant");
    if (hasOut && one(a, "--out") === "") throw new KumuError("--out は空にできない。書き出すフォルダを --out <フォルダ> で渡す");
    if (hasOut && hasApply) throw new KumuError("variants には --out（比較 HTML の生成）と --apply（選択案の反映）のどちらか 1 つを渡す");
    if (!hasOut && !hasApply) throw new KumuError("variants は比較 HTML を書き出す --out <フォルダ> か、案を反映する --apply <manifest.json> --variant <ID> のどちらか 1 つを渡す");
    if (hasApply && !hasVar) throw new KumuError("--apply には反映する案を --variant <ID> で渡す（元に戻すなら --variant original）");
    if (hasApply && (a.flags.has("--target") || a.flags.has("--candidates"))) throw new KumuError("--apply と --target・--candidates は一緒に書けない（生成済みの manifest.json と --variant <ID> だけを渡す）");
    if (hasOut && hasVar) throw new KumuError("--variant は --apply と一緒に使う（比較 HTML の生成では書かない）");
  }
}

const OUT_EXAMPLE: Record<string, string> = {
  render: "例: --out render。前に描いたときから変わったページだけを描くなら --out render --changed。画像を MCP・SDK のツールで返すなら --out を外して --base64",
  thumbnails: "例: --out google。画像を MCP・SDK のツールで返すなら --out を外して --base64",
  html: "例: --out view。そのフォルダに index.html を 1 つ書く",
  compare: "例: --out compare。Google の画像と、並べた画像を書く",
  inspect: "例: --out src。ページの文や画像も書くので、共有しないフォルダにする",
};

/** 書き出すコマンドの出力先。既定の名前で cwd に書くと、別のデッキの画像や利用者の index.html を上書きするので、必ず渡させる。
 * composer・デッキ・書体を読む前と Google を呼ぶ前に止める（読めない環境でも、この案内に届くように）。 */
function checkOut(a: Args, cmd: string): void {
  const example = OUT_EXAMPLE[cmd];
  if (!example) return;
  const dir = a.flags.has("--out"), b64 = a.bools.has("--base64");
  if (dir && one(a, "--out") === "") throw new KumuError("--out は空にできない。書き出すフォルダを --out <フォルダ> で渡す");
  if (dir && b64) throw new KumuError(`${cmd} には --out と --base64 のどちらか 1 つを渡す（--out は画像をフォルダに書いてパスを返す。--base64 はファイルを書かず、画像を base64 の JSON で返す）`);
  if (!dir && !b64) throw new KumuError(`${cmd} は書き出すフォルダを --out <フォルダ> で渡す（${example}）`);
  if (b64 && a.bools.has("--changed")) throw new KumuError("--changed は --base64 と一緒に書けない（前に描いた画像と印を残すフォルダがない）。--changed --out <フォルダ> にするか、--changed を外す");
}
const outDir = (a: Args) => resolve(one(a, "--out")!); // エージェントがそのまま Read に渡せるように、返すパスを絶対にする

const one = (a: Args, k: string): string | undefined => a.flags.get(k)?.at(-1);
const pages = (a: Args): number[] | undefined => {
  const v = one(a, "--pages");
  if (v === undefined) return undefined;
  const ns = v.split(",").map((s) => Number(s.trim()));
  if (ns.some((n) => !Number.isInteger(n) || n < 1)) throw new KumuError(`--pages は 1 から始まる番号をカンマで並べる（3,5）: ${v}`);
  return ns;
};
/** --pages の番号がデッキにあるか（ない番号を黙って落とすと、そのページを点検したと読み違える） */
const pagesIn = (sel: number[] | undefined, n: number): void => {
  const over = sel?.filter((x) => x > n) ?? [];
  if (over.length) throw new KumuError(`--pages ${over.join(",")}: デッキは ${n} ページ（1〜${n} の番号で書く）`);
};
const size = (a: Args): Size => {
  const s = one(a, "--size") ?? "medium";
  if (!(s in SIZES)) throw new KumuError(`--size は large・medium・small のどれか: ${s}`);
  return s as Size;
};

function loadOpts(a: Args): LoadOptions {
  return { copyright: one(a, "--copyright") ?? "", company: one(a, "--company") ?? "", themeDirs: (a.flags.get("--theme-dir") ?? []).map((dir) => resolve(dir)), assetsDirs: a.flags.get("--assets") ?? [],
    ...(a.composer === undefined ? {} : { composer: a.composer }) };
}

/** --composer の値。組み込みの名前でなければ、モジュールのパスとして読む（default か composer を export したもの） */
export async function composerArg(v: string): Promise<string | Composer> {
  const f = composerModulePath(v);
  if (f === null) return v;
  let m: Record<string, unknown>;
  try {
    m = await import(pathToFileURL(f).href);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = (e as { code?: unknown }).code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ? "。Node は .ts の型を消すだけで読むので、enum・namespace・引数のプロパティは書けない（union の型か as const にする）"
      : /Cannot find (?:package|module) '@mats16\/kumu/.test(msg) ? "。composer のファイルのフォルダから @mats16/kumu が見えない。npm i -D @mats16/kumu で入れるか、import type { Composer } と satisfies Composer で書く（型だけなら入れなくても動く）" : "";
    throw new KumuError(`--composer ${v}: 読めない（${msg}）${hint}`);
  }
  const d = m.default ?? m.composer;
  if (d === undefined) throw new KumuError(`--composer ${v}: composer を export していない（export default defineComposer({ name: …, components: {…} })）`);
  resolveComposer(d as Composer); // 組む前に、場所を付けて確かめる
  return d as Composer;
}

/** 台帳のファイル（refs/v1）を読んで確かめる。資料など台帳でないファイルは、台帳を渡すように止める */
function readLedger(file: string): { file: string; scope: ReferenceScope } {
  // リンクの後の .. を字面で縮めず、読み込む実体を location の基準と一緒に保持する。
  const canonical = inputFile(file, () => realpathSync.native(file));
  const data = readJson(canonical, nodeFs());
  if (!isRefsFile(data)) throw new KumuError(`${file} は台帳（apiVersion: refs/v1）ではない。資料が refs で指している台帳のファイルを渡す`);
  attachOrigins(data, canonical);
  return { file: canonical, scope: validateReferences(data, { file: canonical, pointer: "" }, file) };
}

/** 出典の location が指す手元のファイル（refs-search で台帳をまたいでまとめる鍵）。絶対パス・~/・file:// は在るかによらずファイルとみなし、
 *  相対パスは台帳のフォルダから辿れるときだけ（会話のメモなどを同じ名前のファイルと取り違えないため） */
function localFile(location: string, ledger: string): string | undefined {
  let p: string;
  if (/^file:\/\//i.test(location)) { try { p = fileURLToPath(location); } catch { return undefined; } }
  else if (location.startsWith("~/")) p = `${homedir()}/${location.slice(2)}`;
  else if (isAbsolute(location)) p = location;
  else { p = `${dirname(realpathSync.native(ledger))}/${location}`; if (!existsSync(p)) return undefined; }
  return canonicalFile(p);
}

/** dir の下の .json（名前順）。. で始まるフォルダ（.git・.kumu-render）と node_modules は台帳を置く場所ではないので読まない。シンボリックリンクはたどらない */
function jsonFiles(dir: string, unreadable: { file: string; message: string }[]): string[] {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch (e) { unreadable.push({ file: dir, message: `フォルダを読めない（${(e as Error).message}）` }); return []; }
  return entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).flatMap((d) =>
    d.name.startsWith(".") || d.name === "node_modules" ? [] : d.isDirectory() ? jsonFiles(join(dir, d.name), unreadable) : d.isFile() && d.name.endsWith(".json") ? [join(dir, d.name)] : []);
}

const need = (a: Args, n: number): void => {
  if (a.pos.length < n) throw new KumuError(`${a.pos[0]} の引数が足りない:\n${usageOf(a.pos[0]!)}`);
};

/** new・plan・apply が受ける deck.json（書き出し先の remote はデッキにだけ書ける）。 */
function deckJson(file: string, cmd: string): Dict {
  const data = readJson(file, nodeFs());
  if (data?.kind !== "deck") throw new KumuError(`${cmd} は deck.json（kind: deck）を受ける（組むデッキの ID を remote に持つため）。ページのファイルなら、deck.json の pages に並べてそれを渡す: ${file}`);
  if (data.description !== undefined && typeof data.description !== "string") throw new KumuError(`${file}.description: 文字列で書く`, { file, pointer: "/description" });
  return data;
}

const deckFonts = (l: Loaded, _p: Presentation, selection?: number[]) => fontsFor(fontsCacheDir(), l.deck.scene!, selection);
const sceneFonts = (scene: SceneDeck, selection?: number[]) => fontsFor(fontsCacheDir(), scene, selection);

/** 描くのと同じ書体の字幅で行を決めて点検し、元の JSON の場所を付ける。google を渡すと、保存したデッキを点検する */
async function deckLint(a: Args, l: Loaded, p: Presentation, google?: Dict, fonts?: FontFile[], targetTheme?: [string, Dict]): Promise<{ diagnostics: Diagnostic[]; suppressed: SuppressedDiagnostic[] }> {
  const metrics = (fonts ?? await deckFonts(l, p)).map((f) => readFont(f.data, f.family, f.weight));
  let local;
  if (google) {
    let hashes: Record<string, string> = {};
    if (targetTheme) {
      const { reqs } = resolveBuild(l.deck, google, targetTheme);
      hashes = pagesOf(l.deck, reqs)[1];
    }
    local = { deck: p, hashes, pageNames: l.deck.pageNames };
  }
  const located = locate(await lint(google ?? p, { copyright: loadOpts(a).copyright, metrics, warnings: l.deck.warningSources, local,
    referenceMeta: l.deck.referenceMeta, today: today(), external: a.bools.has("--external"),
    pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs, codeIds: l.deck.codeIds, specLocs: l.deck.specLocs,
    textSource: { deck: p, paragraphs: l.deck.textSources } }), l.deck);
  if (a.bools.has("--no-suppress")) return { diagnostics: located, suppressed: [] };
  const pageMap = google && local ? sourcePageMap(google, local) : undefined;
  return suppressDiagnostics(located, l.deck, { hasGoogle: !!google, pageMap });
}

/** fix なら、Google に送る要求と同じく行の切れ目に \v を入れる（手元で描くだけなら要らない。\v の有無で行は変わらない） */
async function local(a: Args, fix = false): Promise<[Loaded, Presentation]> {
  need(a, 2);
  const l = await loadDeck(a.pos[1]!, loadOpts(a));
  if (fix) await fixLines(fontsCacheDir(), l);
  return [l, presentationOf(l) as Presentation];
}

function targetOpts(a: Args, p: Dict, file: string) {
  const fs = nodeFs(), deckFile = resolve(file), data = readJson(deckFile, fs);
  const want = data?.kind === "deck" ? themeSelection(data) : {};
  const origin = { file: deckFile, pointer: "" };
  checkThemeSelection(want, deckFile, origin);
  const explicit = Object.keys(want).length > 0;
  const mark = deckTheme(p);
  const input = explicit ? want : mark ? { theme_name: mark } : {};
  const name = input.theme_name;
  const o = loadOpts(a);
  // 指定省略か保存済みと同名なら、手元にない定義を Google の値から読む。
  const named = !Object.hasOwn(input, "theme") && !Object.hasOwn(input, "theme_file");
  const fallback = named && (!explicit || name === mark) && (name === undefined || typeof name === "string" && (
    name === "inline" && !explicit || name !== "inline" && /^[A-Za-z0-9_-]+$/.test(name) && !loadTheme(name, o.themeDirs, fs)));
  if (fallback) o.themeFromDeck = { masters: p.masters, layouts: p.layouts };
  const resolved = resolveDeckTheme(input, { ...o, deckFile, fs, origin });
  if (!explicit && typeof name === "string") o.themeName = name;
  return { resolved, o, own: fallback ? null : [resolved.name, resolved.table] as [string, Dict] };
}

/** Google のデッキを読み、そのテーマで deck.json を解く。 */
async function loadRemoteDeck(a: Args, pid: string, file: string, fields: string, client: GoogleClient) {
  const p = await client.request("GET", `${SLIDES}/${pid}?fields=${fields}`);
  const { resolved, own, o } = targetOpts(a, p, file);
  const l = await loadDeck(file, o);
  await fixLines(fontsCacheDir(), l); // Google に送る要求は、書体のファイルで決めた行の切れ目に \v を入れる。書体がなければ止める
  return { p, resolved, own, l };
}

/** lint --brief の 1 件 1 行。ページの順、同じページは error を先に。where のない指摘は - にして列をそろえる。抑制した指摘も理由つきで末尾に出す */
export function lintLines(ds: Diagnostic[], suppressed: SuppressedDiagnostic[] = [], whole = "deck"): string {
  const format = (rows: string[][]) => {
    const w = [0, 1, 2, 3].map((c) => Math.max(...rows.map((r) => r[c]!.length)));
    return rows.map((r) => r.map((x, c) => (c < 4 ? x.padEnd(w[c]!) : x)).join("  ")).join("\n");
  };
  const body = ds.length
    ? format([...ds].sort((x, y) => x.page - y.page || +(x.severity !== "error") - +(y.severity !== "error"))
        .map((d) => [d.page ? `p${d.page}` : whole, d.severity, d.rule, d.where ?? "-", d.message.replace(/\r?\n/g, "\\n")]))
    : "指摘なし";
  if (!suppressed.length) return body;
  const sup = format([...suppressed].sort((x, y) => x.page - y.page)
    .map((d) => [d.page ? `p${d.page}` : "deck", "suppressed", d.rule, d.where ?? "-", `理由: ${d.reason.replace(/\r?\n/g, "\\n")}（${d.message.replace(/\r?\n/g, "\\n")}）`]));
  return `${body}\n\n-- 抑制 ${suppressed.length} 件 --\n${sup}`;
}

/** 書体・画像・composer を読まずに、ページのファイルを並べるだけ（lint の page と同じ順）。 */
function readDeckPages(file: string, ledgers?: ReferenceContext[]) {
  const root = dirname(resolve(file)), read: string[] = [], s = (v: unknown) => (typeof v === "string" ? v : null);
  // realpathSync は symlink/.. を先に正規化するので、OS と同じ順で解く native を使う。
  return Array.from(specFiles(resolve(file), null, null, false, read, undefined, undefined, nodeFs(), new Set(), () => {}, undefined, ledgers), ([p, , , , spot, , references], i) => {
    const kObj = p.kicker && typeof p.kicker === "object" && !Array.isArray(p.kicker) ? p.kicker as Dict : null;
    const kicker = s(p.kicker) ?? s(kObj?.text) ?? s(kObj?.num);
    const kickerBrief = s(p.kicker) ?? ([s(kObj?.num), s(kObj?.text)].filter(Boolean).join(" ") || null);
    return {
      json: { page: i + 1, type: s(p.type) ?? "page", file: relative(realpathSync.native(root), realpathSync.native(spot?.origin?.file ?? getOrigin(p)?.file ?? read.at(-1)!)), kicker, num: s(p.num), title: s(p.title), lead: s(p.lead),
        takeaway: s(p.takeaway) ?? s((p.takeaway as Dict | undefined)?.text) },
      kickerBrief,
      page: p as Dict,
      spot,
      references,
    };
  });
}

export function deckPages(file: string) {
  return readDeckPages(file).map((r) => r.json);
}

const out = (o: unknown) => console.log(typeof o === "string" ? o : JSON.stringify(o, null, 1));

/** --help / -h / help が指定されていれば対象コマンド名（または undefined）、そうでなければ null。 */
export function askedHelp(argv: string[]): string | undefined | null {
  let asked = argv[0] === "help" ? argv[1] : HELP.includes(argv[0]!) ? undefined : null;
  for (let i = 1; asked === null && i < argv.length; i++) {
    const x = argv[i]!;
    if (x === "--help" || x === "-h") asked = argv[0];
    else if (x.startsWith("--") && !BOOLS.has(x) && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) i++; // parse と同じく、値の -h はオプションにしない
  }
  return asked;
}

export async function main(argv = process.argv.slice(2), client: GoogleClient = new GoogleClient(), o: PreviewStartOptions & { iconsCacheFile?: string } = {}): Promise<void> {
  if (argv[0] === "--version") return out(version);
  // --help は値を取るオプションとして読まないよう、parse の前に見る
  const asked = askedHelp(argv);
  if (asked !== null) return out(Object.hasOwn(COMMANDS, asked ?? "") ? helpOf(asked!) : USAGE);
  const a = parse(argv);
  const cmd = a.pos[0];
  if (cmd === undefined) throw new KumuError(USAGE);
  if (!Object.hasOwn(COMMANDS, cmd)) throw unknownCommand(cmd);
  checkFlags(a, cmd); // 読むのは、知らないオプションで止めた後（書き損じたまま、モジュールの誤りで止めない）
  checkOut(a, cmd);
  if (cmd !== "doctor") {
    for (const dir of a.flags.get("--theme-dir") ?? []) {
      let directory: boolean;
      try { directory = statSync(resolve(dir)).isDirectory(); }
      catch { throw new KumuError(`--theme-dir ${dir}: フォルダがないか読めない。存在する探索フォルダを渡す`); }
      if (!directory) throw new KumuError(`--theme-dir ${dir}: フォルダでなくファイル。探索フォルダを渡すか、deck.json の theme_file にファイルのパスを書く`);
    }
  }
  if (cmd !== "doctor") applySettings(a, resolveSettings(a, COMMANDS[cmd]!));
  // 組まないコマンドでは、別のフォルダで設定したモジュールのパスが壊れていても止めない。doctor は診断項目として報告する。
  if (cmd !== "doctor" && COMMANDS[cmd]!.includes("--composer")) {
    const dv = one(a, "--composer");
    if (dv !== undefined) a.composer = await composerArg(dv);
  }
  switch (cmd) {
    case "skills":
      if (a.pos.length > 1) throw new KumuError(`skills は位置引数を取らない（${a.pos.slice(1).join(" ")}）。エージェントは --agent、任意のフォルダは --out で渡す`);
      return out(installSkills({ agents: a.flags.get("--agent"), scope: one(a, "--scope"), out: one(a, "--out"), dryRun: a.bools.has("--dry-run") }));
    case "doctor": {
      if (a.pos.length > 1) throw new KumuError(`doctor は位置引数を取らない（${a.pos.slice(1).join(" ")}）`);
      const report = await runDoctor({
        online: a.bools.has("--online"),
        executeComposer: a.bools.has("--execute-composer"),
        composer: one(a, "--composer"),
        themeDirs: a.flags.get("--theme-dir"),
        loadComposer: composerArg,
      });
      out(a.bools.has("--brief") ? doctorLines(report) : report);
      if (!report.ok) process.exitCode = 1;
      return;
    }
    case "schema":
      if (a.pos[1] === "refs") return out(refsSchema());
      return out(a.bools.has("--brief") ? specBrief(resolveComposer(a.composer).schemas) : specSchema(resolveComposer(a.composer).schemas));
    case "pages": {
      need(a, 2);
      const rows = readDeckPages(a.pos[1]!);
      if (!a.bools.has("--brief")) return out(rows.map((r) => r.json));
      const w = (k: "type" | "file") => Math.max(...rows.map((r) => r.json[k].length));
      return out(rows.map(({ json: p, kickerBrief }) => [`p${p.page}`.padEnd(`p${rows.length}`.length), p.type.padEnd(w("type")), p.file.padEnd(w("file")), kickerBrief ?? p.num ?? "", p.title ?? ""].join("  ").replace(/\s*[\n\v]\s*/g, " ")).join("\n")); // 1 ページを 1 行に保つ
    }
    case "lint": {
      need(a, 2);
      const input = readJson(a.pos[1]!, nodeFs());
      if (isRefsFile(input)) {
        const deckOnly = ["--presentation", "--pages", "--external", "--no-suppress"].filter((k) => a.flags.has(k) || a.bools.has(k));
        if (deckOnly.length) throw new KumuError(`${deckOnly.join("・")} はデッキの lint のオプション。台帳のファイルの lint では使えない（ページも点検するなら deck.json を渡す）`);
        const ds = lintLedgerFile(readLedger(a.pos[1]!).scope, a.pos[1]!, today());
        out(a.bools.has("--brief") ? lintLines(ds, [], "ledger") : { file: a.pos[1], diagnostics: ds, suppressed: [] });
        if (ds.some((d) => d.severity === "error")) process.exitCode = 1;
        return;
      }
      const pid = one(a, "--presentation");
      const google = pid ? await client.request("GET", `${SLIDES}/${fileId(pid)}`) : undefined;
      const target = google ? targetOpts(a, google, a.pos[1]!) : undefined;
      const opts = target?.o ?? loadOpts(a);
      // Blank が壊れたデッキも点検できるよう、読み取り用の要求には仮のレイアウトを使う。
      if (target && opts.themeFromDeck && !opts.themeFromDeck.layouts?.some(isBlank))
        opts.themeFromDeck = { masters: opts.themeFromDeck.masters, layouts: themePages(target.resolved.name, target.resolved.table).layouts };
      const l = await loadDeck(a.pos[1]!, { ...opts, logWarnings: false }), fonts = await fixLines(fontsCacheDir(), l), p = presentationOf(l);
      const { diagnostics: ds, suppressed: sp } = await deckLint(a, l, p, google, fonts, target?.own ?? undefined);
      const sel = pages(a), n = google?.slides?.length ?? l.deck.slides.length;
      pagesIn(sel, n);
      // デッキ全体を見る規則（見出しの数・表紙・扉・章）のため、点検は全ページで行い、出すものだけを絞る
      const shown = sel ? ds.filter((d) => d.page === 0 || sel.includes(d.page)) : ds;
      const shownSuppressed = sel ? sp.filter((d) => d.page === 0 || sel.includes(d.page)) : sp;
      if (a.bools.has("--brief")) out(lintLines(shown, shownSuppressed));
      else out({ file: a.pos[1], slides: sel ? n : l.deck.slides.length, ...(sel ? { pages: sel } : {}), diagnostics: shown, suppressed: shownSuppressed });
      // 黙って 0 で終わると、デッキ全体が直ったと読み違えるため
      const hidden = ds.filter((d) => d.severity === "error" && !shown.includes(d));
      if (hidden.length) console.error(`ほかのページに error が ${hidden.length} 件（${[...new Set(hidden.map((d) => `p${d.page}`))].join(", ")}）。--pages を外すと出る`);
      if (shown.some((d) => d.severity === "error")) process.exitCode = 1;
      return;
    }
    case "refs-dump": {
      need(a, 2);
      const sel = pages(a), input = readJson(a.pos[1]!, nodeFs());
      if (isRefsFile(input)) {
        if (sel) throw new KumuError("--pages は deck.json のページを選ぶオプション。台帳だけのダンプでは使えない");
        return out(refsDump(null, { file: a.pos[1]!, today: today(), ledgers: [readLedger(a.pos[1]!)] }));
      }
      const ledgers: ReferenceContext[] = [], rows = readDeckPages(a.pos[1]!, ledgers), root = realpathSync.native(dirname(resolve(a.pos[1]!)));
      pagesIn(sel, rows.length);
      const written = (json: Dict) => JSON.stringify(Object.fromEntries(Object.entries(json).filter(([k]) => !["apiVersion", "kind", "$schema"].includes(k))), null, 2);
      const units = rows.filter((r) => !sel || sel.includes(r.json.page)).map((r) => {
        const meta = resolveReferences(r.page, r.references).meta; // 組むときと同じ検証（型・未知の ID）で止める
        // spotlight は自分の JSON（text・authorNotes）と、事実と出典を持つ元のページの JSON を並べる
        const own = r.spot ? Object.values(r.spot.sources)[0] : undefined;
        const baseFile = getOrigin(r.page)?.file ?? resolve(root, r.json.file);
        const base = { label: own?.file ? `覆う前の元のページ（${relative(root, realpathSync.native(baseFile))}。factIds と citation はこちら）:` : undefined, lang: "json", text: written(readJson(baseFile, nodeFs())) };
        return { name: `p${r.json.page}`, title: own?.file ? `${relative(root, realpathSync.native(own.file))}・spotlight` : r.json.file, factIds: meta?.factIds ?? [],
          parts: own?.file ? [{ lang: "json", text: written(own.json as Dict) }, base] : [{ ...base, label: undefined }] };
      });
      return out(refsDump(units, { file: a.pos[1]!, today: today(), filtered: !!sel, ledgers: ledgers.flatMap((l) => l.scope ? [{ scope: l.scope, origin: l.origin }] : []) }));
    }
    case "refs-merge": {
      need(a, 2);
      const target = one(a, "--out");
      if (!target) throw new KumuError("refs-merge は書き出す台帳を --out <refs.json> で渡す（入力のどれかと同じでよい）");
      // 出力先のフォルダーも、location と同じく実体（リンクを解いた場所）で比べて相対にする
      const files = a.pos.slice(1), outDir = inputFile(target, () => canonicalFile(dirname(target))), destination = join(outDir, basename(target));
      // 読めない入力が 1 つでもあれば、書き出す前に止める
      const inputs = files.map(readLedger);
      const dup = inputs.find((f, i) => inputs.findIndex((g) => g.file === f.file) !== i);
      if (dup) throw new KumuError(`${dup.file} を 2 回渡している。1 回だけ渡す`);
      const { refs, warnings } = refsMerge(inputs, (location, ledger) => {
        const url = /^[a-z][a-z\d+.-]*:\/\//i.test(location) && URL.canParse(location) ? new URL(location) : undefined;
        if (url && url.protocol !== "file:") return { location, key: `url:${sameLink(location)}` };
        const path = localFile(location, ledger);
        if (path) return { location: url || location.startsWith("~/") || isAbsolute(location) ? location : relative(outDir, path) || ".", key: `file:${path}` };
        // shortcut: / か拡張子があればパスとみなして警告する。会話のメモ（Interview: 定例）と見分けられない書き方が出たら、location の種類を台帳に持たせる
        return { location, key: `text:${location}`, unresolved: /[\\/]|\.[A-Za-z0-9]{1,5}$/.test(location) && dirname(realpathSync.native(ledger)) !== outDir };
      });
      writeFileAtomic(destination, JSON.stringify(refs, null, 2) + "\n");
      for (const w of warnings) console.error(`警告: ${w}`);
      return out({ file: target, inputs: files, sources: Object.keys(refs.sources).length, facts: Object.keys(refs.facts ?? {}).length, warnings });
    }
    case "refs-search": {
      need(a, 3);
      const [, query, ...paths] = a.pos as [string, string, ...string[]];
      if (!query.trim()) throw new KumuError("refs-search の語が空。探す語を 1 つ目の引数に書く（例: kumu refs-search \"Unity Catalog\" Customers Research）");
      const ledgers: { file: string; scope: ReferenceScope }[] = [], unreadable: { file: string; message: string }[] = [];
      const seen = new Set<string>();
      for (const p of paths) {
        if (!existsSync(p)) throw new KumuError(`${p} がない。台帳のファイルか、台帳を探すフォルダを渡す`);
        const named = !statSync(p).isDirectory();
        for (const file of named ? [p] : jsonFiles(p, unreadable)) {
          let text: string, canonical: string;
          try {
            canonical = realpathSync.native(file);
            if (seen.has(canonical)) continue;
            text = readFileSync(file, "utf8");
          }
          catch (e) { unreadable.push({ file, message: `ファイルを読めない（${(e as Error).message}）` }); continue; }
          let v: Dict | undefined;
          try { v = JSON.parse(text); } catch (e) {
            if (named || /refs\/v1|references\/v1|"kind"\s*:\s*"(?:refs|references)"/.test(text)) {
              seen.add(canonical);
              unreadable.push({ file, message: `JSON として読めない（${(e as Error).message}）` });
            }
            continue;
          }
          if (!isRefsFile(v)) {
            if (named) throw new KumuError(`${file} は台帳ではない。apiVersion: refs/v1 のファイルを渡す（資料が refs で指している台帳のファイル）`);
            continue;
          }
          seen.add(canonical);
          try {
            attachOrigins(v, resolve(file));
            ledgers.push({ file, scope: validateReferences(v, { file: resolve(file), pointer: "" }, file) });
          } catch (e) { unreadable.push({ file, message: (e as Error).message }); }
        }
      }
      return out(refsSearch({ query, ledgers, unreadable, localFile }));
    }
    case "requests":
      return out((await local(a, true))[0].requests);
    case "render": {
      need(a, 2);
      const { scene } = compileToSceneDetailed(a.pos[1]!, { ...loadOpts(a), fs: nodeFs() });
      const selected = pages(a);
      const o = { size: size(a), pages: selected, fonts: await sceneFonts(scene, selected), resolveImage: await imageResolver(scene) };
      if (a.bools.has("--base64")) return out(await renderImages(scene, o));
      return out(await renderChanged(scene, { ...o, out: outDir(a), version, all: !a.bools.has("--changed") }));
    }
    case "html": {
      need(a, 2);
      const dir = outDir(a);
      const html = await htmlLoaded(prepareDeck(a.pos[1]!, loadOpts(a)), { ...loadOpts(a), fontsDir: fontsCacheDir(), today: today() });
      mkdirSync(dir, { recursive: true });
      const f = join(dir, "index.html");
      writeFileSync(f, html);
      return out(f);
    }
    case "variants":
      return cmdVariants(a);
    case "live":
      return live(a, o);
    case "live-poll":
      need(a, 2);
      return out(await pollLiveFeedback(a.pos[1]!, one(a, "--out"), one(a, "--ack")));
    case "new": {
      need(a, 4);
      const [, folder, name] = a.pos as [string, string, string, string], file = resolve(a.pos[3]!);
      if (!/\.json$/i.test(file)) throw new KumuError(`new の入力は .json のファイルにする: ${file}`);
      if (!/^\d{8}_/.test(name)) throw new KumuError("Drive 上の名前は YYYYMMDD_ で始める: " + name);
      refuseNew(file, deckJson(file, "new"), `kumu apply ${file}`);
      const l = await loadDeck(file, loadOpts(a));
      await fixLines(fontsCacheDir(), l); // Google に送る要求は、書体のファイルで決めた行の切れ目に \v を入れる。書体がなければ止める
      const checkedIcons = await checkIcons(Object.values(l.deck.icons).flatMap((names) => [...names]), undefined, client, o.iconsCacheFile); // 作る前に止める
      const made = await createDeck(folder, name, l, { checkedIcons, client, iconsCacheFile: o.iconsCacheFile });
      writeRemoteFileId(file, made.presentationId);
      return out(made);
    }
    case "plan":
    case "apply": {
      need(a, 2);
      const arg = a.pos[1]!, file = resolve(arg);
      if (!/\.json$/i.test(arg)) throw oldTarget(arg, a.pos.find((x) => /\.json$/i.test(x)) ?? "deck.json", `kumu ${cmd}`);
      if (a.pos.length > 2) throw new KumuError(`${cmd} が受ける位置引数は deck.json だけ（${a.pos.slice(2).join(" ")}）。組むページは --pages <番号>,… で選ぶ（番号は kumu pages ${arg}）`);
      const pid = requireRemoteFileId(file, deckJson(file, cmd), "デッキ", `kumu new <Drive のフォルダ> <YYYYMMDD_名前> ${file}`);
      const sel = pages(a);
      if (sel) pagesIn(sel, deckPages(file).length);
      const { p, own, l } = await loadRemoteDeck(a, pid, file, `title,${cmd === "apply" ? PLAN_FIELDS : `slides(objectId),${DECK_FIELDS}`}`, client);
      client.clock.lap("要求を作る");
      const picked = sel ? pickPages(sel, l.deck) : null;
      const target = { title: p.title, url: `https://docs.google.com/presentation/d/${pid}/edit` };
      // 番号は deck.json を並べ替えると別のページを指すので、選んだページのファイルと題も出す
      const extra = picked ? { selected: [...new Set([...sel!, ...picked.added.map((x) => x.page)])].sort((x, y) => x - y)
        .map((n) => {
          const sid = l.deck.slides[n - 1]!, title = l.deck.resolved[n - 1]!.title;
          const path = relative(realpathSync.native(dirname(file)), realpathSync.native(l.deck.pageFiles[sid]!));
          return { page: n, file: path, title: typeof title === "string" ? title : null, ...picked.added.find((x) => x.page === n) };
        }) } : {};
      if (cmd === "plan") return out({ ...target, ...await cmdPlan(pid, l.deck, own, picked?.only ?? null, p, { client, iconsCacheFile: o.iconsCacheFile }), ...extra });
      return out({ ...target, ...await build(pid, l.deck, { force: a.bools.has("--force"), theme: own, only: picked?.only ?? null, p, client, iconsCacheFile: o.iconsCacheFile }), ...extra });
    }
    case "thumbnails": {
      need(a, 2);
      return out(await thumbnails(fileId(a.pos[1]!), { size: size(a), pages: pages(a), lossless: a.bools.has("--lossless"), out: a.bools.has("--base64") ? undefined : outDir(a), client }));
    }
    case "compare": {
      need(a, 2);
      const dir = outDir(a), saved = one(a, "--google"), pid = one(a, "--presentation");
      if (!saved === !pid) throw new KumuError("compare には --presentation か --google のどちらか 1 つを渡す");
      const opts = saved ? loadOpts(a) : targetOpts(a, await client.request("GET", `${SLIDES}/${fileId(pid!)}?fields=${DECK_FIELDS}`), a.pos[1]!).o;
      const l = await loadDeck(a.pos[1]!, opts);
      const p = presentationOf(l) as Presentation, scene = l.deck.scene!;
      const ref = saved ? readReference(saved, pages(a)) : await googleReference(fileId(pid!), { size: size(a), pages: pages(a), out: join(dir, "google", size(a)), client });
      const tol = one(a, "--tolerance");
      if (tol !== undefined && !(Number(tol) >= 0 && Number(tol) < 1)) throw new KumuError(`--tolerance はページの幅・高さに対する割合（0 以上 1 未満）: ${tol}`);
      return out(await compare({ scene, presentation: p }, ref, { fonts: await deckFonts(l, p, ref.images.map((r) => r.page)), resolveImage: await imageResolver(scene), tolerance: tol === undefined ? undefined : Number(tol), browser: one(a, "--browser"), out: dir, text: a.bools.has("--text") }));
    }
    case "update":
      if (a.pos.length > 1) throw new KumuError(`update は引数を取らない（${a.pos.slice(1).join(" ")}）。版を選んで入れるときは install.sh に KUMU_VERSION を渡す`);
      return out(await update());
    case "inspect": {
      need(a, 2);
      return out({ file: await inspect(fileId(a.pos[1]!), outDir(a), client) });
    }
  }
}

/** 複数バリアント比較 HTML の生成（--out）または選択案の安全なソース反映（--apply --variant）。 */
async function cmdVariants(a: Args): Promise<void> {
  need(a, 2);
  const file = resolve(a.pos[1]!);
  const opts = loadOpts(a);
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
  if (!evaluated.variants.length) throw new KumuError(`${target.target}: 組み込みの変換で生成できるバリアント案がない。--candidates <JSON> で案を渡す`);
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

/** スライドの編集画面（ページの一覧・要素の選択・案の比較・ソース反映・スライドショー）を開く。deck.json のフォルダの JSON と、code の src で読んだファイルが変わったら描き直す。 */
async function live(a: Args, start: PreviewStartOptions): Promise<void> {
  need(a, 2);
  const file = resolve(a.pos[1]!);
  const opts = loadOpts(a);
  const feedback = a.bools.has("--feedback");
  const live = slidesLive({ deckFile: file, loadOpts: opts, fontsDir: fontsCacheDir(), today: today(), feedback });
  await servePreview({
    ...start,
    kind: "slides",
    feedback,
    file,
    port: Number(one(a, "--port") ?? 8080),
    open: !a.bools.has("--no-open"),
    routes: live.routes,
    state: live.state,
    onBuild: live.onBuild,
    // 保存のたびに組み直すので書体は埋め込まず、画面が Google Fonts から読む（行は手元の書体のファイルで決める）
    build: async (read) => loadedViewerInput(prepareDeck(file, opts, read), { ...opts, fontsDir: fontsCacheDir(), today: today(), webFonts: true }),
  });
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname)
  main().catch((e) => {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e); // API のエラーは状態コード・URL・本文だけ
    process.exit(2); // 1 は点検で要修正が出たとき（lint）だけ。動かせなかったものと分ける
  });
