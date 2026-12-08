# kumu

[English](README.md) | 日本語

オフィス文書（スライドと文書）を宣言的に作る。

宣言的に書いたスライドの JSON を、手元の SVG と Google Slides の両方に組むライブラリ。[AI Desk Tools](https://github.com/mats16/ai-desktools) の `build-slides` が使う。

| パッケージ | 中身 |
|---|---|
| `kumu` | JSON のページ（`slides/v1`）を解いて配置し、SVG・WebP・`index.html` に描くか、Google Slides に組む。CLI は `kumu` |
| `kumu-core` | 公開しない共通の部分（字幅の表、和文の改行、BudouX、色のコントラスト、偶数への丸め） |

`kumu-docs` は `doc.md`（markdown）を Google Docs に組み、組んだ文書を点検して元の文書と照らす。CLI は `kumu-docs`。npm にはまだ公開しない。頭に `apiVersion: docs/v1` と書いた `doc.md` を渡せば、`kumu` でも同じコマンド（`new`・`build`・`check`・`init`）が動く（[packages/docs/README.md](https://github.com/mats16/kumu/blob/main/packages/docs/README.md)）。

手元の描画は、行を決めてから描く。CLI は書体のファイルの字幅で、ブラウザー（`kumu/viewer`・`index.html`）は読み込んだ Web フォントを測って決める。アプリはライブラリと JSON だけで描ける。組んだデッキを見せるだけなら、ページは `kumu/viewer`（`mountViewer`・`createRenderer`）だけを読む。`kumu/compile`（`compileDeck`）はブラウザーの中でページの JSON を組むときだけ読む（[docs/rendering.md](docs/rendering.md)）。ページにその書体の `@font-face` がなければ、ブラウザーのライブラリが Google Fonts から取る（`createRenderer({ webFonts: false })` で止める）。Google に組むとき（`new`・`build`・`plan`）は、CLI が書体のファイルで決めた行の切れ目に改行（`\v`）を入れて渡すので、Google の行も手元の行になる。そのため、書体を取れなければ止まる。仕組みと測った値は [docs/rendering.md](docs/rendering.md)。

使い方（JSON で組み、画像で確かめる流れ）と仕組み（配置の決め方、和文の改行、SVG と Google Slides がそろう理由、composer で組み方や部品を足す方法）を説明するスライドは <https://mats16.github.io/kumu/>。このリポジトリ自身で [docs/architecture](docs/architecture/deck.json) から組んでいる。[ビルドと Pages の設定手順](docs/architecture/README.md)。

## 今の段階

`kumu` は ai-desktools の Python の実装（`build_slides.py`）を移して始めたが、もう Python には合わせない。解いた形・止める文・組む要求・presentations.get の形は、このリポジトリの期待値（`fixtures/`。`KUMU_WRITE_FIXTURES=1 bun test` で書き直す）と比べる。正式リリースまでは、ページのハッシュと appProperties のキーを変えても古い形を読まない。古いキーだけのデッキ・文書の次の build は画面での修正を確かめないので、画面で直したものは先に原稿へ戻す。残りの作業は issue #12。

## 入れ方

`v0.2.0` から、パッケージ名と CLI 名は `dslides` ではなく `kumu`。`v0.1.1` までの配布物は `dslides`（`v0.1.0-rc.2` までは `d2slides`）のまま。

npm のパッケージは `v0.2.1` から `@mats16/kumu`（ライブラリと `kumu` コマンド。`npm i -g @mats16/kumu` か `npx -p @mats16/kumu kumu`）。

[GitHub Releases](https://github.com/mats16/kumu/releases) の単体バイナリを使える。macOS arm64・Linux x64・arm64 向けで、Node も Bun も要らない（[macOS でのダウンロード](docs/release.md#macos-でのダウンロード)）。

```sh
uvx kumu --version            # uv がある環境（PyPI の wheel。中身は Node も Bun も要らない単体バイナリ）
pip install kumu              # pip しかない環境（pipx run kumu でもよい）
```

PyPI の wheel は macOS arm64・Linux x64・arm64（glibc）向け。rc は TestPyPI に出す予定で、公開後は `uvx --default-index https://test.pypi.org/simple/ --from kumu==<版> kumu` で使える（[公開手順](docs/release.md)）。

## 使い方

kumu を使うのは主に AI エージェント（Claude Code など）。書き方・確かめ方・公開の手順は、エージェントに入れるスキルに書いてある。人が読んでもよい。

| スキル | 使うとき |
|---|---|
| [skills/kumu-slides](skills/kumu-slides/SKILL.md) | スライドを JSON で書き、lint と WebP の画像で確かめ、頼まれたら Google Slides に公開する。部品・テーマ・lint の規則・Web ページへの埋め込みも [references](skills/kumu-slides/references) にある |
| [skills/kumu-slides-composers](skills/kumu-slides-composers/SKILL.md) | 組み込みの composer（`default`・`sharp`）の選択や、チームの既定・会社の部品を型付きの `composer.ts` に書いて確かめる |
| [skills/kumu-docs](skills/kumu-docs/SKILL.md) | doc.md を書き、Google Docs に組んで check で確かめる |

```sh
kumu lint deck.json --copyright "© 2026 Example, Inc."               # JSON と配置の点検
kumu render deck.json --copyright "© 2026 Example, Inc." --out render   # p-01.webp …（800×450）
kumu build <Google Slides の URL> deck.json --copyright "© 2026 Example, Inc."   # 変わったページだけを組む
kumu schema --brief                                                   # JSON（slides/v1）の早見表
```

全部のコマンドと組むときの値（環境変数も）は `kumu --help` で、1 つのコマンドは `kumu <コマンド> --help` で出る。ファイルを書くコマンド（`render`・`thumbnails`・`html`・`compare`・`inspect`）には `--out <フォルダ>` を渡す。終了コードは 0 が成功、1 が lint で要修正、2 がコマンドを動かせなかった。Google のトークンは `GOOGLE_OAUTH_ACCESS_TOKEN`、なければ `GOOGLE_APPLICATION_CREDENTIALS` か gcloud の ADC から取る。

## 開発

Bun 1.4.5 を使う（`.bun-version` と `packageManager` に固定）。ビューアーの生成結果は Bun のバージョンで変わるため、生成とテストには同じバージョンを使う。

Bun は TypeScript の入口を直接使う。Node 向けの公開パッケージは `bun run build:npm` で `dist/npm` に組む。リリースの手順と出すものは [docs/release.md](docs/release.md)。

```sh
bun install
bun test
bunx tsc --noEmit -p .
KUMU_WRITE_FIXTURES=1 bun test   # 意図して出力を変えたら fixtures/ の期待値を書き直す（PR に理由を書く）
bun run build:bin   # 単体バイナリ dist/kumu（Node も Bun も要らない）。sh tools/smoke_bin.sh dist/kumu で動かす
bun run build:npm   # 公開する npm パッケージ dist/npm（依存と kumu-core をまとめた JS、型、wasm・テーマ）
bun run test:node   # dist/npm を pack した tarball を空のフォルダに入れ、Node・npx・bunx で動かす
KUMU_LIVE_FOLDER=<Drive のフォルダの ID> bun test packages/slides-google/test/live.test.ts   # 本物の Google で組む（渡したときだけ。docs/live-check.md）
KUMU_UPDATE_COMPARE=1 bun test packages/slides-google/test/compare.test.ts   # 描画を直して Google との差が減ったら、期待値を書き直す（docs/compare.md）
```
