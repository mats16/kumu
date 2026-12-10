# 単体バイナリを PyPI に出し、uvx・pip で使えるようにする（計画）

Python と pip しかない環境でもスライドを組めるようにする計画。中身は、いまリリースに付けている `bun build --compile` の単体バイナリのまま変えない。OS・CPU ごとの wheel に入れて PyPI の `kumu` として出す。ruff と同じ形にする（ruff の wheel は、Rust のバイナリを `ruff-<版>.data/scripts/ruff` に置いているだけ）。

```sh
uvx --from "kumu==<PyPI に公開済みの版>" kumu render deck.json --out out   # uv がある環境
pip install kumu && kumu render ...    # pip しかない環境（pipx run kumu も同じ）
```

## 進み具合（2026-12-03）

- 済み：`tools/build_wheel.py`（と `build_wheel.test.ts`）、タグの点検の `tools/check_wheel.sh`、release.yml の `binary` のジョブで wheel を組んで確かめること、リリースへの添付、リポジトリ直下の `LICENSE` と npm の tarball への写し、release.md。
- 手元（darwin-arm64、Bun 1.4.5）で確かめた：`minos` は 13.0、リンクは `/usr/lib` の下だけ。バイナリは 94 MB、wheel は 42 MB。空の venv に pip 21.2（Python 3.9）で入れて `smoke_bin.sh` が通り、`uv pip install` と `uvx --from` でも動いた。`check_wheel.sh` は、わざと `macosx_12_0` にした wheel で落ちた。
- 済み（2026-12-04、#39）：publish.yml の `pypi`・`pypi-install` のジョブ（`tools/check_release_wheels.py` で確かめてから出す。リポジトリの変数 `PYPI_PUBLISH` が `true` のときだけ走る）、release.yml の `twine check --strict`（そのために METADATA に説明を入れた）、README、release.md の公開の手順と初回の設定。
- 済み（#38）：許諾表示と `License-Expression`、変更した WebKit・tinycc からのソースビルドの検証（[licenses.md](licenses.md)）。
- まだ：対応するソースの写しの公開、Linux の測定（最初の CI で `check_wheel.sh` が出す値を見る）、名前の確認と Trusted Publishing の登録、`PYPI_PUBLISH` を入れること（release.md の「初回だけ（PyPI・TestPyPI 側の設定）」）。

## 方針

- wheel にはバイナリと許諾のファイルだけを入れる。Python の起動用スクリプトは書かない。`.data/scripts/` に置いたファイルは、pip と uv が実行の権限を付けたまま、venv の `bin/` に入れる。
- 1 つのタグから、npm の tarball と単体バイナリと同じ CI で wheel を組む。バイナリは組み直さず、release.yml の `binary` のジョブで組んだものを詰める。
- sdist は出さない。対応していない OS・CPU（Windows・Intel の Mac・musl の Linux）では、pip と uv が「合う配布物がない」と言って止まる。それでいい。
- 初回の実行時に GitHub からバイナリを取る小さな Python パッケージにはしない。社内のネットワークで GitHub が閉じていると動かないし、checksum の確認も自分で書くことになる。
- prerelease（版に `-` があるもの）は TestPyPI に、正式な版だけを PyPI に出す（「prerelease の扱い」）。

## 前提：同梱した依存の許諾の義務を満たす（#38）

[licenses.md](licenses.md) にまとめた。resvg-wasm の Rust のクレート、Emscripten、Bun の部品の原文を `THIRD_PARTY_LICENSES.md` に追加し、配る物ごとの SPDX の式を npm の `license` と wheel の `License-Expression` に入れた。変更した WebKit・tinycc から Bun と kumu をソースビルドして動かす検証も通した。ファイルごとの著作権の表示を含め、原文の塊を部品のソース全体から集めて載せた（ソースのアーカイブは同梱しない。licenses.md の「ファイルごとの著作権の表示」）。対応するソースの写し（sources.yml）を公開するまで、公開作業へは進めない。release.yml の自動チェックはソースリリースが公開済みかとファイル名を確認するもので、表示の完全性を証明するものではない。publish.yml の `pypi` のジョブは #39 で追加済みだが、前提が済むまで `PYPI_PUBLISH` を入れず、走らせない。

## wheel の中身

ファイルの名前は `kumu-<PEP 440 の版>-py3-none-<プラットフォーム>.whl`。

```
kumu-0.1.0.data/scripts/kumu        # 単体バイナリ（zip の属性で 0755）
kumu-0.1.0.dist-info/METADATA            # Metadata-Version 2.4、Name、Version、Summary、Project-URL、License-Expression、License-File
kumu-0.1.0.dist-info/WHEEL               # Wheel-Version: 1.0、Root-Is-Purelib: false、Tag: py3-none-<プラットフォーム>
kumu-0.1.0.dist-info/licenses/LICENSE
kumu-0.1.0.dist-info/licenses/THIRD_PARTY_LICENSES.md   # binary のジョブで作る --binary 版
kumu-0.1.0.dist-info/RECORD              # 各ファイルの sha256（urlsafe base64、= なし）と大きさ
```

`License-Expression` は、本体の許諾ではなく、その wheel に入っているもの全部（Bun の LGPL、resvg-wasm の MPL-2.0 なども）の許諾を表す。`licenses.ts` が `THIRD_PARTY_LICENSES.md` の先頭に target ごとの式を書き、`build_wheel.py` がそれを写す（[licenses.md](licenses.md)）。release.yml は、その式が `packaging` の SPDX の検証を通ることを確かめる。`License-File` には `LICENSE` と `THIRD_PARTY_LICENSES.md` の両方を書く。

版は PEP 440 に書き換える。`0.1.0` → `0.1.0`、`0.1.0-rc.1` → `0.1.0rc1`、`-beta.N` → `bN`、`-alpha.N` → `aN`。それ以外の `-` は止める。

wheel の大きさは、darwin-arm64 で 94 MB のバイナリを deflate で詰めて 42 MB だった。PyPI のファイル 1 つの上限（既定 100 MB）には収まる。

## プラットフォームのタグ

| バイナリ | タグ |
|---|---|
| `kumu-darwin-arm64` | `macosx_13_0_arm64`（測った） |
| `kumu-linux-x64` | `manylinux_2_28_x86_64`（まだ測っていない） |
| `kumu-linux-arm64` | `manylinux_2_28_aarch64`（まだ測っていない） |

タグは「この環境なら動く」という約束になる。下限を実際より低く書くと、古い環境に入るが起動しない。だから当て推量はしない。測った値を `build_wheel.py` に固定で書き、CI で毎回バイナリの実際の要求と比べ、ずれたら落とす。Bun の版を上げてずれたら、そこで測り直して書き直す。

- **Linux のタグの選び方**：pypa のコンテナがある下限（`manylinux2014`＝2.17、`manylinux_2_28`、`manylinux_2_34`）のうち、測った要求を満たすいちばん低いものにする。コンテナで動かして確かめられるからである。いまの 2.28 は、手元にあった Bun 1.2.20 の linux-x64 が `GLIBC_2.25` まで、`NEEDED` は libc・libpthread・libdl・libm・ld-linux だけだったことからの見込みで、1.4.5 の値は最初の CI で確かめる。
- **Linux**：manylinux は glibc の版だけでなく、外部の共有ライブラリとそのシンボルの版も含めた約束になる。だから `GLIBC_` の最大の版だけでは決めない。`auditwheel` が `.data/scripts/` の実行ファイルを見るかに頼らず、`tools/check_wheel.sh` で方針を直接当てる。`readelf -d` の `NEEDED` が manylinux の許すライブラリ（libc・libm・libpthread・libdl・librt・ld-linux など）だけであること、`objdump -T` の `GLIBC_` の版がタグの下限以下であることを確かめる（libstdc++ が要るようになったら、`GLIBCXX_`・`CXXABI_` も比べる。いまは `NEEDED` に入った時点で落ちる）。
- **Linux の下限の環境で動かす**：Ubuntu 24.04 の runner で動くだけでは、古い環境で動くかは分からない。宣言したタグと同じ下限の pypa の manylinux のコンテナ（`quay.io/pypa/manylinux_<x>_<y>_<arch>`）で、wheel を venv に入れて `smoke_bin.sh` を通す。
- **macOS**：`otool -l` の `LC_BUILD_VERSION` の `minos` をタグにする。dyld はこれより古い macOS では起動を拒むので、タグと実際の要求がずれる心配は少ない。それでも CI で `minos` を読み、固定のタグと同じかを比べる。`otool -L` で、リンクしているのが `/usr/lib` と `/System` の下だけであることも確かめる。

## prerelease の扱い

PyPI に正式な版がまだなければ、`pip install kumu` と `uvx kumu` は版を書かなくても rc を選ぶ（rc だけの配布物で、pip と uv の両方で確かめた）。正式な版が出た後も、利用者が pip の `--pre` や uv の `--prerelease allow` を付ければ、rc が入る。

そこで、版に `-` があれば TestPyPI に、なければ PyPI に出す。npm の `next` の dist-tag と役は同じで、試す人だけが入れる。

```sh
uvx --default-index https://test.pypi.org/simple/ --from "kumu==<TestPyPI に公開済みの PEP 440 の版>" kumu --version
```

PyPI の最初の版は、その時点の正式なリリースの版にする。上の版の指定は、選んだ索引に実際に公開した版に置き換える。

## 手順

1. **測る・確かめる**：
   - 手元と CI の 3 つの runner で、`minos`・`NEEDED`・シンボルの版を出し、Bun 1.4.5 の値を `build_wheel.py` に書く（darwin-arm64 は済み。Linux は最初の CI の `check_wheel.sh` の出力で確かめ、2.28 より下げられるなら下げる）。
   - PyPI と TestPyPI に `kumu` という名前が空いているかを確かめる。
   - `License-Expression` を入れた wheel を `pip`・`uv` で入れ、`twine check` を通す（式が SPDX として通ることは release.yml が `packaging` で確かめる）。TestPyPI に上げて、PyPI の検証も通ることを見る。
2. **`tools/build_wheel.py`**（済み）：`python3 tools/build_wheel.py <バイナリ> <target> <package.json の版> <出力先>` で wheel を 1 つ組む。
   - 標準ライブラリ（`zipfile`・`hashlib`・`base64`）だけで書く。tools/ には Python の書き出し用スクリプトがすでにあるし、Bun と Node には zip を書く API がない。
   - target からタグを引き、版を書き換え、RECORD を最後に書く。
   - 入ってきた値は検証して止める（target が表にない、版が書き換えられない、許諾のファイルがない）。
3. **release.yml の `binary` のジョブ**（済み）：`smoke_bin.sh` の後で wheel を組み、確かめる。
   - タグの点検：`sh tools/check_wheel.sh <wheel>`（Linux は `NEEDED` と `GLIBC_`、macOS は `minos` と `otool -L`）。
   - `python3 -m venv` の空の venv に `pip install --no-index <wheel>` で入れ、`sh tools/smoke_bin.sh <venv>/bin/kumu <版>` を通す（pip が入れた実行ファイルで、いまと同じ点検をする）。
   - Linux は、下限の manylinux のコンテナでも同じく venv に入れて `smoke_bin.sh` を通す。
   - `astral-sh/setup-uv` で uv を入れ、`uvx --no-index --from <wheel> kumu --version` が版を返すことを確かめる。
   - wheel を `bin-<target>` の artifact に加える。
4. **release.yml の `release` のジョブ**：変えるところはない（`dist/release/*` を全部 `SHA256SUMS` に入れてリリースに付けるので、wheel もそこに入る）。`chmod +x kumu-*-*64` は wheel の名前（`kumu-…`）には当たらない。
5. **publish.yml に `pypi` のジョブを足す**（済み。走らせるのは前提が済んでから）：`id-token: write`。版に `-` があれば環境 `testpypi`、なければ `pypi` を使う。
   - リリースから `*.whl` と `SHA256SUMS` を取る。`SHA256SUMS` には npm の tarball やバイナリも載っているので、npm のジョブと同じく `sha256sum --check --ignore-missing` で確かめる。
   - `--ignore-missing` は、取れなかったファイルを黙って飛ばす。だから wheel が 3 つちょうどあること、名前がタグを書き換えた版と 3 つのプラットフォームのタグに合うことも確かめる。
   - `pypa/gh-action-pypi-publish` で出す（TestPyPI なら `repository-url: https://test.pypi.org/legacy/`）。
   - npm のジョブとは並べて走らせ、片方が落ちてももう片方は止めない。
6. **Trusted Publishing**：PyPI と TestPyPI は、パッケージがまだなくても「pending publisher」として登録できる（npm と違って、初回のトークンは要らない）。それぞれに、リポジトリ・`publish.yml`・環境（`pypi`・`testpypi`）を、権限のある人がブラウザーで登録する。GitHub 側には環境 `pypi` と `testpypi` を作る。
7. **文書**：
   - [release.md](release.md)（表と手元での確かめ方は済み）：出すものの表に wheel を足す。手元での確かめ方（`bun run build:bin && python3 tools/build_wheel.py … && uvx --from …`）、prerelease は TestPyPI に出すこと、PyPI と TestPyPI の初回の設定を書く。
   - README：入れ方に `uvx` と `pip install` を足す。`uvx` には uv が要ることと、pip しかなければ `pip install` か `pipx run` を使うことを書く。
   - この文書は、実装したら計画の部分を消し、release.md に吸収する。
8. **許諾**（済み）：リポジトリの直下に MIT の `LICENSE`（`Copyright (c) 2026 mats16`。ai-desktools と同じ持ち主なので、移植元の表示もこれで足りる）を置き、`tools/build_npm.ts` が `LICENSE` を npm の tarball にも写すようにする。npm の `license` も、wheel と同じ理由で、tarball に同梱したものの式を書く（`build_npm.ts`）。
9. **issue**：#12 に、前提の許諾表示の issue と、この作業の issue をつなぐ。PR はそれぞれ 1 つにする。

## 確かめること

- 手元（darwin-arm64）で `bun run build:bin` → `build_wheel.py` → 空の venv に `pip install` → `smoke_bin.sh` を通す。`uvx --from <wheel> kumu --version` も通す。
- `python3 -m zipfile -l <wheel>` で中身を見る。`pip install` の後で `<venv>/bin/kumu` に実行の権限があることも確かめる。
- CI で 3 つの wheel が組めて、タグの点検と、runner と下限のコンテナでの点検が通ること。
- わざと低いタグ（例：`manylinux_2_17`）を書いて、CI のタグの点検が落ちることを一度確かめる。
- 最初の rc を TestPyPI に出し、`uvx --index https://test.pypi.org/simple/ kumu@<版>` で入って動くことを確かめてから、正式な版を PyPI に出す。

## やらないこと・残ること

- Windows・Intel の Mac・musl（Alpine）。バイナリ自体を出していないので、使う人が出てから、バイナリと一緒に足す。
- x64 は [Bun 1.4 の CPU 要件](https://bun.sh/docs/installation#cpu-requirements) と同じく SSE4.2（Nehalem 以降）が必要。AVX2 は不要で、`-baseline` は同じバイナリの別名になっている。wheel の `x86_64` タグでは命令セットを区別できないので、pip・uv がインストールできても、SSE4.2 のない CPU・仮想マシンでは実行できない。
- `python -m kumu`。Python から呼ぶ人が出てから足す。
- 書体：render と html は、書体がキャッシュになければ Google Fonts から取る。ネットワークが閉じた環境では、`$KUMU_HOME/cache/fonts` に書体ファイルを置く。
- Google の認証：`auth.ts` は gcloud なしで動くが、認証情報の JSON を作る案内（`LOGIN`）は gcloud を前提にしている。Python しかない環境で Google Slides に上げるなら、`GOOGLE_OAUTH_ACCESS_TOKEN` で渡すしかない。gcloud のない環境での入手手段は、別の issue にする。ローカルの SVG・WebP・HTML には関わらない。
