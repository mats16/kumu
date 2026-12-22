# kumu

[English](README.md) | 日本語

オフィス文書（スライドと文書）を宣言的に作る。

ホワイトボードは `canvas/v1` JSON、スライドは `slides/v1` JSON と [CSS テーマ](skills/kumu-slides/references/themes.md)、文書は `docs/v1` の YAML フロントマター付き Markdown で書く。入力を型付きの中間表現（`CanvasScene` / `SceneDeck` / `DocumentIR`）へ組み、SVG・WebP・単一 HTML Viewer に描くか、Google Slides・Google Docs に組む。

| 公開入口 | 中身 |
|---|---|
| `@mats16/kumu` | Node 向けのコンパイル・描画・HTML 出力・Google Slides 要求へのエンコード |
| `@mats16/kumu/compile` | ブラウザーでスライドの JSON を `SceneDeck` に組む |
| `@mats16/kumu/canvas` | 自動配置のホワイトボードとマインドマップを `CanvasScene` に組む |
| `@mats16/kumu/viewer` | 組み立て済みのスライド・文書・Canvas をブラウザーや WebView で表示する |
| `kumu` / `kumu-docs` | Slides と Docs を扱う CLI / 文書専用の入口 |

内部パッケージの役割と依存の境界は [AGENTS.md](https://github.com/mats16/kumu/blob/main/AGENTS.md)、文書のコンパイラは [packages/docs-core](packages/docs-core/README.md) を参照する。

手元の描画は、行を決めてから描く。CLI は書体のファイルの字幅で、ブラウザー（`@mats16/kumu/viewer`・`index.html`）は読み込んだ Web フォントを測って決める。アプリはライブラリとスタイルシート、JSON で描ける。組んだデッキを見せるだけなら、ページは `@mats16/kumu/viewer`（`mountViewer`・`createRenderer`）と `@mats16/kumu/viewer.css` を読む（[組み込みの手順](skills/kumu-slides/references/frontend.md)）。`@mats16/kumu/compile`（`compileDeck`）はブラウザーの中でページの JSON を組むときだけ読む（[docs/rendering.md](docs/rendering.md)）。ページにその書体の `@font-face` がなければ、ブラウザーのライブラリが Google Fonts から取る（`createRenderer({ webFonts: false })` で止める）。Google に組むとき（`new`・`plan`・`apply`）は、CLI が書体のファイルで決めた行の切れ目に改行（`\v`）を入れて渡すので、Google の行も手元の行になる。そのため、書体を取れなければ止まる。仕組みと測った値は [docs/rendering.md](docs/rendering.md)。

[使い方ガイド](https://mats16.github.io/kumu/ja/) · [スライドで見る使い方](https://mats16.github.io/kumu/ja/tour.html) · [AI エージェント向け索引](https://mats16.github.io/kumu/llms.txt)

## 今の段階

`kumu` は ai-desktools の Python の実装（`build_slides.py`）を移して始めたが、もう Python には合わせない。解いた形・止める文・組む要求・presentations.get の形は、このリポジトリの期待値（`fixtures/`。`KUMU_WRITE_FIXTURES=1 bun test` で書き直す）と比べる。正式リリースまでは、ページのハッシュと appProperties のキーを変えても古い形を読まない。古いキーだけのデッキ・文書の次の `apply` は画面での修正を確かめないので、画面で直したものは先に原稿へ戻す。残りの作業は issue #12。

## 入れ方

`v0.2.0` から、パッケージ名と CLI 名は `dslides` ではなく `kumu`。`v0.1.1` までの配布物は `dslides`（`v0.1.0-rc.2` までは `d2slides`）のまま。

npm のパッケージは `v0.2.1` から `@mats16/kumu`（ライブラリと `kumu` コマンド。`npm i -g @mats16/kumu` か `npx -p @mats16/kumu kumu`）。

[GitHub Releases](https://github.com/mats16/kumu/releases) の単体バイナリを使える。macOS arm64・Linux x64・arm64（glibc）向けで、Node も Bun も要らない（[macOS でのダウンロード](docs/release.md#downloading-on-macos)）。インストーラー（[tools/install.sh](tools/install.sh)）は OS・CPU に合うバイナリを選び、`SHA256SUMS` で確かめて `~/.local/bin`（`KUMU_INSTALL_DIR`）に置く（版は `KUMU_VERSION=0.4.2` で選ぶ）。`kumu update` は入れた経路で最新にする。

```sh
(
  kumu_installer=$(mktemp) || exit
  trap 'rm -f "$kumu_installer"' EXIT
  curl -fsSL -o "$kumu_installer" https://github.com/mats16/kumu/releases/latest/download/install.sh &&
    sh "$kumu_installer"
)
uvx kumu --version            # uv がある環境（PyPI の wheel。中身は Node も Bun も要らない単体バイナリ）
pip install kumu              # pip しかない環境（pipx run kumu でもよい）
```

PyPI の wheel は macOS arm64・Linux x64・arm64（glibc）向け。rc は TestPyPI に出す予定で、公開後は `uvx --default-index https://test.pypi.org/simple/ --from kumu==<版> kumu` で使える（[公開手順](docs/release.md)）。

## 使い方

kumu を使うのは主に AI エージェント（Claude Code など）。書き方・確かめ方・Google への反映手順は、エージェントに入れるスキルに書いてある。人が読んでもよい。`kumu skills` で同梱スキルを検出したエージェント（`claude`・`codex`・`cursor`・`copilot`・`gemini`・`agents`）へ配置でき、`kumu doctor --brief` で環境（スキル・書体キャッシュ・Google 認証・composer・テーマ・npx・poppler・Chrome）をまとめて診断できる。

スキルはプラグインとしても入れられる。Claude Code 版には JSON と Markdown の編集後に[自動で lint するフック](skills/kumu-slides/references/lint.md#lint-in-a-file-hook)も含まれる。指摘があっても編集は止まらない。フックには Node.js と `lint --hook` 対応の `kumu` CLI が PATH 上に必要。

```sh
claude plugin marketplace add mats16/kumu && claude plugin install kumu@kumu   # Claude Code（セッションの中では /plugin install kumu --marketplace mats16/kumu）
codex plugin marketplace add mats16/kumu && codex plugin add kumu@kumu         # Codex
pi install npm:@mats16/kumu                                                    # pi（npm のパッケージ。中の kumu コマンドは pi の中に置かれ、PATH には入らない）
```

pi のスキルは 0.5.1 の次の npm リリースから利用できる（0.5.1 には含まれない）。すでに pi へ入れた場合は、リリース後に `pi update npm:@mats16/kumu` で更新する。

| スキル | 使うとき |
|---|---|
| [skills/kumu-canvas](skills/kumu-canvas/SKILL.md) | `canvas/v1` のホワイトボードとマインドマップ。スライドと共通の記法で書き、HTML で操作、画像で確認する |
| [skills/kumu-core](skills/kumu-core/SKILL.md) | Canvas・Slides・Docs で画像を共有し、過去の資料を探す。調査中に出典と主張を台帳（`refs.json`）に記録し、検証・統合する |
| [skills/kumu-slides](skills/kumu-slides/SKILL.md) | スライドを JSON で書き、lint と WebP の画像で確かめ、頼まれたら Google Slides に反映する。部品・テーマ・lint の規則・Web ページへの埋め込みも [references](skills/kumu-slides/references) にある |
| [skills/kumu-slides-composers](skills/kumu-slides-composers/SKILL.md) | `default`・`sharp` を継ぎ、チームの既定・会社の部品を型付きの `composer.ts` に書いて見本のデッキで確かめる |
| [skills/kumu-docs](skills/kumu-docs/SKILL.md) | フロントマター付き Markdown を書き、lint・render・html・live で手元を確かめ、Google Docs に組んで check で照合する |
| [skills/kumu-recipes](skills/kumu-recipes/SKILL.md) | 用途別のレシピを選択・管理し、修正内容を記録して dreaming で改善案を検討する |
| [skills/kumu-review](skills/kumu-review/SKILL.md) | 読み手が画像から理解した内容を、依頼・出典・レシピと照合し、編集せずに指摘を返す |
| [skills/kumu-arena](skills/kumu-arena/SKILL.md) | 読み手の理解が変わる選択肢があるとき、構成・共通レイアウト・個別の図解を判断ごとに比較。[実行条件・候補数・生成者・審査者の設定](skills/setup-kumu/SKILL.md#arena-preferences) |
| [skills/kumu-prototype](skills/kumu-prototype/SKILL.md) | 同じ根拠で異なる見せ方を試作し、描画した候補を再生成せず Arena で比較する |
| [skills/kumu-help](skills/kumu-help/SKILL.md) | 作業は開始せず、目的に合うスキルや使い方を依頼例とともに案内する |
| [skills/setup-kumu](skills/setup-kumu/SKILL.md) | 導入状況を診断し、初期設定やモデル・推論量の選択を支援する |
| [skills/kumu-mode](skills/kumu-mode/SKILL.md) | 比較資料・提案・ワークショップ・中断した作業の再開など、目的に合わせて13種類の手順から選ぶ |

部分的な依頼なら、[構成案](skills/kumu-storytelling/SKILL.md)、[数値の検算](skills/kumu-number-check/SKILL.md)、[役職別の初見レビュー](skills/kumu-reader-review/SKILL.md)、[日本語の表現チェック](skills/kumu-japanese-review/SKILL.md)、[発表の時間配分](skills/kumu-rehearse/SKILL.md)などの専門スキルを直接呼び出せます。これらの確認だけで公開はしません。相互参照があるので、スキルはまとめて導入してください。

Claude プラグインと Live チャットには `kumu-agent` が含まれます。スキルのコピーや MCP では専用エージェントを登録せず、[共通指示](skills/kumu-mode/worker.md)を配布します。許可された委任・再委任ごとに最初に読むよう指示しますが、実行時に強制するものではありません。

[レシピの評価と dreaming](skills/kumu-recipes/references/feedback.md) で改訂ごとの結果を比較し、改善案を作れます。`kumu feedback stats` は個人用、`--root-dir <project>` を付けるとプロジェクト内だけを集計します。

[個人用レシピ](skills/kumu-recipes/references/recipes.md)は `~/.kumu/recipes/<名前>/RECIPE.md` に置きます。`kumu recipes list` は frontmatter だけを読みます。チームのレシピも含めるときは `--root-dir <プロジェクト>` を付け、同じ指定で `kumu recipes read <ID>` を実行すると選んだ本文を読めます。

Codex では `$kumu-mode`、pi では `/skill:kumu-mode`、Claude Code では `/kumu-mode`（プラグイン版は `/kumu:kumu-mode`）で呼び出せます。例：「このメモから顧客向けの説明資料を作って。2案を同じ事例で比較し、まず構成案で止めて」。エージェントが必要な手順とスキルを選びます。実行定義の登録や MCP の設定は不要です。

```sh
kumu configure                                                        # 著者情報・著作権表示・Live の表示言語を対話形式で設定
kumu lint deck.json --copyright "© 2026 Example, Inc."               # JSON と配置の点検
kumu render deck.json --copyright "© 2026 Example, Inc." --out render   # p-01.webp …（800×450）
kumu plan deck.json --copyright "© 2026 Example, Inc."               # Google Slides に書き込まず、更新先と差分を確認
kumu apply deck.json --copyright "© 2026 Example, Inc."              # remote.google.fileId が指すデッキに反映
kumu lint doc.md                                                   # 文書の構造・テンプレート・配置の点検
kumu apply doc.md --copyright "© 2026 Example, Inc."               # 既存の Google Docs の本文を置き換える
kumu schema --brief                                                   # JSON（slides/v1）の早見表
```

`kumu --help` で目的別のコマンド一覧と実行例を、`kumu <コマンド> --help` で引数・オプション・環境変数を確認できる。CLI のメッセージは常に英語で表示される。ファイルを書くコマンド（`render`・`thumbnails`・`html`・`compare`・`inspect`）には `--out <フォルダ>` を渡す。終了コードは 0 が成功、1 が lint で要修正、2 がコマンドを動かせなかった。Google のトークンは `GOOGLE_OAUTH_ACCESS_TOKEN`、なければ `GOOGLE_APPLICATION_CREDENTIALS` か gcloud の ADC から取る。

## 開発

Bun 1.4.5 を使う（`.bun-version` と `packageManager` に固定）。ビューアーの生成結果は Bun のバージョンで変わるため、生成とテストには同じバージョンを使う。

Bun は TypeScript の入口を直接使う。Node 向けの公開パッケージは `bun run build:npm` で `dist/npm` に組む。リリースの手順と出すものは [docs/release.md](docs/release.md)。

```sh
bun install
bun test
bunx tsc --noEmit -p .
KUMU_WRITE_FIXTURES=1 bun test   # 意図して出力を変えたら fixtures/ の期待値を書き直す（PR に理由を書く）
bun run build:bin   # 単体バイナリ dist/kumu（Node も Bun も要らない）。sh tools/smoke_bin.sh dist/kumu で動かす
bun run build:npm   # 公開する npm パッケージ dist/npm（依存と @kumu/* をまとめた JS、型、wasm・テーマ）
bun run test:node   # dist/npm を pack した tarball を空のフォルダに入れ、Node・npx・bunx で動かす
KUMU_TEST_DRIVE_FOLDER_ID=<Drive のフォルダの ID> bun test packages/cli/test/live.test.ts   # 本物の Google で組む（渡したときだけ。docs/live-check.md）
KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts   # 描画を直して Google との差が減ったら、期待値を書き直す（docs/compare.md）
```
