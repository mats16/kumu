# 同梱した依存の許諾（#38）

npm の tarball・単体バイナリ・wheel に入れた依存の許諾の表示と、LGPL・MPL の義務の満たし方。配る物の `THIRD_PARTY_LICENSES.md` は `tools/licenses.ts` が組む。npm の依存の許諾のファイルに、`tools/licenses/<名前>-<版>.txt` の補いを足したものである。法的な助言ではなく、確かめた事実と決めたことの記録である。

## 補いのファイル

| ファイル | 中身 | 作り方 |
|---|---|---|
| `resvg-wasm-2.6.2.txt` | MPL-2.0 の本文と、wasm に入っている Rust のクレート 107 個（ソースの著作権の行を含む）・Rust の標準ライブラリ | `gen_notices.ts` |
| `webp-1.5.0.txt` | libwebp と Emscripten 2.0.34 の実行時の部品（musl・libc++・libc++abi・compiler-rt）のソースにある著作権の行と本文 | `gen_notices.ts` |
| `gcc-13.1.0-ubuntu.txt` | Bun の GNU Linux sysroot に入る Ubuntu GCC パッケージの copyright 原文（両 CPU で同一） | 下の「GCC ランタイム」 |
| `bun-1.4.5.txt` | Bun の LICENSE.md と、その表に抜けている部品、各部品のソースにある著作権の行と本文 | `gen_notices.ts` |
| `budoux-0.9.3.txt` | npm に入っていない LICENSE | 手で置いた |
| `saxes-6.0.0.txt` | npm に入っていない LICENSE | 上流の v6.0.0 タグから取得 |
| `resvg-wasm-2.6.2.Cargo.lock` | resvg-js v2.6.2 を組んだときの依存の版（組み直したもの） | 下の「resvg-wasm」 |
| `sources.json` | 対応するソースの写しの中身 | `gen_notices.ts` |

補いのファイルの先頭にある `SPDX-License-Expression[ <target>]: <式>` は、その依存が持ち込む許諾全部の式である。`licenses.ts` は、これを package.json の `license` より優先して使う。

`@resvg/resvg-wasm`・`@jsquash/webp` を上げるときは、先に `gen_notices.ts` の `RESVG`・`WEBP` の版、ソースの commit・toolchain と resvg の lock を調べ直して更新する。インストール済みの版と固定情報が違えば生成を止め、補いのファイルがない版は packaging でも止める。その後、または Bun を上げたときに、`GITHUB_TOKEN=$(gh auth token) bun tools/gen_notices.ts` を回す（GitHub と crates のプロキシへのネットワーク、cargo が要る。数分かかる）。差分を読んでから入れる。Bun の `scripts/build/deps` に、`C_SPDX` の表にない依存が増えていれば止まる。その依存の許諾を読んで表に足す。原文のないクレートでも止まる。crate とリポジトリのどちらにも原文がなく、Cargo.toml の許諾が 1 つだけなら、SPDX の本文で補う（著作権者を推測して補うことはしない。safer-bytes・selectors がこれに当たる）。

`bun-<版>-ports.json` は、上流 LICENSE.md の全 GitHub・npm 参照と、許諾原文を取得する commit・npm の版の棚卸しである。明示された commit・版を優先し、指定がないものは Bun のタグの日時以前の commit・npm の版に固定する。移植元の実装の版を証明するものではなく、ソース内の個別表示と併せて著作権・許諾原文を保存する。

### resvg-wasm

- resvg-js の `v2.6.2` のタグには Cargo.lock がない（git には yarn.lock しかない）。だから、wasm の文字列から推さずに依存を解き直した。タグの時刻（2024-03-26T13:32:20Z）より前に出た版のうち、同じ互換の範囲で最も新しいものに `cargo update --precise` で固定した。今は yank されている版（futures 0.3.30・rgb 0.8.37 など）は、lock を直に書き換えた。
- `Cargo.toml` の `woff2` はブランチを指しているので、wasm に残るパス（`git/checkouts/woff2-rs-…/88cce4c`）の commit に固定した。resvg は `zimond/resvg` の `3495d870` である。
- 突き合わせ：wasm にはパニックのメッセージのため、`registry/src/index.crates.io-…/<クレート>-<版>/` のパスが 38 個残っている。そのすべてが、組み直した lock の `cargo tree -p resvg-js --target wasm32-unknown-unknown -e normal,no-proc-macro` に同じ版である。`gen_notices.ts` は毎回これを確かめ、ずれたら止まる。wasm の producers の節には `rustc 1.76.0-nightly (d86d65bbc 2023-12-10)` と `wasm-bindgen 0.2.92` がある。これはタグの `rust-toolchain`（`nightly-2023-12-11`）とも合う。
- 表示には、wasm に残らないクレート（パニックしないもの）も含めて、依存のグラフ全部を載せる。proc-macro とビルドの時だけのものは除く。

### @jsquash/webp

`codec/LICENSE.codec.md`（libwebp の BSD-3-Clause）は npm に入っていて、もう拾えていた。足したのは、wasm と JS の glue に入る Emscripten の実行時の部品である。版は jSquash の `packages/webp/codec/Makefile`（libwebp `d2e245ea`）と `tools/build-cpp.sh` の既定値（emsdk 2.0.34）から取った。

### Bun 1.4.5

Bun の LICENSE.md は、ライブラリの表と JavaScriptCore の節だけで、原文を含まない。表にない部品もある。`gen_notices.ts` は、`bun-v1.4.5` のタグの `scripts/build/deps/*.ts` から依存と commit を読み、3 つの target に入るものの原文を集める。依存の記述だけでなく、リンクの flags と CI の sysroot が持ち込む静的ランタイムも数える。

- C・C++ の依存：boringssl、brotli、c-ares、hdrhistogram（表にない）、highway、libarchive、libdeflate、libjpeg-turbo（README.ijg も）、libspng、libwebp、ls-hpack（同梱の xxhash も）、ls-qpack、lsquic、mimalloc、picohttpparser、tinycc、zlib-ng、zstd。libuv は Windows だけなので入れない。
- WebKit（`d6375c72`）：JavaScriptCore の COPYING.LIB（LGPL-2）、WebCore の LICENSE-APPLE・LGPL-2・LGPL-2.1、WTF の同梱物（LLVM・dragonbox・libc++・simde・simdutf）。
- Linux だけ：GCC 13.1.0 の libstdc++・libgcc（`GPL-3.0-or-later WITH GCC-exception-3.1`。下の「GCC ランタイム」）、ICU 78.3（WebKit の `icu/source.json`。macOS は OS の libicucore を使う）、SQLite 3.54.1（静的に入れるのは Linux だけ）。
- Rust：Bun 1.4 は Rust で書かれている。`cargo tree -p bun_runtime --target <triple> -e normal,no-proc-macro` のうち、ワークスペースの外にあるクレート（64 個）を載せる。LICENSE.md の表にないもので、MPL-2.0 の cssparser・selectors・dtoa-short も入っている。標準ライブラリは nightly-2026-09-15 をソースから組んだものである。
- `--compile` の単体バイナリは Bun の実行ファイルそのものを含む。だから、Bun のビルドの道具（`bun lint`・`bun fmt` の移植元など）の表示も、LICENSE.md のまま載せる。
- workspace 内と上流の移植元のコード：`src/` と `packages/bun-usockets`・`packages/bun-uws` の許諾ファイル、著作権・許諾コメントも集める。Bun 自身の MIT だけでは、glob の移植元などの著作権表示は満たせない。さらに上流 LICENSE.md の全 GitHub・npm 参照の原文と、`src/node-fallbacks/bun.lock` の推移的な npm 依存の許諾も集める。

### GCC ランタイム

Bun の `scripts/build/flags.ts` は、Linux GNU で `-static-libstdc++`・`-static-libgcc` を渡す。これらは `scripts/build/deps` の表や Cargo のグラフには出ない。`scripts/build/ci-images/spec.ts` の `glibcSysroot.gccDebs` が固定するアーカイブを調べると、両 CPU とも `libstdc++-13-dev`・`libgcc-13-dev` は `13.1.0-8ubuntu1~20.04.2` だった。公式 Linux x64 Bun の ELF の `.comment` にも同じ GCC の版と、静的 libstdc++ のプローブが残っていた。

- 取得元：`https://github.com/oven-sh/WebKit/releases/download/gcc-13-focal-debs/gcc-13-focal-<amd64|arm64>.tar.gz`。
- SHA-256：amd64 は `a2b3b6e10b175bbaaefeb3e9e703ca26a97ed6c1f19ca842d3e0b0c8f941e65b`、arm64 は `be19db90d94c52c6061280bbadcaad9b09db1e9f2e77a12f8c18c5425d2eb056`。両方とも Bun の固定値と一致した。生成時も upstream の値と照合し、変わっていれば点検を求めて止まる。
- 保存した原文：`gcc-13-base` の `/usr/share/doc/gcc-13-base/copyright`（SHA-256 `8ba50f4dfe8dadecf284eded29df23e05824a417e814b86b113b4c924a795bd5`）。amd64・arm64 で同一だった。GCC 全体の説明も含むが、コンパイラ全体が実行形式に入るという意味ではない。
- `gen_notices.ts` はこの原文に加え、GCC 13.1.0 の固定 commit `cc035c5d8672f87dc8c2756d9f8367903aa72d93` の GPL・GCC Runtime Library Exception、libgcc・libstdc++ の実装・ヘッダーと demangler の個別表示を集める。

Linux のバイナリと wheel にだけ GCC の式を足す。macOS の C++ ランタイムは OS の共有ライブラリなので、この項は足さない。GCC Runtime Library Exception 3.1 は、対象ランタイムと Independent Modules を組み合わせた実行形式の配布を認める追加許諾であり、kumu 本体の MIT は変えない。GNU の GPL と例外の原文は表示に同梱する。

## 配る物ごとの SPDX の式

`licenses.ts` が、補いのファイルと npm の `license` を AND でつなぐ。括弧を外して平らにし、同じ項を 1 つにして、`THIRD_PARTY_LICENSES.md` の先頭に書く。

| 配る物 | 式の出どころ | 使うところ |
|---|---|---|
| npm の tarball | `SPDX-License-Expression: …`（kumu の MIT、npm の依存、resvg-wasm と webp の補い） | `dist/npm/package.json` の `license`（`build_npm.ts`） |
| 単体バイナリ | `SPDX-License-Expression <target>: …`（上に Bun を足したもの。Linux は ICU と SQLite の `blessing` も） | `THIRD_PARTY_LICENSES.md` の先頭 |
| wheel | 単体バイナリと同じ target の式 | METADATA の `License-Expression`（`build_wheel.py`）。release.yml が `packaging` の `canonicalize_license_expression` で確かめる |

2 つから選べるもの（jszip の `MIT OR GPL-3.0-or-later`、zstd の `BSD-3-Clause OR GPL-2.0-only` など）は、選ばずに OR のまま書く。GPL だけの依存はない。

## LGPL：組み直せるようにする

単体バイナリは、Bun の実行ファイルに kumu の JS を足したものである。Bun は JavaScriptCore・WebKit（LGPL-2.0-or-later・LGPL-2.1-or-later）と tinycc（LGPL-2.1-or-later）を静的にリンクしている。だから、利用者がこれらを変えて組み直せるようにする。

`bun build --compile` が埋め込む実行環境は、次のとおりだった（2026-12-04、darwin-arm64、Bun 1.4.5）。確かめ方は次のとおり。Bun の実行ファイルの中の JavaScriptCore のエラー文（`Array length must be a positive integer of safe magnitude.`）を書き換え、ad-hoc で署名し直した。

- 書き換えた `bun` で、同じ OS・CPU 向けに `--compile` する（`--target` なし、または `--target=bun-darwin-arm64`）と、書き換えた `bun` が入る（取りに行かない）。
- 配布の `bun` に `--compile-executable-path <書き換えた bun>` を渡すと、渡した方が入る。
- 書き換えた `bun` で `packages/cli/src/slides.ts` を組んだ kumu は、`smoke_bin.sh` を通った。`BUN_BE_BUN=1 ./kumu t.js` では、書き換えた文が出た。
- 書き換えないとき（配布の `bun`）は、元の文のまま。

release.yml は `--compile-executable-path "$(command -v bun)"` を付け、埋め込む Bun を、その runner で走っている bun に決める。その `bun --revision` と SHA-256 は `bun-runtime-<target>.txt` にして、リリースに付ける。

組み直す手順は `THIRD_PARTY_LICENSES.md` の Bun の節（`gen_notices.ts` が書く）にある。

1. Bun の CONTRIBUTING.md の前提環境を整え、変えた WebKit で Bun を組む（Bun の LICENSE.md の手順。`sync-webkit-source` の後で変更する）。tinycc も変えるなら、写しを別の絶対パスに展開し、Bun の `patches/tinycc/tcc.h.patch` を `git apply` してから変更する。Bun のルートで `bun scripts/build.ts --profile=debug-local --build-dir=build/debug-local --local-deps=tinycc=<tinycc の絶対パス>` を走らせる。`--local-deps` では再取得と自動パッチが省略される。
2. 同じタグの kumu で、`bun build --compile --compile-executable-path <組んだ bun> packages/cli/src/cli.ts --outfile kumu` を走らせる。
3. `smoke_bin.sh` で確かめる。

2026-12-04 に手順 1 から 3 まで darwin-arm64 で通した。Bun のタグ `bun-v1.4.5`、保存した WebKit `d6375c72` と tinycc `05f0fafa` の写し、LLVM 23.1.7、Bun が指定する Rust nightly-2026-09-15 を使った。WebKit の `ArrayConstructor.h`・`ArrayPrototype.cpp` のエラー文と、tinycc の `tcc_new()` に識別メッセージを加えた。tinycc には先に Bun の `patches/tinycc/tcc.h.patch` を適用した。

写しを展開して使う場合は、Bun のルートで次のようにビルドする。`BUN_WEBKIT_PATH` が展開した WebKit を選び、`--local-deps` が変更した tinycc を再取得せずに選ぶ。`build-dir` は Bun のリポジトリ内に置く（外に置くと ninja の再構成がルートを見つけられない）。

```sh
BUN_WEBKIT_PATH=<WebKit の絶対パス> bun scripts/build.ts --profile=debug-local --build-dir=build/debug-local --local-deps=tinycc=<tinycc の絶対パス>
```

できた `build/debug-local/bun-debug` で `new Array(-1)` と `bun:ffi` の `cc()` を実行し、JSC と tinycc の両方の識別メッセージを確認した。その Bun を `--compile-executable-path` で埋め込んだ kumu でも、`BUN_BE_BUN=1` で同じ結果を確認し、`smoke_bin.sh` を通した。これは変更版での再ビルド・埋め込みの検証で、配布用バイナリをこの debug ビルドに置き換えるものではない。

## ファイルごとの著作権の表示（ソースを同梱せずに満たす）

BSD・MIT・zlib などが、実行形式の配布物に求めるのは、著作権の表示と、条件・免責の本文を添えることである。ソースそのものを添える必要はない。最上位の LICENSE・COPYING だけでは、ファイルごとの著作権者が足りないことがある（libarchive の COPYING は「各ファイルの表示に従う」とだけ書く）。そこで `tools/source_notices.ts` を使い、ソースから許諾の原文の塊を集める。集めた塊は条件や著作権者に分解せず、そのまま残す。

- 集める範囲は、配布物に入りうる部品の**ソース全部**である。コンパイルのグラフからは選ばない（ヘッダー・生成物・ほかの言語を取りこぼすため）。C・C++ の依存は、`scripts/build/deps` の commit のリポジトリ全体を読む。WebKit は JavaScriptCore・WTF・bmalloc、ICU は common・i18n・stubdata を読む。ほかに、Bun の `src/`・`packages/bun-usockets`・`packages/bun-uws`、polyfill の node_modules、Rust のクレート、libwebp と Emscripten の `system/lib`、npm にまとめる JS も読む。
- 除くのは、配布物に入らない場所だけである：試験（`test_data`・`test-data`・`testdata` を含む）・ベンチマーク・例・文書・`win32`（`NOT_SHIPPED`）。文字コードの試験用バイト列を本文として UTF-8 に変換しないよう、これらは読み込む前に除く。
- 本文は、許諾・NOTICE・PATENTS のファイル全体、README の License の節、許諾に触れるコメント全体から取る。コメントは拡張子や行数で切らない。コメントの外や未対応の記法の著作権表示も、途中の改行で著作権者を落とさないよう、空行で区切った段落ごと残す。
- 原文に許諾のキーワードがあることは、集める塊を選ぶためだけに使う。本文の終わりをキーワードから推定しない。例えば zlib の条件は「次の制限に従う」の後に続くが、条件の段落自体に license などの単語があるとは限らない。
- 部品ごとに `[B12]` のような番号で原文を指す。完全に同じ塊だけを共有し、補いのファイルの末尾に 1 度だけ書く。著作権の表示・条件・免責・句読点・住所・付録は全部残す。文字数による切り詰めや、本文と著作権者の分離はしない。同じ原文の集合を持つ部品は、見出しをまとめる。npm の tarball と wheel の圧縮で残りの繰り返しも小さくなる。
- npm の tarball の表示も同じように作る（`licenses.ts`。本文の番号は `[N12]`）。例えば pako の各ファイルにある「Jean-loup Gailly and Mark Adler」は、これで初めて入った。

大きさ（2026-12-04）は次のとおり。ソースのアーカイブは同梱しない。原文の塊を保守的に残すため、周囲の説明やデータ・コードが含まれる場合がある。

| | 補いのファイル | 配る `THIRD_PARTY_LICENSES.md` |
|---|---|---|
| npm の tarball | resvg-wasm 367 KB、webp 962 KB | 2.35 MB（gzip で 431 KB） |
| 単体バイナリ・wheel | 上に加えて Bun 9.64 MB | 12.0 MB（gzip で 1.79 MB。wheel は deflate で詰める） |

本文を切り詰めていた方式より増えるが、原文の完全一致で共有することで、意味を解釈して条件を落とす処理を不要にした。ソースのアーカイブを同梱するより小さく、重複は配布形式の圧縮でも抑える。

ソースを丸ごと同梱する案（native の依存と WebKit だけで、圧縮して約 480 MB）は採らない。LGPL・MPL が求めるソースは、下の写しのリリースで渡す。

限界：原文を保持する処理と、ソースから原文を集める処理は別である。許諾ファイル・コメント・README の許諾節・著作権表示のどれにも当たらない帰属の文は自動では拾えず、生成物の確認が必要である。また、Bun の WebKit・ICU は prebuilt で、写しのソースはそれを組んだ commit だが、prebuilt と同じバイト列から作ったことまでは確かめていない。

## 対応するソースの渡し方

LGPL-2.1 の 6(d) は、配る場所から同じように取れることを求める。他人の GitHub を示すだけでは、消えたときに満たせない。だから、同じリポジトリの GitHub Releases に写しを置く。

- `tools/licenses/sources.json` の `release`（今は `sources-bun-v1.4.5-resvg-v2.6.2`）という名前のリリースに、次のものと SHA256SUMS を置く。Bun 1.4.5 のタグ、oven-sh/WebKit の `d6375c72`（LayoutTests などの試験・ベンチマーク・ウェブサイトは除く）、tinycc の `05f0fafa`、MPL-2.0 の部品（resvg-js v2.6.2、zimond/resvg、woff2-rs、組み直した Cargo.lock、Bun の cssparser・selectors・dtoa-short の .crate）。
- Bun と resvg-wasm の版が変わらないあいだは、kumu のどの版も同じ写しを指す。版ごとに数百 MB を複製しない。一度置いた写しは書き換えない（sources.yml は、同じ名前のリリースがあると止まる）。
- 置くのは `.github/workflows/sources.yml`（手で回す。中身は `tools/archive_sources.sh`）。
- release.yml の `release` のジョブは、`sh tools/archive_sources.sh --check` で、このリリースが公開済みで、ファイルが揃っているかを確かめる。draft や欠けたファイルがあれば下書きのリリースを作らない。publish.yml の npm・PyPI のジョブはリリースから取るので、同じく止まる。
- kumu 自身のソース・`bun.lock`・`.bun-version` は、同じタグのこのリポジトリにある。

手元（2026-12-04）で `archive_sources.sh` を回したときの大きさは、合わせて約 510 MB だった。内訳は WebKit 389 MB、Bun 97 MB、resvg-js 18 MB、zimond/resvg 8.6 MB、tinycc 1.1 MB で、ほかは 1 MB 未満。GitHub Releases のファイル 1 つの上限（2 GiB）には収まる。

MPL-2.0 は、実行形式で配るときにソースの取り方を知らせることを求める（3.2(a)）。resvg-wasm と Bun の MPL のクレートは手を加えずに使っている。こちらのコードに MPL はかからない。取り方は表示に書き、写しは上のリリースにも置く。

## 既に配ったもの

公開済みの `v0.1.0-rc.2`（GitHub Releases と、publish.yml が出した npm の `d2slides@0.1.0-rc.2`）には、この表示がない。`v0.1.0-rc.1` は下書きのままである。

- npm：Rust のクレートと Emscripten の表示が抜けている。
- バイナリ：上に加えて、Bun の部品の原文、LGPL の本文、ソースの写しも抜けている。

次の版で置き換える。sources.yml で写しを置けば、それは rc.2 のバイナリの写しにもなる（Bun 1.4.5 と resvg-wasm 2.6.2 は同じ）。ただし、rc.2 の THIRD_PARTY_LICENSES.md と npm の `license` は後から書き換えられない。だから次の rc を出し、rc.2 は `npm deprecate` で新しい版へ案内する（権限のある人が行う）。

### elkjs 0.11.0

Canvas の配置に EPL-2.0 の elkjs を使う。Bun の環境判定、browser bundle の不要な外部 require、JavaScriptCore の globalThis を `patches/elkjs@0.11.0.patch` で補う。Bun はインストール時にこのパッチを適用する。版を上げるときはパッチと `tools/licenses/elkjs-0.11.0.txt` を更新し、Bun・Node の配布物・ブラウザーで検証する。npm には変更した worker と API のソース、パッチを `sources/elkjs/` に同梱する。スライド用 compile の依存には入れない。
