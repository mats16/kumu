# 新しい記述を足す

JSON に新しい部品や設定を足すときの流れ。Google Slides を正とし、SVG・HTML を Google に合わせる。

## 何を誰が決めるか

Canvas にも同じ部品を出す場合、共有するのは入力の記法と検証まで。使える種類は [Canvas の schema.ts](../packages/canvas-core/src/schema.ts) に列挙し、箱の寸法は [compile-node.ts](../packages/canvas-core/src/compile-node.ts) で決める。スライドに部品を足しても Canvas には自動で追加されない。

`spec/element-layout.ts`（ElementLayout）と部品ごとの `spec/elements/` は、JSON に座標が書かれていない部品の外枠（位置と大きさ）を決める。本文を積む、カードを並べる、矢印を引く、といったことで、決めた値は Google と SVG の両方が使う。Slides には自動レイアウトがなく、組んだ後に読み返しても表の伸びた行の高さは返らない（[compare.md](compare.md)）。そのため外枠は Google に送る前に手元で決める。

ネイティブの部品の中身（表の行の伸び、破線の間隔、文字の実際の折り返し、Sheets のグラフ）は Google が決める。座標にせず、種類と内容だけを渡す。SVG は Google の描き方を真似て描く。

このリポジトリに足す前に、利用者の composer（[kumu-slides-composers](../skills/kumu-slides-composers/SKILL.md)）で足せないかを見る。今の部品の組み合わせや既定の値の違いなら、composer で足せ、Google での確認も要らない。JSON にない設定、今まで使っていない Slides の属性、置く幅で組み方が変わる部品は、以下の手順でここに足す。

足す前に、記述がどれにあたるかを決める。

| 種類 | 例 | Google での確認 |
|---|---|---|
| 既存の部品（box・text・arrow・table・image など）の組み合わせ | 新しいカードの並べ方 | 文字の見積もりの余白だけ見る。node-svg.ts は多くの場合変えない |
| ネイティブの部品の中身を Google に任せる | 表、グラフ | Google の描き方を見て node-svg.ts で真似る |
| 今まで使っていない Slides の属性や要求 | 新しい線の種類 | 最低一度は Google で描かせて見る |

大きさが中身の文字で決まる部品（表、カード）の外枠は、[measure.ts](../packages/slides-core/src/measure.ts) の見積もりで決めている。その下に部品を置くなら、見積もりがずれても重ならないよう余白を持たせる。

## 手順

1. [共通の記法](../packages/elements/src/spec/schema.ts) に部品の `SPEC_EL`、テーマの `SPEC_THEME`、表のセルなどの `TABLE_CELL`・`LIST_ITEM` がある。[スライドの記法](../packages/slides-core/src/spec/schema.ts) にはページの `SPEC_PAGE` とデッキの `SPEC_DECK` がある。キーは camelCase、選ぶ値は kebab-case（`round-rectangle`）、色は役割の名前で書く。同じ意味のキーは部品をまたいで同じ名前にし（文字の大きさは `fontSize`、枠の色は `borderColor`）、同じ名前を別の意味に使わない。単位は、文字の大きさと線の太さが pt、長さが in。[spec.test.ts](../packages/slides-google/test/spec.test.ts) は `specSchema()` を `fixtures/slides/schema.json` と、`specBrief()` を `fixtures/spec/misc.json` の `brief` と別々に比べている（`KUMU_WRITE_FIXTURES=1` で書き直す）。新しい部品や設定で変わる比較を確認し、どう直したかを PR に書く。新しい型の名前が要るときは 共通なら `SPEC_TYPE`、スライド専用なら `SLIDE_TYPES` に 1 つ足す（止める文の説明・合うか・JSON Schema・早見表の名前を 1 か所に書く。`@kumu/core/schema` の `SchemaType`）。色は型 `color` で書けば、役割の名前だけを受ける。[role-colors.test.ts](../packages/slides-google/test/role-colors.test.ts) に、追加したフィールドで `ACCENT` などの色名を読めることを確かめるテストを足す。
2. 解決: 部品の外枠は [spec/elements/](../packages/slides-core/src/spec/elements/) の部品のモジュール（確かめる `check…`、高さを見積もる `measure…`、置く `place…`）で位置と大きさを決め、`emit` で組むメソッド（`SceneBuilder`）の呼び出しにする。呼び出しの引数は [spec/draw.ts](../packages/slides-core/src/spec/draw.ts) の型が決めるので、引数を足したらそこにも足す。部品の JSON の型は `SPEC_EL` から作る（`composer.ts` の `BuiltinElement`、中の形は `@kumu/elements/spec/types` の `SpecElement`）。新しい部品は、`spec/element-layout.ts` の `check`・`measure`・`placeInner` の `switch` にも足す。デッキの読み込みは [spec/read-pages.ts](../packages/slides-core/src/spec/read-pages.ts)、章・composer の展開は [spec/compose-deck.ts](../packages/slides-core/src/spec/compose-deck.ts)、ページの配置は [spec/layout-page.ts](../packages/slides-core/src/spec/layout-page.ts)、テーマは [theme.ts](../packages/slides-core/src/theme.ts) の読み込み・検証と、それを使う処理まで追う。以降も設定が影響する層を更新する。
3. [layout/element-builder.ts](../packages/slides-core/src/layout/element-builder.ts) で `SceneNode` にする（pt の座標。足りない種類・属性は [@kumu/core/scene](../packages/core/src/scene.ts) の型に足す）。
4. Slides の要求: [presentation/encode.ts](../packages/slides-google/src/presentation/encode.ts) で要求にする。[presentation/simulate.ts](../packages/slides-google/src/presentation/simulate.ts)（要求 → presentations.get の形。lint と compare が読む）は知らない種類の要求を黙って捨てる。新しい要求や属性を出すなら、`simulatePresentation()` が必要な値を保持することを確認し、未対応の処理を足す。
5. 描画: [node-svg.ts](../packages/render/src/node-svg.ts) で描く。保存した Google のデッキからも使う属性は、[presentation/decode.ts](../packages/slides-google/src/presentation/decode.ts) で SceneDeck に読み込む。Google が決める中身は Google の描き方を真似る。描画を変えたら `bun tools/gen_web.ts` を実行し直す。
6. 見本: `fixtures/parity/` にページを足し、`deck.json` の `pages` の末尾に加える。末尾に足せば、保存済みの Google の画像のページ番号がずれない。[google.test.ts](../packages/slides-google/test/google.test.ts) の parity のハッシュ比較と、[live.test.ts](../packages/cli/test/live.test.ts) のページ数の期待値も更新する。既存ページの Python 由来のハッシュは維持し、Python にない新しい記述の検証は別に足す。
7. Google との比較: テスト用の Drive のフォルダに組み、`kumu compare … --presentation <デッキ>` で比べ、定数を直す（[compare.md](compare.md)、[live-check.md](live-check.md)）。
8. 参照の保存: `googleReference(pid, { size, out: "fixtures/compare/parity/<size>" })` で、同じデッキの `small`・`medium` 両方の全ページの画像と、`medium/presentation.json` を更新する（[compare.md](compare.md)）。画像だけを足すと、古い構造参照とページ数が合わず比較が止まる。`small/presentation.json` は medium と同じなので保存しない。その後 `KUMU_UPDATE_COMPARE=1 bun test packages/cli/test/compare.test.ts` で `expected.json` を書き直す。書体を取得できず描画テストがスキップされていないことも確認する。残った差は、直す場所（`svg`・`google`・`engine`）ごとに `notes` に書く。以後の回帰テストは Google を呼ばない。

新しいキーを足すだけなら、そのキーを書かないページの出力は変えない。既定値やレイアウトを変えて `fixtures/` の期待値が変わるなら、`KUMU_WRITE_FIXTURES=1 bun test` で書き直し、理由を PR に書く。
