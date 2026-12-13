import { applySettings, resolveSettings } from "./config.ts";
import { KumuError } from "@kumu/core/errors";
import { nearKey } from "@kumu/core/schema";
import { parseArgs, type Args } from "./args.ts";

const COMPILE = ["--copyright", "--theme-file", "--default-theme", "--assets", "--logo", "--lang"];
const PREVIEW = ["--port", "--no-open", ...COMPILE];
export const DOCS_COMMANDS: Readonly<Record<string, readonly string[]>> = {
  schema: ["--brief"], themes: ["--theme-file", "--default-theme"],
  init: ["--out", ...COMPILE],
  lint: ["--document", "--template", "--brief", "--external", "--no-suppress", ...COMPILE],
  "refs-dump": COMPILE,
  render: ["--out", "--size", "--pages", "--changed", "--base64", ...COMPILE],
  html: ["--out", ...COMPILE], live: PREVIEW, serve: PREVIEW,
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
    live <doc.json> [--port 8080] [--no-open]   文書を /docs で縦に並べて表示（閲覧のみ）。原稿を保存すると更新
    serve <doc.json> [--port 8080] [--no-open]  live と同じ文書のプレビューを開く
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

const BOOLS = new Set(["--force", "--version", "--brief", "--external", "--no-suppress", "--changed", "--base64", "--no-open"]);
const VALUES = new Set(["--copyright", "--theme-file", "--default-theme", "--assets", "--logo", "--lang", "--template", "--out", "--document", "--size", "--pages", "--port"]);
export const OPTIONS: readonly string[] = [...BOOLS, ...VALUES];
export function parseDocArgs(argv: string[]): Args {
  const a = parseArgs(argv, BOOLS, (x) => {
    if (argv[0] === "live" && (x === "--claude" || x === "--feedback")) throw new KumuError(`文書は閲覧のみ。${x} を外して kumu live <doc.json> で開く`);
    // 書き損じを黙って捨てると、渡したつもりの値なしで組むため止める
    if (["--composer", "--company", "--presentation", "--lossless"].includes(x)) throw new KumuError(`${x} はスライド用のオプション（文書では使えない）`);
    if (!VALUES.has(x)) {
      const near = nearKey(x, [...VALUES, ...BOOLS]);
      throw new KumuError(`知らないオプション: ${x}${near ? `（${near} のことなら、そう書く）` : ""}（文書で使えるもの: ${[...VALUES, ...BOOLS].join("・")}）`);
    }
  });
  const cmd = a.pos[0] ?? "";
  if (cmd && !Object.hasOwn(DOCS_COMMANDS, cmd)) {
    if (cmd === "build") throw new KumuError("kumu-docs build は kumu-docs apply に変わった。引数はそのままで、コマンド名だけを apply に変える");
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
