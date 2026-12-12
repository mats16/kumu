# 手元の描画と Google の画像を比べる（#5）

`compare` は、Google が描いたページの画像の幅・高さのまま手元の SVG を描き、拡大縮小しないで画素を比べる。形（要素の位置と大きさ）は presentations.get と手元の JSON を pt で比べる。許容値はどちらもページの幅・高さに対する割合（既定 0.25%。960 pt のページで 2.4 pt、medium の 800 px で 2 px）。

[google/reference.ts](../packages/slides-google/src/google/reference.ts) が保存先から画像と構造を取得する。保存済みデータは [compare/reference.ts](../packages/slides-google/src/compare/reference.ts) で読み、同じ `Reference` にする。[compare/](../packages/slides-google/src/compare/) の `compare.ts` が描画とレポートをまとめ、`structure.ts` が位置と大きさ、`pixels.ts` が画素、`text-lines.ts` が行を比較する。

## 使い方

```sh
B=(--copyright "© Example" --company Example --assets fixtures/assets)
# Google から画像と形を取って比べる。cmp/google/medium に保存し、デッキのリビジョンが同じなら次は取り直さない
kumu compare fixtures/parity/deck.json --presentation <デッキ> --size medium --out cmp "${B[@]}"
# 保存したもの（thumbnails --out の p-NN.png・p-NN.webp と、あれば presentation.json）で比べ直す。Google を呼ばない
kumu compare fixtures/parity/deck.json --google fixtures/compare/parity/medium --out cmp "${B[@]}"
# headless の Chrome でも同じ SVG を描いて並べる
kumu compare … --browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# 文字を行の単位（改行・位置・字の比）で比べ、文字の外の画素の割合も出す（large だけ。下の「行の比較」）
kumu compare fixtures/parity/deck.json --google fixtures/compare/parity/large --text --out cmp "${B[@]}"
```

標準出力はページごとの `pixels`（違う画素の割合）と `structure`（形の差）。画素差は resvg を共通の比較基準とし、キー名は比較相手を表す。`pixels.gslides` は Google ↔ resvg、`pixels.browser` は Chrome ↔ resvg（同じ SVG）の差で、後者は `--browser` を付けたときだけ出る。`--browser` を付けると、Chrome が描いた行の幅と engine が決めた行の幅の差がいちばん大きい行も `drift`（pt）に出す。`--out` には、Google・手元・（ブラウザー）・差（Google ↔ resvg。Google を薄くして、違う画素を赤）を横に並べた `compare-p-NN.webp` を書く。参照画像の `p-NN.webp` と名前を分けるので、同じフォルダを渡しても参照を上書きしない。

内部の API（`@kumu/slides-google`）では `googleReference(pid, { size, out })` か `readReference(dir)` で比べる相手を作り、`compare({ scene: loaded.deck.scene, presentation: presentationOf(loaded) }, ref, { fonts, resolveImage })` に渡す。画素は出荷する描画（`scene`）で描き、形の差は Google が持つはずの形（`presentation`）と比べる。`build` → `googleReference` → `compare` が Google を呼ぶ流れ、`readReference` → `compare` が Google を呼ばない流れ。

キャッシュはデッキ・リビジョン・大きさが同じときだけ使い、不足したページだけを取得する。閲覧権限で Slides の `revisionId` が返らない場合は、Drive の `version` を使う。一部のページだけを取り直す場合も、以前の版の画像は残さない。取得中に版が変わったときや版を確認できないときは、保存せずに止める。同じ保存先への取得は順番に実行する。保存済み画像は、同じページの PNG と WebP があれば lossless の PNG を優先し、指定したページが欠けていれば止める。

閲覧者のアクセストークンで版を確認するには、Slides の読み取り権限に加えて `https://www.googleapis.com/auth/drive.metadata.readonly`（またはこれを含む Drive の権限）が必要。`presentations.readonly` だけでは Drive の版を読めない。通常の ADC の設定手順は Drive の権限も含んでいる。

`--presentation` は対象デッキにテーマの目印があれば継承し、原稿に書いたテーマと違えば止める。目印がなければ原稿のテーマ（省略時は navy）で組む。`--google` も原稿のテーマで組むので、白や青の参照画像を使うときは原稿にも同じテーマを書く。

## 何を見るか

- 画素: 手元の画素が Google の画像の許容値の距離の中に同じ色（各色の差が 24 以下）を持たない、またはその逆の画素を数える。縁の 1 画素のずれは数えない。`small` は大きな配置の差、改行は `medium` 以上で見る。
- 形: 生成された要素はページの ID からの採番差で対応づけ、要素が消えても採番の穴を残す。別のページの変更でデッキ全体の連番がずれても対応は変わらない。後から採番されるフッターなどは、対応がまだなく、同じ種類・位置・大きさの相手が許容値内で双方一意に見つかる場合だけ対応づける。曖昧なものは片側だけの要素として出す。独自の ID はそのまま照合し、ページ番号の placeholder は別に扱う。表は列の幅と行の高さの和で比べる。`cause` は直す場所で、`google` は Google の挙動への合わせ込み（受け継いだ placeholder・ページ番号、Google だけにある要素）、`engine` は共通の engine（表の行の高さ）。
- はみ出し: 両方の出力が同じように崩れても差には出ないので、ページからはみ出す要素は出力ごとに出す（`off-page`）。重なり・切れは lint の layout の層で見る（[lint.md](lint.md)）。

## 校正の向き

主指標は `pixels.gslides`（Google ↔ resvg）で、手元の出力を Google に合わせる。Chrome の表示との差を直すときは、engine と scene の改行・字幅・位置を固定し、ブラウザー固有の層（`webfonts.ts` の `DomGlyphs`、CSS、`renderer.ts`）で補正する。`page-svg.ts` は resvg と Chrome の両方に効くので、変更するなら `pixels.gslides` が悪化しないことを確かめる。

固定した字幅の基準との比較は `drift`（Chrome の実測幅 − engine の幅、pt）を主に見る。画素の縁のぼかしを含まず、最も差の大きい行とその値が分かる。ただし行幅が一致しても、描画全体の一致は保証しない。

`pixels.browser` は 2 つの描画の不一致を示すだけで、直す側を決める指標ではない。たとえば 512 px のアイコンを縮めたときの resvg の粗さは `raster.ts` 側で調べる対象で、Chrome の誤差と扱わない。比較画像の赤いパネルは引き続き Google ↔ resvg なので、Chrome の差は中央の resvg・Chrome のパネルと `drift` を合わせて確認する。

## Chrome ↔ resvg の実測（2026-12-10）

parity 全 21 ページを保存済みの Google 画像と同じ大きさで測定した。macOS 26.7.3 arm64、Bun 1.4.5、Chrome 158.0.8127.108。書体と入力は `COMPARE_OPTIONS`・`COMPARE_SOURCES.parity` を使い、Chrome は device scale 1、共通の SVG・埋め込み TTF で描いた。距離の許容値は幅・高さの 0.25%（切り上げ）、各色の許容差は 24。`compare_pages.ts parity --size <size> --browser <Chrome>` で再測定できる。

| 大きさ | Chrome ↔ resvg の範囲 | 中央値 | 平均 |
|---|---|---|---|
| small（200×112） | 0.66–2.51% | 1.08% | 1.23% |
| medium（800×450） | 0.21–0.77% | 0.46% | 0.46% |
| large（1600×900） | 0.09–0.32% | 0.17% | 0.18% |

`drift` の絶対値は全サイズで最大 0.04 pt。同じ字幅でも画素は一致しない。例として p8 の Chrome ↔ resvg は small 2.51%、medium 0.77%、large 0.23%。画像・アイコンを含む p15 は 2.12%、0.61%、0.28% だった。この測定では字幅と画素差を分けて確認できたが、ページ全体の差をアンチエイリアスと画像縮小の寄与に分解したわけではない。

書体のない白いページに単一の図形・画像を置く対照も測った。以下は対象部分ではなく**ページ全体**を分母とする割合。

| 対照 | small | medium | large |
|---|---|---|---|
| 黒い四角（200×200 pt） | 0.00% | 0.00% | 0.00% |
| 黒い円（200×200 pt） | 0.11% | 0.01% | 0.00% |
| 512×512 PNG を 48×48 pt に縮小（`fixtures/assets/gcp/bigquery.png`） | 0.19% | 0.05% | 0.02% |

図形・画像はいずれも (100, 100) pt に置き、図形の線は描かない。円の縁の描画と画像縮小だけでも差が残り、小さい画像ほど割合が大きくなった。0.00% は許容距離・色差と報告値の小数第 4 位丸めの結果で、画素の完全一致を意味しない。

この 1 環境・1 見本の値を合否のしきい値にはしない。large を主に見て、字幅は `drift`、表示の不一致は `pixels.browser` で切り分ける。`compare --browser` が測るのは静的な SVG の描画であり、viewer の再レイアウトや操作まで検証するものではない。Google の再取得、期待値の更新、描画の値の調整は行っていない。行別の JSON と比較画像は `tmp/browser-vs-local-20261210/` に保存した（Git 管理外）。

## 行の比較（`--text`）

`--text`（ライブラリは `compare(…, { text: true })`）を付けると、文字を字の形ではなく行の単位で比べる（#41）。改行・行の位置・字の縮小の差を、字の縁の 1 画素の差に埋もれさせずに見るためのもの。既定の `pixels`・期待値は変えない。字が読めるか・崩れていないかは、これまでどおり画素と画像で見る。

- 測り方: 文字を抜いた SVG（`bareSvg`）を下地にし、Google と手元の画像に同じ規則を当てて墨（字の画素）を取る。字の色と下地の混ざりで説明できる塊を字の候補にし、図形の縁・罫線・カードの縦線は外す。候補の左右の重なりと上下の距離から、最も近い点と本体や離れた画を先につなぐ。縦に十分重なる字を行にまとめ、上付きや句読点は横隣の字との近さと行全体の高さでも確かめる。取り消し線のために除いた画素はつながりの判定に使えるが、測定には含めない。画像ごとに行を作るので、手元の絶対的な行位置への割り当てで改行や移動を決めない。行の数・幅・重心・墨の縦の広がりを、枠（図形の文字も表のセルも入る）ごとに比べる。手元の推定行数と実際に描いた行数が違う場合や、重心が対応する行の範囲から外れる場合、大きすぎる帯や墨の量が合わない場合は測れないとする。行数や重心が合うことだけで、すべての字の所属が正しいと保証するものではない。
- `PageReport.text`: `frames`（枠の数）、`lines`（対応を確かめられた全行の測定値）、`unmeasured`（測れなかった枠と理由。黙って落とさない）、`findings`（`unmeasured` とともに、ページ内の枠の 1 始まりの番号 `frame` を持つ。同じ文字の枠が並ぶページでも枠を取り違えないため）、`dx`・`dy`（測れた行の重心の差の中央値、Google − 手元、pt。そろえ方 START・CENTER・END ごと。余白のずれは左と右で向きが逆になる）。
- `text.lines`: `frame`・`line` はページ内の枠・枠内の行の 1 始まりの番号、`text` は枠の先頭の文字、`align` はそろえ方。`local`・`google` に画像から測った `x0`・`y0`・`x1`・`y1`（端）と `cx`・`cy`（墨の重心）をページの pt で出し、`dx`・`dy`（重心の差）と `dw`（実測幅の差）も Google − 手元の pt で出す。しきい値より小さい差も残す。両方が 1 行なら、`width` の指摘があっても測定値を残す。行数や幅から改行・対応が曖昧な枠、`range`、測れない枠は入れない。縮小の疑いがある枠も実測値を残すが、その `dx`・`dy` は縮小の影響を含む（ページの位置の中央値には入れない）。
- `pixels.outsideText`・`outsideArea`: 字の候補と、行の幅・位置・色に合う下線・取り消し線を許容値の距離だけ広げた印を除いた、違う画素の割合と、比べた面積の割合。図形（カードの枠線など）の差を字の差から分ける。許容値は `pixels` と同じなので、許容値の中の図形のずれは見えない。文字と同じ幅・位置・色の罫線は飾りと区別できない場合がある。図形の縁の画素の値は文字の外でも一致しない（縁のぼかしの量が違う）ので、0 を目指すものではない。
- `--out` の差の画像では、行の差のある枠を青い枠線で囲む。

| 種類 | 条件 | 直す場所の目安（`cause`） |
|---|---|---|
| `wrap` | 行の数が違う。字の比が 1 でなければ「字は 0.9 倍の疑い」、大きさの混ざる枠は「字の比は不明」を書き添える | engine の折り返し（`FIT`・`NO_START`・kern）。字の比が付けば自動縮小 |
| `wrap?` | 行の数は同じで、幅が字の大きさの 0.5 倍を超えて逆向きに変わり、幅の和は変わらない（字が別の行に移った） | engine |
| `width` | 行の数は同じで、`wrap?` でない幅の差が字の大きさの 0.5 倍を超える | engine（字幅・kern）。見本と保存画像の文字が違うときも出る |
| `range` | 探す領域の端に行がかかる、または隣の枠で止めた端まで Google の行が伸びた | engine（はみ出し）か見本の配置 |
| `moved` | 字の比が 1 の枠で、行の重心の差（`dx`・`dy`）のどれかが 0.5 pt を超える | svg（余白・ベースライン・字幅） |
| `shrink?` | 字の大きさが同じ枠で、墨の縦の広がりの比 `s` が 1 から分解能（`max(0.05, 1 ÷ 行の高さの画素)`）より離れ、幅の比も合う。行の間隔の比と墨の量の比も書く | google（自動縮小の疑い。Google で縮めた見本で確かめるまで、これだけで直す場所を決めない） |

測れない枠: 文字の行が重なる枠（「枠が重なる」）、下地と字を同じ規則で分けられない枠（細かい縞の上の字など）、墨の量が 0.6 倍未満か 1.6 倍超の枠（字の色が違う、字でないものを拾った）。字の比が 1 でない枠は位置を見ない（縮めた字は行の間隔も変わる）。

全見本の large で測った値（2026-12-04）:

- 1,390 枠のうち測れないのは 11 枠（parity p6、white・blue p5 の行が重なる矢羽根の 9 枠と、parity p7「99.9 %」・samples p8「16 モデル」の、手元の実際の行と墨の分割が合わない 2 枠）。`wrap`・`wrap?`・`shrink?` は 0 件。`width` は parity-layouts p1 の 1 件で、保存した Google の画像の題が「（2 回目）」付きで、今の見本と文字が違う（画像を取り直すと消える）。
- `moved` は 132 枠（1 pt 超は 38、2 pt 超は 4）。大きいのは 32 pt 以上の数字の上下（各見本の「01」、+1.2 pt）、「出典」の行（samples p8 で dx +4.1 pt）。表のセルの上下（parity p10・samples p10、−2〜−3 pt）は、2026-12-04 に表のセルの高さを直して消えた（直す前は 147 枠、1 pt 超 53、2 pt 超 13。[rendering.md](rendering.md) の「表・箇条書き・円柱」）。下限の 0.5 pt は、ページ全体のずれ（左ぞろえの `dy` がおよそ −0.22 pt、中央ぞろえ・右ぞろえの `dx` が +0.1〜+0.3 pt）より上に置いた。
- `outsideText` は文字の印を除いた領域の 0.00〜0.72%（中央値 0.16%）。
- 確かめたこと: `TEXT_X` を一時的に 7.2 に戻すと、parity の左ぞろえの `dx` の中央値は −0.23〜−0.51 pt（6.79 では −0.14〜+0.31 pt）、右ぞろえは +0.40〜+0.70 pt（同 +0.01〜+0.28 pt）になった。0.41 pt の余白の差を測れる。`FIT` を ±3 pt にすると、parity p20 の英字と和文の枠に `wrap?` が出た（`FIT` の今の値は約 −0.07 pt なので、0 にしても行は変わらない）。
- 時間: parity 20 ページの large で 1.8 秒 → 6.1 秒（文字を抜いた描画と墨の取り出しで、1 ページ約 0.2 秒）。 密な 24 行の英文を 1 枠に入れた自己比較は、描画を除く `textLines()` で約 0.43 秒（1600×900、11 pt Noto Sans JP）。

限り: 期待値（`expected.json`）には入れていない（CLI と skill のオプションだけ）。small・medium で `--text` を付けると止める（small は字が数画素で行に分けられず、medium は Google の縮小のシャープ化で墨が太る）。0.97 倍より小さい縮小は `shrink?` に出ない。自動縮小を設定した見本はまだ Google で組んでいないので、`shrink?` の字の比が Slides API の `fontScale`・`lineSpacingReduction` と合うかは確かめていない。

## 統合後の実 Google との再校正（2026-12-08）

My Drive の[専用フォルダー](https://drive.google.com/drive/folders/1IPbg6ur0VKuf6A8Z8QANMCkazpln2-Do)に、上の 5 見本を現在の `new` で作り直した（計 69 ページ）。white・blue は一時コピーの原稿にテーマを明記し、比較元と同じ著作権表示 `© Example｜Internal Only` を渡した。3 サイズの lossless PNG とリビジョンを取得し、出荷する `SceneDeck → page-svg.ts` で比較した。許容距離 0.25%、色差 24 は変えていない。

| 見本 | small の範囲（中央値） | medium の範囲（中央値） | large の範囲（中央値） |
|---|---|---|---|
| parity（21 ページ） | 0.47–11.10%（3.51%） | 0.53–3.10%（1.54%） | 0.08–0.70%（0.32%） |
| samples（22 ページ） | 0.19–9.46%（2.40%） | 0.25–3.11%（1.50%） | 0.04–0.61%（0.30%） |
| parity-white（8 ページ） | 0.92–8.12%（3.36%） | 0.55–3.06%（1.57%） | 0.08–0.61%（0.38%） |
| parity-blue（8 ページ） | 0.60–6.09%（2.88%） | 0.25–1.64%（1.28%） | 0.08–0.63%（0.32%） |
| parity-layouts（10 ページ） | 0.75–4.37%（2.95%） | 0.48–1.66%（1.13%） | 0.08–0.41%（0.20%） |

large 全体の画素差は平均 0.313%、中央値 0.31%、最大 0.70%。`--text` は 1,537 行を測定し、`wrap`・`wrap?`・`width`・`range`・`shrink?` は 0 件、`moved` は 128 枠、測れない枠は 16。以前の画像と原稿の題が違っていた parity-layouts p1 の `width` は、新しい参照では消えた。最大差の parity p15 も画像で確認し、残る差は文字・アイコンの縁と図形の境界だった。

ベースライン補正の 5 候補は [rendering.md](rendering.md#実-google-での再校正2026-12-08) の表に記録した。現行値の 2% が最小で、ほかの候補は 54〜60 ページが悪化したため値を維持した。同じ値で small・medium も測定した。新旧の参照で比べた全 207 ページ・サイズに画素差の増加はなかった。ただし、新しい参照で差が減った分は参照更新によるもので、レンダラーを改善した数字ではない。

`presentations.get` を `fromGooglePresentation` に通す経路も全 69 ページで実行した。large の画素差は平均 0.294%、最大 0.65%。この経路には、親のプレースホルダーから受け継ぐ文字の大きさ・段落書式を解決しない限りがあり、ページ番号 60 枠を行比較で測れなかった（合計の測れない枠は 73）。出荷する宣言原稿の経路の測定とは分けて記録する。

取得画像・行別の JSON・横並びの比較画像・各候補の測定値は `tmp/calibration-20261208/` に残した（`google/`、`fresh-baseline-all-sizes/`、`decode/`、`candidate-*/`）。Google 上の 5 デッキと背景検証の 2 ページは専用フォルダーに残してある。既存の `fixtures/compare` と期待値・注記は変更せず、そのまま回帰テストに使う。corpus は値を選んだあとの回帰確認にだけ使い、Google では組み直していない。

## 部品の札の実 Google 確認（2026-12-10）

[標準 Composer の 4 ページ](https://docs.google.com/presentation/d/1l2B_kJrO_WRSPF35Qlo2xbQaE8x5engyA8B5l5bCI44/edit)と [sharp の 4 ページ](https://docs.google.com/presentation/d/14nbWp_p16eKqCBYGl78PnmSyStzmzcUZ9enGt5_izbU/edit)を既存の検証専用フォルダーに作成し、3 サイズの参照画像と形の期待値を更新した。枠線をまたぐ札、赤地の白字、濃い地の枠線札、縦並び、画像領域、spotlight を Google の画像で全 8 ページ確認した。

| 見本 | small の範囲 | medium の範囲 | large の範囲 |
|---|---|---|---|
| element-badges | 0.94–7.29% | 0.38–2.22% | 0.04–0.50% |
| element-badges-sharp | 1.07–7.84% | 0.38–2.18% | 0.04–0.45% |

large の行比較で折り返し・幅・縮小の差はない。通常カード本文の 1 行だけ、両 Composer で横 +0.52 pt（縦 −0.22 pt）の指摘が残る。測定できた札の文字は移動のしきい値 0.5 pt 以内。spotlight の暗幕の下は標準 4 枠・sharp 5 枠を字と図形に分離できないため、画像で確認した。contain 画像は寸法から求めた見える辺へ札を寄せ、spotlight は札を含めた外接矩形に余白を足すよう修正した。横長・縦長の画像と margin: 0.02 の見本で Google 出力を確認した。共有レンダラーの値は維持した。

形の比較では p1 の contain 画像を、Google が 3.5 × 2 in の指定枠を中央の 2 × 2 in の画像枠へ狭める（x +54 pt、w −108 pt）。p4 でも横長・縦長の画像枠が画像比に狭まる。見える画像は同じ位置・大きさで、札はその辺に付く。p2・p3 の形の差は Google のページ番号 placeholder のみ。3 サイズの PNG と medium の形を `fixtures/compare/element-badges{,-sharp}/` に保存し、この 2 見本の期待値を更新した。ほかの見本の画像・期待値と比較の許容値は変更していない。

## 全見本の期待値

`fixtures/compare/` に、次の見本の Google の画像（small・medium・large、lossless の PNG）と形（`medium/presentation.json`。画像の一時 URL は消してある）を置いた。`packages/cli/test/compare.test.ts` が Google を呼ばずに全ページを比べ、`fixtures/compare/expected.json` の値と照らす。

Google の画像は、2026-12-03 に、そのときの `template <テーマ> --from-base`（白紙の pptx から作ったテンプレート）の複製に組んで取った。今の `new` は同じ白紙の pptx から作るので、同じものを組める（2026-12-06 に `template` を消した）。

| 名前 | 組んだもの | テーマ |
|---|---|---|
| `parity` | `fixtures/parity/deck.json`（21 ページ） | navy |
| `samples` | `fixtures/samples/deck.json`（22 ページ） | navy |
| `parity-white`・`parity-blue` | `fixtures/parity/deck_themes.json`（8 ページ。テーマを書かない） | white・blue |
| `parity-layouts` | `fixtures/parity/deck_layouts.json`（10 ページ。版面・フッター・領域・背景・画像の fit） | `fixtures/parity/themes/layouts.json` |
| `badges` | `fixtures/parity/deck_badges.json`（3 ページ。ページの右上の札: 本文のページ・表紙・spotlight） | navy |
| `element-badges`・`element-badges-sharp` | `fixtures/parity/deck_element_badges.json`（各 4 ページ。部品の札・画像領域・spotlight・contain） | navy |

`badges` のほかの画像は、前の版の kumu がデッキの name の末尾（`｜Internal Only`）をフッターに付けて組んだもの。今の版はこの付記を付けないので、`compare.test.ts` は撮ったときのフッターの文字（`© Example｜Internal Only`）を著作権表示として渡して比べる。`badges` は 2026-12-07 に今の版の `new` で組んで取ったので `© Example` で比べる。samples p7 は、list の `markColor` を番号の丸にもかけるようにした分だけ、Google の画像と丸の色が違う（`expected.json` の注記）。

保存画像の角丸半径は、全デッキで製品の既定値と同じ 0.1 in。`tools/compare_samples.ts` は各デッキの撮影時の半径をテーマに明記して、製品の既定値が変わっても同じ形どうしを比べる。`element-badges`・`element-badges-sharp` の参照画像は現在の半径で再取得した。比較の許容値は変えていない。

会社のテンプレートの表紙・扉の装飾まで比べた `parity-template`（5 ページ）は、2026-12-06 に外した（テンプレートから組む道をなくしたため）。

2026-12-03 に、箱の背景と文字の枠をグループにした今の構造で 5 つとも組み直し、3 つの大きさを取り直した。前の構造と画像が変わったのは、円柱のあるページ（parity p4・p14〜16、white・blue p4）と矢羽根（CHEVRON・HOME_PLATE）のある samples p3 だけだった。前は字をこれらの図形の中に書いていて、Google は字を図形ごとの文字の枠（円柱ならふたの下）に置いていた。今は字を重ねた四角の枠に書くので、手元と同じ位置になる。ほかのページはファイルまで同じ。

2026-12-06 に、ガントのページ（parity p13、samples p15・p19）だけを `new` で組んだデッキから取り直し、3 つの大きさの画像と `medium/presentation.json` のそのページを差し替えた（#29。空のセルの見出し行の高さを見込むようにして、バー・節目・今日の線が下がった）。ほかのページの画像と形はそのまま。

同日に、折り返す英単語とセルの最終行の高さも計測に合わせ、parity-blue p6 の表を Google で組み直して 3 サイズとそのページの形を取り直した。折り返すガントの見出し・本文も別の 2 ページで Google と比べ、表とオーバーレイの位置がそろうことを確かめた（#29）。

- 違う画素の割合が、ページ・大きさごとの期待値 + 0.2% を超えたら落ちる。描画を直して減ったら `KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts` で数を書き直す（`notes` は残る）。
- 形の差は、期待値と同じでなければ落ちる（減っても落ちるので、直したら書き直す）。
- `notes` に、目で見た差を直す場所（`svg`・`google`・`engine`）ごとに書いた。全ページ・見本全体に共通するものは最上位の `notes`。

測った値（違う画素の割合）:

| 見本 | small | medium | large |
|---|---|---|---|
| parity（20 ページ） | 0.48–10.72%（中央 3.33%） | 0.53–3.07%（中央 1.60%） | 0.08–0.70%（中央 0.35%） |
| samples（22 ページ） | 0.20–9.80%（中央 2.40%） | 0.26–3.08%（中央 1.50%） | 0.05–0.63%（中央 0.30%） |
| parity-white（8 ページ） | 0.92–7.72%（中央 3.35%） | 0.55–3.01%（中央 1.61%） | 0.08–0.48%（中央 0.42%） |
| parity-blue（8 ページ） | 0.60–5.66%（中央 2.83%） | 0.25–1.59%（中央 1.28%） | 0.08–0.51%（中央 0.33%） |
| parity-layouts（10 ページ） | 0.75–5.21%（中央 2.96%） | 0.49–2.14%（中央 1.14%） | 0.09–0.53%（中央 0.21%） |

（2026-12-04 に、表のセルの高さから最後の行の行間の増分を除いたあとの値。large の合計は 6 つの見本で 23.05% → 22.34%、medium は 108.90% → 108.75%、small は 245.38% → 245.31%。変わったのは parity・samples の p10 だけで、どの大きさでも減った。その前の 2026-12-03 に、字の左右の余白を large に合わせたときの値（[rendering.md](rendering.md) の「字の左右の余白」）。large の合計は 6 つの見本で 27.67% → 23.05%、medium は 116.24% → 108.90%。small は 243.28% → 245.38% で、29 ページが 0.14% 以内で増えた。その前に、表の行の伸び・箇条書きの印・円柱のふた・行間の配り方を large に合わせた）

## 差分テストの見本（corpus）

合わせ込みに使っていない文字の枠で、engine の行の切れ目が Google と同じかを確かめる控え。上の見本は値を決めるのに使ったので、そこで行の差が 0 でも、ほかの文章で同じとは限らない。tune-svg-google で値を決めるときには見ず、決めたあとに確かめる。差を見つけて直したら、その種は控えでなくなるので、次に確かめるときは新しい種で組む。

`gen_corpus.ts` と `gen_fit.ts` は `--out` が必須で、空のフォルダか、まだ存在しないフォルダを指定する。既存の原稿や画像を消さないため、中身があれば書き込み前に止まる。作り直すときは別の空のフォルダに生成してから、必要なファイルを入れ替える。保存画像との比較は、組んだ全ページの画像が揃っていることも確かめる。

- 作り方: `bun packages/slides-google/tools/gen_corpus.ts --seed <N> --out fixtures/corpus/<N>`（1 つ 21 ページ・336 枠）。1 ページは 4 × 4 の枠。字の大きさ 9〜24 pt、太字・そろえ方・行間・塗り・等幅、英字・カタカナ・和文・和英混植・数字を乱数で選ぶ。英字・カタカナ・和英混植の枠の 6 割は、engine の行の切れ目から ±1.5 pt の幅に置く。枠ごとの条件と、行の切れ目が変わるまでの幅（`margin`、pt。負は狭めると、正は広げると変わる。現在の engine で測り直した値（2026-12-04。同文の枠も出現順で対応づける））は `frames.json`。
- 21 ページずつに分けた: 63 ページを 1 つのデッキで `new` すると、ページを書く batchUpdate（5.4 MB）が 8 秒ほどで TimeoutError になった（2026-12-04、2 回とも）。21 ページ（1.8 MB）は組めた。
- Google の画像: 2026-12-04 に `template navy --from-base` で組み、large と形を `fixtures/compare/corpus/<N>/large` に置いた。seed 1〜3 は下の 4 つの差を見つけるのに使った。seed 4〜6 は直したあとの engine で作った控え。
- テスト: `compare.test.ts` が `--text` で比べ、`moved` のほかの指摘と測れない枠の一覧（ページ・枠の番号・種類・枠の先頭の文字）が `fixtures/compare/corpus/expected.json` と同じかを見る（増えても減っても落ちる。engine を直して消えたら `KUMU_UPDATE_COMPARE=1` で書き直す）。行に収める余裕を決めた見本（`fixtures/fit`、[rendering.md](rendering.md)）も `fixtures/compare/fit` で同じに見る。合わせて約 50 秒。

seed 1〜3 で見つけて直した差（2026-12-04）: 生成した 1,008 枠のうち測れた 992 枠で、行の差（`wrap`・`wrap?`・`width`）が 25 件。画像を目で見て 22 件が本当の差、3 件が測り方の誤りだった。

- 行より長い英字の語（4 件）: Google は語をまず次の行に送り、そこでも収まらないときだけ字で切る。例: Google「private / throughpu / t」、手元「private thr / oughput」。engine を同じにした。
- 通貨の記号（2 件）: Google は「¥」と続く数字の間で切らない（「費用は月 / ¥480,000」）。engine も切らない。
- 等幅の太字（1 件）: Google は Cascadia Mono の太字を普通の太さで描く。engine も普通の太さで描く。
- 行の切れ目から 1 pt 以内（15 件）: 向きが両方あり、1 つの余裕の値では合わなかった。`fixtures/fit` で測り、kern を 0.83 倍に数える形にした（[rendering.md](rendering.md) の「禁則・kern・行に収める余裕」）。
- 測り方の誤り（3 件）: 行末のコンマが下に垂れて行の帯から外れ（「dashboard,」「build,」）、「ら」の上の画が 1 画素だけ重なって本体とつながらず、Google だけ行が 1 つ多く見えた。`compare/text-lines.ts` の `bands` で、字の高さの 1.25 倍までの帯と、字の大きさの 0.1 倍までの重なりをつなぐようにした。

直したあとの控え（seed 4〜6、2026-12-04）。同文の枠の取り違えを直し、保存した原稿の測定値を再計算した。Google の保存画像と原稿は変えていない。seed 1〜3 も測り直したため、以前の engine での境目ごとの比較は載せない:

| engine の行の切れ目までの幅（`margin`） | 直したあと（seed 4〜6） |
|---|---|
| 3 pt より遠い | 0 / 692 |
| 1〜3 pt | 0 / 132 |
| 0.5〜1 pt | 0 / 87 |
| 0.5 pt 以内 | 17 / 88（0.3 pt 以内 17 / 55） |

2026-12-05 に、CLI が行の切れ目に `\v` を入れて Google に渡す形にした（[rendering.md](rendering.md) の「Google に改行を渡す」）。seed 1〜6 と `fixtures/fit` を `\v` 入りの要求で組み直し、large と形を取り直した。行の差（`wrap`・`wrap?`）は seed 1〜6 の 126 ページと fit の 27 ページで 0。残る指摘は、測れない枠（重なり・墨の分け方）と、seed 5 p1 の `width`（測り方の誤り。行は同じ）だけ。下の表と段落は、その前（2026-12-04）の、Google の折り返しを予測していた engine の控え。

seed 4〜6 の行の差 18 件を目で見て、17 件は本当の差、1 件は測り方の誤り（seed 5 p1「速さを口座に…」の `width`。行は同じ）。本当の差はすべて行の切れ目から 0.3 pt 以内で、Google が多く収めたものも早く送ったものもある。行の余裕の模型の残りの差（`fixtures/fit` の 396 枠のうち 8 枠）と同じ大きさで、Google の字幅を正確に知らなければ詰められない（[rendering.md](rendering.md)）。

## どの大きさで合わせるか

描画の合わせ込みは large（1600×900）で見る。medium（800×450）の差の大半は、手元の描画では直せない Google の縮小の癖だった（2026-12-03、parity・white・blue・template の 41 ページ。許容値はどちらもページの 0.25%）。

| 比べたもの | 違う画素の割合（中央） |
|---|---|
| Google medium と手元 medium | 1.82% |
| Google medium と、Google large を半分に縮めたもの | 1.27% |
| 手元 medium と、手元 large を半分に縮めたもの | 0.33% |
| 両方の large を半分に縮めたもの | 0.58% |
| Google large と手元 large | 0.51% |

- Google の medium は large を素直に縮めた画像ではなく、輪郭を強める処理（シャープ化）が入る。字の縁に暗い縁取りが出るが、字の位置はずれていない。手元をどう直しても、この分は medium の差に残る。
- large どうしの差（0.51%）と、両方を半分に縮めた差（0.58%）がほぼ同じなので、large にはこの癖がほとんどない。等幅の字が多いページ（parity p8・p17）は、medium では実際より悪く見えた。
- large の画像は medium の約 1.2 倍の大きさ（PNG がよく縮むため）で、比べる時間は約 3.5 倍（parity 20 ページで 5.5 秒）。

保存した Google の形と今の出力の差は、ページ番号の枠（Google だけにある placeholder SLIDE_NUMBER）だけ（全見本で 53 件。組み直す前の参照では、構造の違いで 2,404 件あった）。要素の位置・大きさ・表の行の高さは、presentations.get では組んだ値のまま（この見本では、Google が描くときに伸ばした表の行も、API の `rowHeight` は伸ばす前の値だった）。そのため表の行の伸び・コネクターの線は画素の差で見る。

主な差（`expected.json` の `notes`）:

- svg（全ページ）: 字の形・太さが 1 画素ほどずれる（ベースラインは #6 で合わせた）。ページ番号を描かない。
- svg: リンクの下線（parity p10、samples p10）。コネクターの矢印とアイコンの色（parity p17）。resvg は大きな画像（アイコンの 512 px の PNG）を縮めるときに滑らかにしないので、アイコンの縁が粗い（ブラウザーと Google は滑らか）。
- google: ページ番号の枠は Google がレイアウトから作り、presentation/simulate.ts は作らない。

- svg: 表の行を字に合わせて伸ばし、箇条書きの印を Google の黒丸の大きさ・位置で描き、円柱のふたを暗くしないようにした。行間で増えた分も行の下に足す（[rendering.md](rendering.md)）。large で測って決めた。
- svg: 会社のテンプレートの装飾の直角三角形（`RIGHT_TRIANGLE`）を四角に描いていた。#18 で描くようにした。
- engine: 禁則（小書きのかな・長音）と kern、行に収める余裕（parity p19・p20）は #18 で Google に合わせた（[rendering.md](rendering.md)）。

## 残ること

- 見本を組み直したり、テーマを替えたりしたら、Google の画像を取り直す（`googleReference(pid, { size, out: "fixtures/compare/<名前>/<size>" })`。small・large の `presentation.json` は medium と同じなので消す）。
- resvg がアイコン（512 px の PNG）を縮めるときの粗さ。手元の画像と compare にだけ出る（ブラウザーでは出ない）。
