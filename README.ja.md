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

仕組み（配置の決め方、和文の改行、SVG と Google Slides がそろう理由）を説明するスライドは <https://mats16.github.io/kumu/>。このリポジトリ自身で [docs/architecture](docs/architecture/deck.json) から組んでいる。[ビルドと Pages の設定手順](docs/architecture/README.md)。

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

```sh
kumu lint deck.json --copyright "© 2026 Example, Inc. All rights reserved."   # 点検（JSON・配置。--presentation <URL> で保存したデッキも。docs/lint.md）
kumu render deck.json --copyright … --out render              # p-01.webp …（既定は medium の 800×450、品質 80）
kumu render deck.json --copyright … --pages 3,5 --base64      # [{"page", "mimeType", "data"}]
kumu html deck.json --copyright … --out view                  # 1 つの index.html（file:// で開ける。書体は使う字だけの WOFF2）
kumu serve deck.json --copyright …                            # ブラウザーで開き、JSON を直すたびに描き直す（--no-open は URL を出すだけ）
kumu new <Drive のフォルダ> 20261204_名前 deck.json --copyright …  # deck.json のテーマで白紙の Google Slides を作って組む
kumu build <Google Slides の URL> deck.json --copyright …     # 変わったページだけを組む
kumu inspect <Google Slides の URL> --out src                 # 既存のデッキを読み出す（presentation.json・画像・ページの画像。テーマを書く材料）
kumu thumbnails <Google Slides の URL> --size large --lossless --out img
kumu compare deck.json --presentation <Google Slides の URL> --copyright … --out cmp   # Google の画像の大きさで手元を描いて比べる（cmp/google に保存）
kumu compare deck.json --google cmp/google/medium --copyright … --out cmp             # 保存した画像で比べ直す（Google を呼ばない）
kumu schema --brief                                           # JSON（slides/v1）の早見表
kumu render deck.json --copyright … --components ./components.ts --out render   # 足した部品（custom components）で組む（既定の形、会社の部品。docs/custom-components.md）
```

著作権表示（`--copyright`・`KUMU_COPYRIGHT`）と表紙の社名（`--company`・`KUMU_COMPANY`）は、組むたびに外から渡す。組み込みのテーマ（`blue`・`navy`・`white`）はどの会社でも使うので、どちらも持たない。テーマのファイルの `copyright`・`company` は任意で、そのテーマで組むデッキに決まった表示が要るとき（1 社のためのテーマなど）だけ書く。書いたときは、外から渡した値より優先する。

ほかの組むときの値も環境変数で渡せる（`--theme-file` → `KUMU_THEME_FILE`、`--assets` → `KUMU_ASSETS`、`--fonts` → `KUMU_FONTS`、`--components` → `KUMU_COMPONENTS`、`--browser` → `KUMU_BROWSER`。文書は `KUMU_DOCS_THEME_FILE`・`KUMU_DOCS_DEFAULT_THEME`・`KUMU_DOCS_LOGO`・`KUMU_DOCS_LANG`）。引数が環境変数に勝つ。何度でも渡せるものは、パスの区切り（`:`、Windows は `;`）で並べる。一覧は引数なしの `kumu` で出る。

ライブラリからは、JSON のファイルのパスか JSON の値をそのまま渡すと、1 つで開ける `index.html` の中身が返る（書体・画像・lint の結果を埋め込む。値で渡したときは、中のパスと `assetsDirs` をカレントディレクトリから解く）。

```ts
import { htmlSlides } from "@mats16/kumu";
const html = await htmlSlides("deck.json", { copyright: "© 2026 Example, Inc." });
const html2 = await htmlSlides({ apiVersion: "slides/v1", kind: "page", title: "見出し", body: [] });
```

ビューアーは、表示領域の左下に重ねた操作（前へ・ページ番号・次へ・⋮ のメニュー）を、マウスがその上にあるときだけ見せる（タッチ画面ではビューアーの中央を叩くと出し入れする）。キーは ← →・Home・End（ページ）、N（ノート）、L（レーザーポインター）、Shift+L（ペン。ペンの間はパネルにペンと消しゴムが出て、ペンを押すと赤・黒・青・緑から色を選べる）、E（書いた線を消す。ページを替えても消える）、C（点検）、F（全画面）、Esc（レーザー・ペンを止める）。タッチ画面で左右に払うか、ビューアーの左右 30% を叩く・クリックするとページを送り、払う間はページが指について動き、次のページが横から滑り込む（キーとボタンでは瞬時に替わる）。`#p12` でそのページを開く。

タイトルの位置や本文の領域、フッターの位置はテーマの `pageLayouts`・`footer` で変え、ページは `pageLayout` で版面を選ぶ（組み込みは `page`・`image-left`・`image-right` と、表紙の `cover`・扉の `divider`）。表紙や扉の装飾の画像は、版面の領域（`areas`）か、ページの背景（`background`。半透明の色を `overlay` で重ねる）に置き、画像は `"fit": "cover"` で枠を埋めて中央で切れる。テーマは領域に既定の中身（`content`。どの表紙にも出るロゴなど）を書け、表紙と扉のパターン（`cover`・`divider`）で版面・地の色・地の明るさを選べる。書き方と見本は [docs/slides-layouts.md](docs/slides-layouts.md) と `fixtures/parity/deck_layouts.json`。

このリポジトリを変えずに JSON の解釈を変えるには（塗りの箱を既定で四角にする、会社の `callout` の部品を足す、など）、呼ぶ側で custom components を渡す。`loadDeck`・`compileDeck` の `components`、CLI の `--components <パス>`。custom components は要素をレイアウトの前に組み込みの部品へ書き換えるので、自動レイアウトと、Google Slides と手元の SVG の一致は変わらない。書き方は [docs/custom-components.md](docs/custom-components.md)。

全部のコマンドは `kumu` を引数なしで動かすと出る。Google のトークンは `GOOGLE_OAUTH_ACCESS_TOKEN`、なければ `GOOGLE_APPLICATION_CREDENTIALS` か gcloud の ADC から取る。

AI エージェント（Claude Code など）にスライドを組ませるときは、利用者向けのスキル [skills/kumu-slides](skills/kumu-slides/SKILL.md) を入れる（JSON を書き、lint と WebP で確かめ、頼まれたら Google Slides に公開する）。文書は [skills/kumu-docs](skills/kumu-docs/SKILL.md)（doc.md を書き、Google Docs に組んで check で確かめる）。custom components（チームの既定や会社の部品）を作る・直すときは [skills/kumu-slides-custom-components](skills/kumu-slides-custom-components/SKILL.md)（型付きの components.ts を書き、tsc と見本のデッキで確かめ、ページを書く人に渡す）。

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
KUMU_LIVE_FOLDER=<Drive のフォルダの ID> bun test packages/slides/test/live.test.ts   # 本物の Google で組む（渡したときだけ。docs/live-check.md）
KUMU_UPDATE_COMPARE=1 bun test packages/slides/test/compare.test.ts   # 描画を直して Google との差が減ったら、期待値を書き直す（docs/compare.md）
```
