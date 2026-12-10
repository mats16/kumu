---
name: tune-svg-google
description: Tune the local rendering (scene-svg.ts, @kumu/core scene.ts) so the SVG matches the pages Google Slides draws - measure the pixel difference against the saved Google images in fixtures/compare, find which layer causes it, change one value at a time, and record the result. Use when asked 「SVG と Google の差を詰めて」「手元の描画を Google に合わせて」「compare の差を減らして」「このページの描画が Google と違う」, or when a rendering change moves the numbers in fixtures/compare/expected.json.
---

# 手元の SVG を Google Slides に合わせる

測り方と今の値は [docs/compare.md](../../../docs/compare.md)、行・ベースライン・書体の決まりと、これまでに測って決めた値は [docs/rendering.md](../../../docs/rendering.md) にある。先に読む。ここには、差を詰める作業の順番と、間違えやすい所だけを書く。

## 前提

- 比べる相手は `fixtures/compare/<見本>/{small,medium,large}` に保存した Google の画像。Google を呼ばずに何度でも測れる。見本は parity・samples・parity-white・parity-blue・parity-layouts の 5 つ（組み方は compare.md の表）。
- 合わせ込みは **large（1600×900）で見る**。medium には Google の縮小のシャープ化が入り、手元では直せない差が残る。small・medium は、悪くなっていないことを確かめるだけに使う。
- 先に `bun install` する（worktree では `node_modules` がないことがある）。Bun は 1.4.5。

## 1. 今の差を測る

```sh
# 見本ごとの large の差の合計（基準の値）
jq -r 'to_entries[] | select(.value|type=="object") | "\(.key) \([.value[].large]|add*100|.*100|round/100)%"' fixtures/compare/expected.json
# ページごとの差と、Google・手元・差を並べた画像（tmp/cmp/compare-p-NN.webp）
bun packages/slides-google/tools/compare_pages.ts parity --pages 4 --out tmp/cmp
# 文字を行の単位で比べる（改行・行の位置・字の比と、文字の外の画素の割合。large だけ）
bun packages/slides-google/tools/compare_pages.ts parity --text --out tmp/cmp
```

- `compare_pages.ts` は `compare.test.ts` と同じ読み方（見本ごとのテーマ・テンプレート・assets）で比べる。見本は 5 つの名前、`--size` は既定で large。CLI の `kumu compare --google` でも測れるが、テーマを渡す引数がなく white・blue を測れない。
- 差の画像は左から Google・手元・差（Google を薄くして、違う画素を赤）。Read で開いて見る。横に 3 枚並ぶので、細部は `--pages` で 1 ページに絞って見る。
- `--text` は、ページの行に `文字の外 0.21%・行 12 枠（測れない 1）・行の差 1・dx … pt・dy … pt` を足し、続けて枠ごとの差（`wrap`・`wrap?`・`width`・`range`・`moved`・`shrink?`）と測れなかった枠を出す（compare.md の「行の比較」）。差の画像では、差のある枠を青く囲む。
- 差の大きいページから見る。`expected.json` の `notes` に、もう分かっている差（ページ番号を描かない、字の形の 1 画素のずれなど）がある。それは追わない。

## 2. どの層の差かを決める

差の画像の赤い所が何かを見て、直す場所を 1 つに決める（`notes` の `cause` と同じ分け方）。

| 層 | 差の例 | 直す場所 | Google の画像 |
|---|---|---|---|
| svg | 図形の描き方、線・印・ふたの色、画像の縮め方 | `packages/slides-render/src/scene-svg.ts`（compare の画素はこの描画） | 取り直さない |
| engine | 行の切れ目、ベースライン、行間、表の行の伸び、禁則・kern | `packages/core/src/scene.ts`（`resolveTextLayout`・`wrapRuns`・`layoutParagraphs`）。字幅は `packages/core/src/font.ts` | 取り直さない |
| design | 要素の位置・大きさ自体が違う（両方に同じずれがあれば、差には出ない） | `packages/slides-core/src/` の `spec/`・`layout/`（`SceneBuilder`）・`composers/`・`theme.ts` | 取り直す（下の 5） |
| google | Google だけが足すもの（ページ番号の枠など） | 直さない。`notes` に書く | — |

- 字の差は先に `--text` で見る。`wrap`・`wrap?` は engine の折り返し、`moved` の `dy` は行の高さ・ベースライン、`dx` は余白・字幅・kern。ページ全体のずれは `dx`・`dy` の中央値に出る（余白なら、左ぞろえと右ぞろえで向きが逆）。図形の差は `outsideText`（文字の外の画素）で見る。`shrink?` は疑いで、それだけで直す場所を決めない。
- 字の位置は「行の切れ目」「ベースライン」「字幅」のどれかに分けて考える。行が違えば engine の折り返し（`FIT`・`NO_START`・kern）、行は同じで上下にずれれば行の高さ・ベースライン、行の中で左右にずれれば字幅か kern。
- Google の振る舞いは推測しない。保存した画像で測れないこと（新しい図形の描き方など）は、Google で組んで確かめる（5）。

## 3. 値を 1 つずつ変えて測る

1. 変更前の `expected.json` を、未コミットの編集や `notes` も含めて退避する。同じシェルで作業する。
   ```sh
   tuning_baseline=$(mktemp "${TMPDIR:-/tmp}/kumu-compare-baseline.XXXXXX")
   cp fixtures/compare/expected.json "$tuning_baseline"
   ```
2. 直す値を 1 つだけ変える。候補が数値なら 3〜5 個の値を試す（rendering.md の行の高さとベースラインの表のように）。試すたびに全見本の large を測る（字の位置・行を直すときは `--text` も付け、`dx`・`dy` の中央値と行の差の数を記録する）。試行中は `expected.json` を書き換えない。
   ```sh
   for sample in parity samples parity-white parity-blue parity-layouts; do
     bun packages/slides-google/tools/compare_pages.ts "$sample"
   done
   ```
3. 各候補のページごとの差と合計を記録し、作業前の値（`"$tuning_baseline"`）と比べる。1 ページだけでなく、**全見本の large の合計**がいちばん小さい値を選ぶ。直したいページが減っても、ほかのページが増える値は取らない。選ばなかった候補は、自分が変えたコードの値だけを戻す。fixture を `git checkout` で戻さない。
4. 選んだ候補で全見本の small・medium も同じスクリプトの `--size small`・`--size medium` で測り、全サイズ・各ページを作業前の値と比べる。増えたページがあれば採用せず原因を調べる。続けて、**期待値を更新せずに**回帰を確かめる（元の期待値 + 0.2% が上限）。
   差分テストの見本（`fixtures/corpus`。合わせ込みに使わない控えの枠、docs/compare.md）の行の差も、ここで初めて見る。値を選ぶ前に見ない（見て選ぶと控えでなくなる）。一覧から差が消えたか、増えていないかを確かめる。
   ```sh
   bun test packages/cli/test/compare.test.ts -t 見本を保存した
   ```
   行の切れ目は Google の折り返しを予測せず、CLI が `\v` で Google に渡す（`engine.ts` の `breakLines` と `google/encode.ts`、docs/rendering.md の「Google に改行を渡す」）。行の差が出たら、仮説 H（Google の幅は送り幅 + 正の kern を超えない）が崩れたかを `fixtures/fit`・`gen_kern_fit.ts` の見本で確かめる。控えで見つけた差を直したら、その種は控えでなくなる。新しい種の見本を作って Google で組み、確かめる（下の 5）。
   ```sh
   bun test packages/cli/test/compare.test.ts
   ```
5. 採用する候補の比較と回帰確認が済んでから、初めて期待値を更新する。
   ```sh
   KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts
   diff -u "$tuning_baseline" fixtures/compare/expected.json
   bun test packages/cli/test/compare.test.ts
   ```
   `diff` は差があれば終了コード 1 を返す。採用した測定値だけが変わり、既存の編集・`notes` が残っていることを確認する。更新モードは測定値を代入してから検査するため、それだけでは回帰の検証にならない。退避ファイルは最終確認まで残す。

## 4. 手元の 3 つの経路を確かめる

- CLI・`createRenderer`・`index.html` は同じ scene で同じ SVG を描く（`scene.test.ts`）。行決定の単体テストは `packages/core/test/scene.test.ts`。scene の値を変えたら、これと `packages/cli/test/scene.test.ts` を見る。`scene.test.ts` が固定した Google の行が変わったら、その変更は Google から離れている。
- `@kumu/core/scene`・`scene-svg.ts`・`renderer.ts`・`viewer.ts`・`webfonts.ts`・`html-entry.ts` など、HTML viewer に入る依存先を変えたら `bun packages/slides-render/tools/gen_viewer.ts` で `viewer.gen.ts` を作り直す。`@kumu/core/scene` も `scene-svg.ts`・`renderer.ts` を通じて入る。続けて `bun test packages/slides-render/test/viewer-gen.test.ts` で、生成済みの bundle が今のコードと一致することを確かめる。
- ブラウザーでの幅を見るときは `compare --browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` を足す。`drift`（Chrome の実測幅 − engine の幅、pt）は、描画の縁のぼかしを含まない字幅の主指標。`pixels.browserVsLocal` は Chrome ↔ resvg の画素差で、Google ↔ resvg の主指標 `pixels.local` と分けて見る。`compare_pages.ts` も `--browser` を受け取る。
- Google に手元を合わせるのが校正の向き。ブラウザー側の差を直すときは engine と scene（改行・字幅・位置）を固定し、`webfonts.ts` の `DomGlyphs`・CSS・`renderer.ts` で補正する。共通の `scene-svg.ts` を変えるなら `pixels.local` が悪化しないことを確かめる。
- Chrome ↔ resvg の画素差だけでは、直す側は決まらない。resvg のアイコン縮小の粗さなど、既知の resvg 側の問題は `raster.ts` で調べる（compare.md）。

## 5. Google 側を取り直すとき

design の層を直したり、見本を足したりすると、Google への要求（`fixtures/slides/`）と保存した Google の画像の両方が古くなる。

1. `KUMU_WRITE_FIXTURES=1 bun test` で `fixtures/slides/` を書き直し、もう一度 `bun test`。PR に理由を書く。
2. 見本を Google で組み直し、画像を取り直す（[docs/live-check.md](../../../docs/live-check.md)、compare.md の「残ること」）。Drive に書き、外に出る操作なので、**ユーザーに確かめ、テスト専用のフォルダを教えてもらってから**行う。
   ```sh
   kumu compare fixtures/parity/deck.json --presentation <デッキ> --size large --out cmp …   # cmp/google/large に保存
   ```
   small・medium・large を取り、`fixtures/compare/<見本>/<size>` に置く。`presentation.json` は medium にだけ残す。

## 6. 残す

- `expected.json` の `notes` に、直したことと残る差を、直す場所（`svg`・`google`・`engine`）ごとに書く（`KUMU_UPDATE_COMPARE` は数だけを書き、`notes` は残す）。
- 決めた値と、試した値ごとの差を docs/rendering.md に、測った値の表（見本ごとの範囲・中央）を docs/compare.md に書く。日付と、large で測ったことも書く。
- 測った値はコードのコメントに理由として 1 行で書く（例: 「Google の large の画像で 0.02 がいちばん差が少なかった」）。
- 最後に `bun test` と `bunx tsc --noEmit -p .` を通す。

## してはいけないこと

- Google の画像に合わせるために Google への要求（組む側）を変えない。両方が同じに動き、差には出ないまま、組んだデッキが変わる。差は手元の描画で詰める。
- medium・small の数だけで値を決めない。
- `expected.json` の数を手で書き換えない。許容値（`tolerance`）と「期待値 + 0.2%」の幅を広げて通さない。
- 書体がないときに代わりの書体で描かない（`checkFonts` が止める）。Chrome の約物の詰め（`text-spacing-trim`）を戻さない。
- 1 つの PR で何層も直さない。1 つの差、1 つの issue（AGENTS.md）。
