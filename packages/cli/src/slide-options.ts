import { applySettings, resolveSettings } from "./config.ts";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { loadComposer } from "./composer-input.ts";
import { KumuError } from "@kumu/core/errors";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import type { Composer } from "@kumu/elements/composer";
import { SIZES, type Size } from "@kumu/render/raster";
import { checkThemeSelection, nearKey } from "@kumu/elements/spec/schema";
import { deckTheme, resolveDeckTheme } from "@kumu/slides-core/theme";
import { loadTheme, themeSelection, type Dict } from "@kumu/elements/theme";
import { BOOLS, parseArgs, one, type Args } from "./args.ts";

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
    live [deck.json|canvas.json|doc.json] [--port 8080] [--no-open] [--claude | --feedback]   原稿をブラウザーで開き、保存すると更新（--no-open は URL を出すだけ）。スライドでは
                                                 左のページの一覧と中央のページで要素を選び、案の比較・ソースへの反映・Agent への指示ができる。
                                                 スライドショーはウィンドウ内で開始し、横のメニューから全画面で開始できる。canvas.json を渡すと Canvas の live になり、画面のチャット欄から指示を送る。
                                                 doc.json は /docs で閲覧のみ。見出しから移動できる。--claude と --feedback はスライドと Canvas 用。
                                                 ファイルを省くと / で選択・新規作成。スライドは /slides、Canvas は /canvas、文書は /docs で開く。
                                                 --claude（既定）は、チャット送信時に指示と対象の原稿を Claude Agent SDK に渡し、変更を保存する。
                                                 --feedback は、画面の指示の欄（Agent に送信・コメント・手書き）と、live-poll での受け取りを有効にする（AI の Agent が起動するとき付ける）。
                                                 --feedback ではバックグラウンドで起動し、標準出力の JSON の next（次に打つ live-poll）に従う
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
  Canvas: apiVersion: canvas/v1 の canvas.json を渡すと Canvas のコマンドとして動く。live は既定で Claude、--feedback で外部の Agent に指示を送る。kumu live canvas.json --help でコマンド一覧
  終了コード: 0 = 成功、1 = 点検（lint・doctor・文書の check・lint）で要修正が出た、2 = 動かせなかった（引数・ファイル・書体・Google の誤り）`;

export type SlideArgs = Args & { composer?: string | Composer };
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
  live: ["--port", "--no-open", "--feedback", "--claude", ...COMPILE],
  "live-poll": ["--out", "--ack"],
  new: COMPILE,
  plan: ["--pages", ...COMPILE],
  apply: ["--pages", "--force", ...COMPILE],
  thumbnails: ["--size", "--pages", "--lossless", "--out", "--base64"],
  compare: ["--presentation", "--google", "--size", "--pages", "--tolerance", "--browser", "--text", "--out", ...COMPILE],
  inspect: ["--out"],
  update: [],
};
/** USAGE からコマンドの行（と続く説明の行）だけを抜く。 */
export function usageOf(cmd: string): string {
  const lines = USAGE.split("\n"), i = lines.findIndex((l) => l.startsWith(`    ${cmd} `));
  let j = i + 1;
  while (j < lines.length && /^ {5,}/.test(lines[j]!)) j++;
  return lines.slice(i, j).join("\n");
}

/** kumu <コマンド> --help。組むときの値を受けるコマンドには、その節も付ける。 */
export function helpOf(cmd: string): string {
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
export const outDir = (a: Args) => resolve(one(a, "--out")!); // エージェントがそのまま Read に渡せるように、返すパスを絶対にする

export const pages = (a: Args): number[] | undefined => {
  const v = one(a, "--pages");
  if (v === undefined) return undefined;
  const ns = v.split(",").map((s) => Number(s.trim()));
  if (ns.some((n) => !Number.isInteger(n) || n < 1)) throw new KumuError(`--pages は 1 から始まる番号をカンマで並べる（3,5）: ${v}`);
  return ns;
};
export const size = (a: Args): Size => {
  const s = one(a, "--size") ?? "medium";
  if (!(s in SIZES)) throw new KumuError(`--size は large・medium・small のどれか: ${s}`);
  return s as Size;
};

export function slideLoadOptions(a: SlideArgs): LoadOptions {
  return { copyright: one(a, "--copyright") ?? "", company: one(a, "--company") ?? "", themeDirs: (a.flags.get("--theme-dir") ?? []).map((dir) => resolve(dir)), assetsDirs: a.flags.get("--assets") ?? [],
    ...(a.composer === undefined ? {} : { composer: a.composer }) };
}

export const need = (a: Args, n: number): void => {
  if (a.pos.length < n) throw new KumuError(`${a.pos[0]} の引数が足りない:\n${usageOf(a.pos[0]!)}`);
};

export function targetThemeOptions(a: SlideArgs, p: Dict, file: string, data: Dict = readJson(resolve(file), nodeFs())) {
  const fs = nodeFs(), deckFile = resolve(file);
  const want = data?.kind === "deck" ? themeSelection(data) : {};
  const origin = { file: deckFile, pointer: "" };
  checkThemeSelection(want, deckFile, origin);
  const explicit = Object.keys(want).length > 0;
  const mark = deckTheme(p);
  const input = explicit ? want : mark ? { theme_name: mark } : {};
  const name = input.theme_name;
  const options = slideLoadOptions(a);
  // 指定省略か保存済みと同名なら、手元にない定義を Google の値から読む。
  const named = !Object.hasOwn(input, "theme") && !Object.hasOwn(input, "theme_file");
  const fallback = named && (!explicit || name === mark) && (name === undefined || typeof name === "string" && (
    name === "inline" && !explicit || name !== "inline" && /^[A-Za-z0-9_-]+$/.test(name) && !loadTheme(name, options.themeDirs, fs)));
  if (fallback) options.themeFromDeck = { masters: p.masters, layouts: p.layouts };
  const resolved = resolveDeckTheme(input, { ...options, deckFile, fs, origin });
  if (!explicit && typeof name === "string") options.themeName = name;
  return { resolved, options, localTheme: fallback ? null : [resolved.name, resolved.table] as [string, Dict] };
}

export async function slideArgs(argv: string[]): Promise<SlideArgs> {
  const a: SlideArgs = parseArgs(argv);
  const cmd = a.pos[0];
  if (cmd === undefined) throw new KumuError(USAGE);
  if (!Object.hasOwn(COMMANDS, cmd)) throw unknownCommand(cmd);
  checkFlags(a, cmd); // 読むのは、知らないオプションで止めた後（書き損じたまま、モジュールの誤りで止めない）
  checkOut(a, cmd);
  if (cmd === "doctor") return a;
  for (const dir of a.flags.get("--theme-dir") ?? []) {
    let directory: boolean;
    try { directory = statSync(resolve(dir)).isDirectory(); }
    catch { throw new KumuError(`--theme-dir ${dir}: フォルダがないか読めない。存在する探索フォルダを渡す`); }
    if (!directory) throw new KumuError(`--theme-dir ${dir}: フォルダでなくファイル。探索フォルダを渡すか、deck.json の theme_file にファイルのパスを書く`);
  }
  applySettings(a, resolveSettings(a, COMMANDS[cmd]!));
  // 組まないコマンドでは、別のフォルダで設定したモジュールのパスが壊れていても止めない。doctor は診断項目として報告する。
  if (COMMANDS[cmd]!.includes("--composer")) {
    const dv = one(a, "--composer");
    if (dv !== undefined) a.composer = await loadComposer(dv);
  }
  return a;
}
