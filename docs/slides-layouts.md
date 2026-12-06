# 名前つきの版面（pageLayouts）でページの配置を決める

公開 JSON では扉を `divider` と書く。Google のレイアウト説明欄に保存する `ai-deck-factory layout=section:…` と内部識別名は、既存テンプレートを読めるよう `section` のまま維持する。テーマの入出力でだけ名前を変換する。

旧テンプレートにカスタム版面名 `divider` がある場合も、そのまま読み戻せる。ただし公開 JSON への書き出しは、組み込み名との衝突を避けるためエラーで止める。書き出すには、そのカスタム版面と参照先を別名へ移行する必要がある。

## 実装の状態（2026-12-03）

下の計画の第 1〜6 段を、1 つの変更でまとめて実装した。新しいキーを書かないデッキでは、`fixtures/slides/` の要求・`local.json`・ページのハッシュは変わっていない（`KUMU_WRITE_FIXTURES` を使わずに `bun test` が通る）。
変わったのは、書けるキーの一覧を並べるエラーの文（`fixtures/spec/cases.json` の 1 件、`misc.json` の早見表、テーマの知らないキーの文）と、`fixtures/slides/schema.json`（Python 版の `schema.json` から移した比較先）。

- コード: [layouts.ts](../packages/slides/src/layouts.ts)（組み込みの版面とフッター、合わせ方、検証、警告）。読むところは `theme.ts`（`state.layouts`、目印、`numberPlace`・`numberReqs`）、`deck.ts`（版面・`fit`・背景）、`spec/files.ts`（本文の領域、`areas`、`background`）、`lint.ts`、`local.ts`・`svg.ts`、`google/build.ts`。
- テスト: [layouts.test.ts](../packages/slides/test/layouts.test.ts)、`google.test.ts`（`fit: cover` の画像の使い回し・送り直し・持ち主のページ）、`template.test.ts`（パターンの `pageLayout` とページ番号の枠）、`role-colors.test.ts`。
- 見本: `fixtures/parity/deck_layouts.json`（10 ページ。テーマは `fixtures/parity/themes/layouts.json`、画像は `fixtures/parity/img/` の色の帯）。Google の画像と形は `fixtures/compare/parity-layouts`（[compare.md](compare.md)）。

計画と違うところ:

- 組み込みの値: `cover.speaker` は `{x: 0.6, y: 6.25}`（12pt、タイトルと同じ色。幅を書かなければタイトルの幅）。`image-left` は画像 `{0, 0, 6.667, 6.95}` と文字 `x 7.067・w 5.663`、`image-right` は画像 `{6.667, 0, 6.667, 6.95}` と文字 `x 0.6・w 5.663`。
- テーマの lint の警告（フッターの重なり、版面がフッターの行に重なる）は、組むときの警告（`json/build`、p0）として出す。テーマのファイルだけを見る lint はまだない。
- 解いた形には、書いたときだけ `pageLayout` と `background`（画像は解いたパス）が入る。`areas` の部品は `els` に入り、場所は `<ページ>.areas.<名前>[i]`。
- 暗い背景（`tone: dark`）の本文のページは、タイトル・キッカー・リードとフッターを表紙と同じ色（`TONES.dark`）にする。本文の部品の色は変えない（地に合わせて `color` を書く）。

Google で確かめたこと（2026-12-03。テスト用の一時フォルダで組み、終わったらテンプレート・デッキ・フォルダをゴミ箱に移した）:

- `fit: cover` の切り抜きは、手元の計算と小数 4 けたで合う（差は最大 0.0001）。Google は 0 の辺を省かず、`leftOffset: 0` などと返すことがある。手元は省く。
- 背景の画像と半透明の四角は、`SEND_TO_BACK` で並べた順のまま、ページ番号の枠より下に行く。置き換えたあとの `sourceUrl` は、`replaceImage` に渡した URL と同じ。2 回目の build で表紙だけを変えると、本物の画像は使い回し、運ぶのは仮の画像だけになった。
- ページ番号の枠の大きさは、Google が 3,000,000 EMU の正方形と小数 4 けたの縮尺で返す（高さ 256032 EMU が 255900 になる）。そのため、組むときの位置の確かめは 0.0005 in の差まで同じとみなす。
- 仮の PNG は、はじめチャンクの後ろに 0 が 4 バイト余っていて、Google が画像にしなかった（手元のデコーダーは読めた）。直して、チャンクの並びをテストで確かめる。
- 違う画素の割合は medium で 0.59〜2.22%、large で 0.14〜0.62%（ほかの見本と同じ幅）。形の差は、Google が contain の画像の枠を画像の比に縮めることと、ページ番号の枠だけ。

以下は実装前に書いた計画（そのまま残す）。


タイトルの位置、本文の領域、フッターの位置を、テーマの JSON で変えられるようにする計画。
- 組み込みの名前つきの版面（`page`・`cover`・`divider`・`image-left`・`image-right`）を持つ。テーマの `pageLayouts` で、それを上書きしたり、名前をつけて足したりする。ページは `pageLayout` で名前を選ぶ。
- 著作権表示とページ番号の位置は、ページの型によらず、デッキ全体で 1 つの値をテーマの `footer` に書く。
- 表紙や扉に多い装飾の画像は、2 つの書き方で置く。版面の領域（`areas`）に置くか、ページの背景（`background`）として全面に敷く（「装飾の画像」）。

## 方針

- **省略したときの版面は、今と同じにする。** 組み込みの版面とフッターの既定の値は、今の値と同じにする。今の値とは次のもの。
  - [consts.ts](../packages/slides/src/consts.ts) の `X`・`W`・`Y_KICK`・`Y_TITLE`・`Y_LEAD`・`Y_BODY`・`Y_BODY_NOLEAD`・`BAND_BOTTOM`・`Y_SRC`・`Y_FOOT`
  - `Deck.cover()`・`Deck.divider()`・`Deck.finish()` に直接書いた値
  - `template.ts` の `styles()` がページ番号の枠に書く値

  テーマにもページにも新しいキーを書かなければ、Deck の出力（`fixtures/slides/` の要求・`local.json`・ページの画像のハッシュ）は 1 バイトも変えない。どの段の PR でも、`bun test` でこれを確かめる。
- **Python 版との一致は求めない。** テーマとページの schema に新しいキーを足し、Python 版の `schema.json` との比較から外れてよい。新しいキーを書かない JSON については、解いた形とエラーを今のまま保つ。
- 版面の座標は design の層（`deck.ts`・`spec/files.ts`・`template.ts`）で決める。SVG・HTML・Google は決まった座標を描くだけなので、レンダラーは変えない（[rendering.md](rendering.md)）。
- 書くのは「かたまり」の位置と幅。かたまりの中の並び（タイトルの行数でサブタイトルが下がるなど）は、今のコードが決める。要素ごとに座標を固定すると、文字が 2 行になったときに重なるため。
- `x` は見えている文字の左端で書く（本文と同じ）。文字の枠の内側の余白（`INSET`）はコードの側で引く。`y` は今の定数と同じ意味（文字の枠の上端）にする。
- 版面とフッターの値はテーマから読み、`compile()` の中で `state` に入れる（AGENTS.md）。版面の定数を直接読むところは残さない。

## キーの名前

名前から何を指すかが分かるものにする。今の JSON にある名前（Google のレイアウトの `layout`、表紙と扉のパターンの `variant`）と取り違えない名前にする。

| キー | 書くところ | 意味 |
|---|---|---|
| `pageLayouts` | テーマ | 版面の名前 → 版面。Google のテンプレートのレイアウト（テーマの `cover`・`divider` の `layout`）とは別のもの |
| `pageLayout` | ページ（`page`・`blank`）、テーマの `cover`・`divider` の各パターン | 使う版面の名前 |
| `extends` | `pageLayouts` の各版面 | 元にする組み込みの版面（`page`・`cover`・`divider`）。書かなかった値を受け継ぐ |
| `title` | 版面 | タイトルのかたまり（本文のページはキッカー・タイトル・リード、表紙はキッカー・タイトル・サブタイトル、扉は章番号・タイトル・サブタイトル） |
| `body` | 版面（`page` 系） | 本文の領域 |
| `source` | 版面（`page` 系） | 出典の行 |
| `company`・`speaker` | 版面（`cover` 系） | 会社名・話す人 |
| `areas` | 版面（`page` 系・`cover` 系・`divider` 系）、ページ | 名前つきの追加の領域。版面には位置を、ページには中身の部品を書く |
| `footer` | テーマ | デッキ全体のフッター |
| `copyright`・`pageNumber` | `footer` | 著作権表示・ページ番号 |
| `background` | ページ（`page`・`blank`・`cover`・`divider`） | ページ全面に敷く背景の画像。`src`・`fit`・`overlay`・`tone` を持つ |
| `fit` | 部品の `image`、`background` | 画像の収め方。`contain`（全体を見せる。余白が出る）か `cover`（枠を埋める。はみ出しを切る）。CSS の `object-fit` と同じ意味 |
| `overlay` | `background` | 画像の上に重ねる半透明の色。`color`（色の役割の名前）と `opacity`（0〜1） |
| `tone` | `background` | 背景の明るさ（`dark`・`light`）。文字とフッターの色を決める。テーマの表紙と扉のパターンの `tone` と同じ意味 |

- 組み込みの版面の名前は、ページの型（`"type": "page"`）とテーマのキー（`cover`・`divider`）に合わせる。`divider` は扉（`"type": "divider"`）の版面で、テーマの `divider` が扉のパターンを並べるのと同じ対応にする。
- 領域は `{x, y, w, h}` で書く。`title`・`source`・`company`・`speaker` は中身で高さが決まるので、`h` を書かない。

## いまの形

| ところ | 置き方 | 決めているところ |
|---|---|---|
| 本文のページ（`type: "page"`） | キッカー 0.4 in、タイトル 0.62 in、リード 1.2 in。本文は 1.62 in から（リードがあれば 1.78 in）、下端は 6.6 in（結論バンドがあればその上 0.2 in）。出典 6.68 in。左右は `X = 0.6`・`W = 12.13` | `deck.ts` の `page()`・`band()`・`source()`、`spec/files.ts` の `specPage()` |
| 型のないページ（`type: "blank"`） | タイトルなし。本文は本文のページと同じ 1.62 in から | `spec/files.ts` の `specPage()` |
| 表紙（`type: "cover"`） | キッカー 2.3 in、タイトル 2.7 in、サブタイトルはタイトルの行数で下がる。会社名 6.7 in。幅はパターン（variant）の `w` | `deck.ts` の `cover()` |
| 扉（`type: "divider"`） | 章番号 1.9 in、タイトル 3.45 in、サブタイトル 4.2 in | `deck.ts` の `divider()` |
| 著作権表示 | `foot: false` を除く全ページ（表紙も含む）に、文字の枠 `x = X − INSET`・`y = 7.08`・`w = W − 1.2`・`h = 0.28`（9pt）を置く | `deck.ts` の `finish()` |
| ページ番号 | テンプレートのマスター・Blank・表紙と扉のレイアウトにある枠。テンプレートを作るときに、右端を本文の右端（`X + W`）、幅 1.0 in、高さ 0.28 in、上端を `Y_FOOT + INSET` にする（枠の内側の余白が 0 なので、著作権表示の文字の上端とそろう）。ページは枠を受け継ぐ。1 枚目と `foot: false` のページの番号は消す | `template.ts` の `styles()`、`deck.ts` の `slide()`・`finish()` |

同じ値を読んでいるところ:

- `lint.ts` の `BODY_TOP`・`BODY_BOTTOM`・`FOOT_TOP`（本文の領域とフッターの検査）と、`Y_LEAD`（リードの見分け）。
- `template.ts` の見本のページ（`Y_BODY`）。

テーマの `cover`・`divider` は、Google のテンプレートのレイアウト（背景の絵柄）を選ぶ並び。持つ値は `w`（文字の幅）と `tone`（地の明るさ）だけ。

手元の画像（`svg.ts`）は、レイアウトから受け継いだページ番号の枠を描かない（`svg.ts:354` の shortcut）。

## テーマに書く形

```json
{
  "apiVersion": "slides/v1",
  "kind": "theme",
  "footer": {
    "copyright": { "x": 0.6, "y": 7.08, "w": 10.73 },
    "pageNumber": { "x": 11.73, "y": 7.08, "w": 1.0 }
  },
  "pageLayouts": {
    "page": {
      "title": { "x": 0.6, "y": 0.3, "w": 12.13 },
      "body": { "x": 0.6, "y": 1.3, "w": 12.13, "h": 5.5 }
    },
    "cover": {
      "title": { "x": 0.6, "y": 2.0, "w": 6.0 },
      "company": { "x": 0.6, "y": 6.7, "w": 6.0 }
    },
    "cover-right": {
      "extends": "cover",
      "title": { "x": 7.0, "y": 2.3, "w": 5.7 }
    },
    "photo-left": {
      "extends": "page",
      "title": { "x": 6.9, "y": 0.4, "w": 5.8 },
      "body": { "x": 6.9, "y": 1.6, "w": 5.8, "h": 5.0 },
      "areas": { "photo": { "x": 0, "y": 0, "w": 6.67, "h": 6.95 } }
    }
  },
  "cover": [
    { "layout": "Cover A", "tone": "dark" },
    { "layout": "Cover B", "tone": "light", "pageLayout": "cover-right" }
  ]
}
```

- `footer` はデッキ全体で 1 つ。ページの型や版面では変えない。
- `pageLayouts` の名前が組み込みと同じなら、組み込みを上書きする。書いた項目だけを変え、書かなかった項目は組み込みの値を使う。
- 新しい名前には `extends`（`page`・`cover`・`divider`）を書く。`extends` から、どんなかたまりがあるかと既定の値を受け継ぐ。組み込みの `image-left` などは `extends` に書けない（元にするのは 3 つだけ）。
- 表紙と扉のパターンは、`pageLayout` で版面を選べる。書かなければ `cover`・`divider`。

### 表紙と扉のタイトルの幅（パターンの `w` との関係）

パターンの `w` は、テンプレートを作るときに `measured()` が測る値（`textW`）。テンプレートのタイトルの枠の右端から `X − INSET` を引いた、文字の枠の幅（内側の余白を含む）。テンプレートの置き物に文字が重ならないための値なので、作り直すたびに書き換わる。版面の `title.w` は見えている文字の幅なので、`w − 2·INSET` が同じ幅にあたる。

タイトルの幅は、次の順で決める。

1. テーマの `pageLayouts` に書いた `title.w`。パターンが選んだ版面と、その `extends` の元（テーマで上書きした `cover`・`divider`）のどちらに書いてもよい。テーマに書いた値は、測った値より優先する。
2. 1 がなければ、パターンの枠の右端（`X − INSET + w`）までの幅。`title.x` を動かした分だけ幅も増減する。
3. どちらもなければ、組み込みの枠の右端（`X + W + INSET`）までの幅。`title.x` が既定のままなら、見えている文字の幅は `W`（12.13）になる。

幅を書かずにタイトルを右端まで移動して文字の幅が残らないときや、決めた枠がページの右端を越えるときはエラーにする。

- 会社名（`company`）と話す人（`speaker`）の幅を書かなければ、タイトルの幅を継承し、それぞれの `x` からページの右端までに収める。幅を明示した枠がページの右端を越えるときはエラーにする。
- 1 で決めた幅がパターンの `w` より右に出るときは、組むときに警告する（`json/build`。「表紙のタイトルがテンプレートの置き物に重なる見込み」）。止めはしない。写真の領域に合わせて、わざと狭めたり広げたりできるようにするため。
- `measured()` は、パターンの `w` と `tone` だけを書き換え、`pageLayout` などほかのキーは残す（次の節）。

### テンプレートを作り直しても、パターンの `pageLayout` を残す

- `measured()`（`template.ts`）は、表紙と扉のパターンを `{layout, w, tone}` だけで作り直すので、そのままだと `pageLayout` が消える。テーマのパターン（`t0[k][i]`。`pick()` に渡した名前と同じ順）のほかのキーを残し、その上に、測った `w`・`tone` を書く形にする。測れなかった `w` は、今と同じく書かない。
- パターンの目印（`layoutMark`。`ai-deck-factory layout=cover:1 w=… tone=…`）にも ` pageLayout=<名前>` を足し、`LAYOUT_MARK` と `themeFrom()` で読む。Google のデッキからテーマを読み戻すとき（lint、テンプレートの見本、テーマを当てないデッキの build）は、この目印からパターンを作り直すため。末尾に足すので、古い版の正規表現も今のまま読める（`pageLayout` を読まないだけ）。
- テスト（疑似 API の template のテスト）: `pageLayout` を書いたテーマでテンプレートを作る。そのあと次の 3 つで `pageLayout` が残ることを確かめる。`themeFrom(themePages(…))` だけでは `measured()` を通らないので、これで足りない。
  - `measured()` の戻り
  - ワークスペースに書き戻すテーマのファイル
  - テンプレートの目印から `themeFrom()` で読んだテーマ

### 全体のフッター（`footer`）

| かたまり | 意味（既定の値） |
|---|---|
| `copyright` `{x, y, w}` | 著作権表示（`Internal Only`・`Confidential` の付記を含む）の文字の左端・上端・幅（0.6・7.08・10.73）。文字の枠は `x − INSET`、幅 `w + 2·INSET`、高さ 0.28 in |
| `pageNumber` `{x, y, w}` | ページ番号の枠の左端・上端・幅（11.73・7.08・1.0）。枠の内側の余白が 0 なので、コードが `y + INSET` に置き、著作権表示の文字の上端とそろえる。高さ 0.28 in |

- 著作権表示は `Deck.finish()` がページごとに置いている。`footer.copyright` を読むようにするだけで、全ページに効く。
- ページ番号の枠は、テンプレートのレイアウトにある。テンプレートを作るとき（`styles()`）は、これまでどおり毎回この値で置く。
- `footer.pageNumber` を書いたテーマで組むときは、デッキのマスター・Blank・表紙と扉のレイアウトにあるページ番号の枠の、今の位置を読む。`footer.pageNumber` と違えば、置き直す要求を送る。会社のテンプレートが置いた位置も、この値で上書きする。書かなければ、組むときの要求は今と同じで、テンプレートの位置のまま使う。
  - この確かめは、テーマの差（`themeDiff`）と別にする。今の `build()` は、テーマの目印がデッキと違うときだけ `themeReqs()` を送る（`google/build.ts` の 400 行あたり）。目印が同じでも、画面で番号の枠を動かしたあとなら位置は違う。そのため、目印ではなく、枠の実際の位置（`transform` と `size` から出す EMU の枠）と比べる。
  - 違う枠の要求は、テーマを書く束（目印が違うときは `themeReqs()` と同じ束）で送る。`plan` にも「ページ番号の位置」として出す。同じなら何も送らない。
  - 実際の位置は、build と `plan` がデッキを読む 1 回の GET で取る。今の `DECK_FIELDS`（`google/notes.ts`。`PLAN_FIELDS` と CLI の `remote()` もこれを含む）は、マスターの要素は `objectId,description,shape`、レイアウトの要素は `objectId,description,shape(placeholder)` だけで、`transform`・`size` を読んでいない。両方の `pageElements` に `transform,size` を足す。GET を増やさず、応答が少し大きくなるだけ。
  - 置く式は 1 つの関数（`numberPlace`）にし、テンプレートを作るとき（`styles()`）、組むときの確かめ、テスト（`themePages` の枠）で同じものを使う。
- 既定の値は、今の式（`X − INSET`、`W − 1.2`、`X + W − 1.0`、`Y_FOOT + INSET`）と同じ EMU になることを、fixture で確かめる。足し引きの順で丸めがずれるなら、既定は今の式のまま持ち、テーマに書いた値だけを新しい式で計算する。
- 字の大きさ（9pt）と色（地の明るさで決まる）は変えない。
- フッターは実際に描く枠（著作権表示の左右の余白、ページ番号の上端の補正、高さ 0.28 in を含む）がページ内に収まる必要がある。lint は設定された著作権の文言と位置、ページ番号のプレースホルダーでフッターを識別する。同じ行のほかのテキストにも通常の点検をかける。版面の目印がない古いデッキだけは、既定のフッター行による従来の判定を使う。

### 組み込みの版面とかたまり

| 名前 | かたまり | 意味（組み込みの値） |
|---|---|---|
| `page` | `title` `{x, y, w}` | キッカーの上端が `y`。タイトルは `y + 0.22`、リードは `y + 0.8`（0.6・0.4・12.13） |
| | `body` `{x, y, w, h}` | リードがないときの本文の上端が `y`。リードがあれば 0.16 in 下げる。下端 `y + h` は、結論バンドの下端と、出典がないときの本文の限り。結論バンドの左右は `x`・`w`（0.6・1.62・12.13・4.98。下端 6.6） |
| | `source` `{x, y, w}` | 出典の行（0.6・6.68・12.13） |
| | `areas` | 名前 → `{x, y, w, h}`。`page` にはない |
| `cover` | `title` `{x, y, w}` | キッカーの上端が `y`。タイトルは `y + 0.4`、サブタイトルはタイトルの行数で下がる（0.6・2.3・パターンの `w`） |
| | `company` `{x, y, w}` | 会社名（0.6・6.7・`title.w`） |
| | `speaker` `{x, y, w}` | 話す人（第 4 段で足す） |
| | `areas` | 名前 → `{x, y, w, h}`。装飾の画像など。`cover` にはない（第 6 段で足す） |
| `divider` | `title` `{x, y, w}` | 章番号の上端が `y`。タイトルは `y + 1.55`、サブタイトルは `y + 2.3`（0.6・1.9・パターンの `w`） |
| | `areas` | `cover` と同じ（第 6 段で足す） |
| `image-left`・`image-right` | `page` と同じ ＋ `areas.image` | ページの左（右）半分を `image` にし、反対の半分に `title` と `body` を置く。`image` の下端はフッターの上で止める（第 3 段で足す） |

`type: "blank"` は版面の `body` と `areas` だけを使う（タイトルを置かないので `title` は使わない）。

本文の下端は、コードの中では今と同じく `bottom`（6.6）で持つ。JSON の `h` は、読むときに `bottom = y + h` にする。組み込みの値は `bottom` で持ち、`y + h` の丸めに頼らない。

### 検証

テーマを読むとき（`readTheme`）に止める。メッセージは日本語の `OdError` にする。

- 版面の名前は英小文字・数字・`-` だけ。組み込みでない名前に `extends` がない。`extends` が `page`・`cover`・`divider` のどれでもない。
- 数が有限で 0 以上、`w`・`h` が 0 より大きい。かたまりがページ（13.33 × 7.5 in）の外にはみ出す。
- `areas` の名前が、その版面のかたまりの名前（`title`・`body`・`source`・`company`・`speaker`）と同じ。`cover` 系でない版面に `company`・`speaker` がある。
- 表紙と扉のパターンの `pageLayout` が、ない版面や、系統の違う版面（表紙のパターンに `divider` 系の版面など）を指している。

止めずに、テーマの lint で警告するもの:

- `footer.copyright` と `footer.pageNumber` が重なる。
- 版面の `body`・`source`・`areas` が、フッターの行（`footer` の上端から 0.28 in）に重なる。

## ページに書く形

```json
{
  "type": "page",
  "pageLayout": "image-left",
  "title": "…",
  "body": [ … ],
  "areas": { "image": [ { "type": "image", "src": "…" } ] }
}
```

- `pageLayout` は `page`・`blank` に書ける。書かなければ `page`。`page` 系の版面だけを選べる。表紙と扉の版面は、パターン（`variant`）がテーマで選ぶ。
- `areas` の部品は、その領域の左上から、本文と同じ決まり（`SpecPage.flow`）で積む。領域の下端を越えたら、本文と同じように警告する。
- 矢印は、本文と `areas` の部品のあいだもつなげる（同じ `SpecPage` で解く）。
- ない版面や、版面にない `areas` の名前を書いたら止める。メッセージには選べる名前を並べる。
- 解いた形（`resolved`）には、書いたときだけ `pageLayout`・`areas` が入る。

## 装飾の画像

表紙と扉には、装飾の画像が入ることが多い。置き方は 2 つ用意する。どちらも、新しいキーを書かなければ今の出力のまま。

| 置き方 | 位置を決めるもの | 向いているもの |
|---|---|---|
| 版面の領域（`areas`） | テーマ（版面ごとに 1 回） | 右半分の写真、決まった位置の飾りなど、デッキの中で同じ位置に置く画像 |
| ページの背景（`background`） | ページ（全面に固定） | ページ全体に敷く写真。文字は画像の上に載る |

Google のテンプレートのレイアウトにある置き物（ロゴ、線など）は、今のまま使う（`template.ts` の `alignDecor`）。ここで足すのは、デッキの JSON から画像を置く方法。

### 今の画像の置き方と、Slides API で決まっていること

- `Deck.image()` は `createImage` を送る。Slides は画像の縦横の比を保ち、渡した枠の中に収めて中央に置く（`contain`）。手元の SVG も同じ収め方で描く（`svg.ts` の `preserveAspectRatio="xMidYMid meet"`）。
- Slides API では、画像の切り抜き（`cropProperties`）は読むだけで、書けない。枠を埋めて切れるのは、`replaceImage` の `imageReplaceMethod: "CENTER_CROP"` だけ。`CENTER_CROP` は、今ある画像の要素の大きさを埋める。
- `createImage` は、画像の縦横の比を保って枠の中に縮めた大きさで、要素を作る。そのため、同じ画像の URL で作ってから `CENTER_CROP` で置き換えても、縮めた大きさのままで、枠は埋まらない。
- 確かめた（2026-12-03）: 使い捨てのプレゼンで、横長の画像（272 × 92）を縦長の枠（2 × 4 in）に置いた。確かめたあと、プレゼンはゴミ箱に移した。

  | 手順 | 要素の大きさ | `cropProperties` |
  |---|---|---|
  | `createImage` だけ | 2.000 × 0.676 in（上下の中央） | なし |
  | `createImage` ＋ 同じ URL で `CENTER_CROP` | 2.000 × 0.676 in（変わらない） | なし |
  | 枠と同じ比の仮の画像で `createImage` ＋ 本物の画像で `CENTER_CROP` | 2.000 × 4.000 in（枠のとおり） | `leftOffset`・`rightOffset` が 0.4154、`topOffset` が 0（`bottomOffset` は省かれる） |

  左右の 0.4154 は、`(1 − 枠の比 / 画像の比) / 2 = (1 − 0.5 / 2.957) / 2` と合う。
- 枠を埋める（`cover`）には、**枠と同じ縦横の比の仮の画像で `createImage` し、同じ要求の束の中で、本物の画像に `replaceImage`（`CENTER_CROP`）する。**
- 手元の画像は、要求の中では `@IMG<番号>` で、build が Drive に上げた URL に置き換える。置き換えは要求の中のどこでも効くので、`replaceImage` の `url` にも使える。
- ページの要素は、あとで足したものが上に重なる。ページ番号の枠（`<sid>_n`）は `createSlide` でいちばん下にできるので、あとから全面の画像を置くと番号が隠れる。背景は `updatePageElementsZOrder` の `SEND_TO_BACK` で、いちばん下に送る。
- ページの背景の塗りに画像を使う方法（`pageBackgroundFill.stretchedPictureFill`）は取らない。縦横の比を保たずに引き伸ばすので、16:9 でない画像は歪む。

### 部品の `image` の `fit`

```json
{ "type": "image", "src": "photo.jpg", "fit": "cover" }
```

- `contain`（既定。今と同じ）か `cover`。
- `cover` のときは、枠と同じ比の仮の画像で `createImage` し、本物の画像の URL で `replaceImage`（`CENTER_CROP`）を送る。
  - 仮の画像は、Deck が手元で作る単色の PNG。長い辺 4096 px で、比の誤差は 0.03% 未満。全面の背景なら 0.002 in 未満のずれになる。
  - 置き場所は OS の一時フォルダの下で、名前は大きさから決める。中身が同じなら、ハッシュも同じになる。
  - 手元の画像と同じく `deck.images` に入れ、build が Drive に上げる。外のサービス（`wsrv.nl` など）には頼らない。
  - PNG は `node:zlib` で書く。1 色なので、数 KB に収まる。
  - 仮の画像は、置き換えたあとデッキに残らない。そのため、次の build で前の画像の URL を使い回せない。`cover` の画像があるページを作り直すたびに、ほかの画像と一緒に運ぶ（運ぶのは 1 回 4〜5 秒で、枚数によらない）。`// shortcut: 仮の画像は毎回運ぶ。仮の画像を使い回せる URL を持てたら外す` を付ける。
- 領域（`areas`）に置いた画像で `w`・`h` を書かなければ、領域の大きさにする。このとき、縦横の比は要らない（URL の画像でも `h` を書かなくてよい）。

### 版面の領域（`areas`）を表紙と扉にも

```json
"pageLayouts": {
  "cover-photo": {
    "extends": "cover",
    "title": { "x": 0.6, "y": 2.3, "w": 6.0 },
    "areas": { "image": { "x": 6.67, "y": 0, "w": 6.67, "h": 7.5 } }
  }
},
"cover": [{ "layout": "Cover A", "tone": "dark", "pageLayout": "cover-photo" }]
```

```json
{ "type": "cover", "kicker": "…", "title": "…", "areas": { "image": [ { "type": "image", "src": "hero.jpg", "fit": "cover" } ] } }
```

- 本文のページの `areas`（第 3 段）と同じ仕組みを、`cover` 系と `divider` 系の版面にも広げる。ページの `cover`・`divider` にも `areas` を書けるようにする。
- 表紙と扉の `areas` の部品は、タイトルのかたまりより先に置く（文字が上に重なる）。
- 版面にある領域をページが使わなければ、何も置かない（空けておく）。領域に既定の中身（`content`）を書いていれば、それを置く（次の節）。

### 領域の既定の中身（`content`。2026-12-06 に足した）

どのデッキの表紙にも出るロゴや飾りの線は、テーマの領域に既定の中身として書く。

```json
"pageLayouts": {
  "cover": { "areas": { "logo": { "x": 0.6, "y": 0.5, "w": 1.6, "h": 0.5,
    "content": [{ "type": "image", "src": "acme-logo.png", "fit": "contain" }] } } }
}
```

- 中身は部品の並びで、ページの `areas` と同じ決まりで領域の左上から積む。色は役割の名前で書く。表紙と扉では、タイトルより下に置く。
- ページが同じ名前の領域を書けば、ページの中身に替わる。`"logo": []` で消える。
- 手元の画像のパスは、テーマのファイルからの相対パス。URL（`https://`）の画像は、そのまま使う。画像は `deck.images` に入るので、同じパスで中身だけを替えても、そのページを組み直す（`pagesOf` は手元の画像を中身のハッシュにする）。
- テーマの目印には、書いたとおりに入れる（パスは解かない。画像の中身は入れない）。テーマのファイルを渡さずに組むとき（デッキの目印からテーマを読む）、中身に手元の画像があれば、Google に書く前に止める（`plan` も同じ）。テーマのファイル（`--theme-file`）と画像を置いて組み直す。
- ブラウザー（`compileDeck`）では、テーマのファイルと画像を `files` で渡す。画像がなければ、テーマのファイルの場所を付けて止める。
- design（[designs.md](designs.md)）は、テーマの中身の部品を書き換えない。

### ページの背景（`background`）

```json
{
  "type": "cover",
  "kicker": "…",
  "title": "…",
  "background": {
    "src": "hero.jpg",
    "fit": "cover",
    "overlay": { "color": "INVERSE", "opacity": 0.55 },
    "tone": "dark"
  }
}
```

- `page`・`blank`・`cover`・`divider` に書ける。
- `src` は、部品の `image` の `src` と同じ書き方（手元のパス、URL、`png(…)`）。
- `fit` の既定は `cover`（全面を埋める）。`contain` にすると、余白にはページの地の色が見える。
- 置き方:
  1. ページの全面（13.33 × 7.5 in）に画像を置く。
  2. `overlay` があれば、同じ大きさの四角を `overlay.color` の塗り（不透明度 `opacity`。Slides の `solidFill.alpha`）で重ねる。
  3. 画像と四角を `updatePageElementsZOrder` の `SEND_TO_BACK` で、ページのいちばん下に送る（ページ番号の枠より下）。

  ページの要素は Google のテンプレートのレイアウトの置き物より上に描かれるので、背景はテンプレートの置き物を隠す。
- `tone` は、タイトルなどの文字とフッターの色を決める（`TONES`）。書かなければ、`overlay` があればその色の明るさ（`@od/core` の `lum`）で決め、なければ今のページの決め方（表紙と扉はパターンの `tone`、本文のページは明るい地）にする。
- 代替テキストは付けない（装飾なので、スクリーンリーダーに読ませない）。
- `blank` の `backgroundColor`（地の色）と一緒に書ける。地の色の上に画像を敷く。

### build（変わったページだけを作り直す、画像の使い回し）

`google/build.ts` には、新しい 2 つの要求と仮の画像が通らないところが 3 つある（2026-12-03 に、今の関数で確かめた）。

1. **要求の持ち主のページ（`pagesOf`）。** `pagesOf` は要求を、`objectId`・`groupObjectId`・`elementProperties.pageObjectId`・グループの子から、持ち主のページに振り分ける。`replaceImage` は `imageObjectId`、`updatePageElementsZOrder` は `pageElementObjectIds` で要素を指すので、今は `KeyError: undefined` で止まる（どちらも再現した）。
   - `replaceImage` は `imageObjectId` の持ち主のページ、`updatePageElementsZOrder` は `pageElementObjectIds` の要素の持ち主のページにする。並びの要素が 2 つのページにまたがれば止める（Deck は 1 ページの中でしか送らない）。
   - ページの中身のハッシュ（`pagesOf` のもう 1 つの戻り）は、そのページの要求の中のすべての `@IMG` を中身のハッシュに置き換えて取っている。仮の画像と本物の画像の両方がハッシュに入るので、本物の画像だけを差し替えても、そのページは作り直しになる。ここは直さなくてよい。
   - テスト: `cover` の画像と背景のあるページと、ないページを組む。次の 2 つを確かめる。
     - 1 ページの本物の画像だけを差し替えると、そのページの要求（`createImage`・`replaceImage`・`updatePageElementsZOrder`）だけを送り、ほかのページの ID は残る。
     - 変えなければ `plan` が何も作り直さない。
2. **画像の使い回し（画像の ID の末尾のハッシュと `placed`）。** これは、ページを作り直すかどうかとは別の仕組みで、前に組んだ同じ画像の URL を使い回して、運ぶ時間を省く。
   - 画像の ID の末尾には、`createImage` の画像の中身のハッシュを付ける（389 行あたり）。
   - 記録（`placed`。ID → 入れた URL）には、`createImage` の `url` を書く（470 行あたり）。
   - 次の build は、記録の URL と今の `sourceUrl` が同じ要素の `contentUrl` を使い回す（`deckImages`）。

   仮の画像で作ると、ID のハッシュと記録の URL は仮の画像のものになる。置き換えたあとの `sourceUrl` は本物の画像の URL なので、記録と合わず、本物の画像を使い回せない。そこで、次のようにそろえる。
   - `cover` の画像では、ID の末尾のハッシュを、本物の画像（`replaceImage` の `url` の `@IMG`）の中身に、枠の縦横の比を足して取る。比を足すのは、使い回す `contentUrl` が切り抜いたあとの画素かもしれず、比の違う枠に使うと切れ方がずれるため。比が同じなら、切り抜いた画像をもう一度中央で切っても、同じ画像になる。
   - 記録には、`replaceImage` の `url` を書く（置き換えたあとの `sourceUrl` と比べるため）。
   - 使い回す URL は、`replaceImage` の `url` に入れる。仮の画像は使い回さない（上の shortcut）。
   - 本物の画像が URL の画像（`@IMG` でない）なら、今の URL の画像と同じく使い回しの対象にしない。仮の画像の中身のハッシュも ID に付けず、記録にも書かない（使い回せない記録を残さない）。
   - テスト: `deckImages` が、`cover` の画像の記録から本物の画像の `contentUrl` を返す。比の違う枠の同じ画像は、使い回さない。
3. **期限の切れた URL の送り直し。** 送った要求のうち、前に組んだ画像の URL を Google が読めなかったときは、画像を運び直して 1 回だけ送り直す。今は、失敗した要求が `requests[i].createImage` で、その `url` が使い回した URL のときだけ送り直す（419 行あたり）。
   - `requests[i].replaceImage` で、その `url` が使い回した URL のときも送り直す。
   - テスト（疑似 API）: `replaceImage` が URL を読めないと、運び直して 1 回だけ送り直し、2 回目は送り直さない。

### 手元の形と描画

- `local.ts`: 3 つの要求を写す。
  - `replaceImage`（`CENTER_CROP`）: 画像の `contentUrl` を本物の画像にする。大きさは `createImage` の枠のまま（Google と同じ）。手元の画像なら、`imageRatio` で比を読み、Google と同じ式で `cropProperties` を書く（0 の辺は省く）。URL の画像は比が分からないので、置き換え方（`CENTER_CROP`）だけを要素に残す。
  - `updatePageElementsZOrder`（`SEND_TO_BACK`）: 要素をページの並びの先頭に移す。
  - 四角の塗りの `alpha`: 今の `updateShapeProperties` の写し方で残る。
- `svg.ts`: 画像が `cropProperties` を持てば、その切り抜きで描く（Google から読んだデッキと、手元の画像）。置き換え方（`CENTER_CROP`）だけを持つ画像（URL の画像）は、`preserveAspectRatio="xMidYMid slice"` で描く（`<image>` の枠の外は切れる。中央で切るので、Google と同じ切り方）。塗りの `alpha` は、今も読んでいる。svg.ts を変えたら `gen_viewer.ts` を実行し直す。
- `local.json` は、Google の `presentations.get` と同じ形にする（大きさは枠、`cropProperties` は 0 でない辺だけ）。URL の画像の置き換え方は Google の形にない値なので、`// shortcut: URL の画像は比が分からず cropProperties を書けない。URL の画像の大きさを読むようにしたら外す` を付ける。

### lint

- 画像の上の文字のコントラスト: 画像の明るさは見ない。その代わり、画像が「どんな色でも」読めるかを確かめる。
  - 半透明の色を重ねた地の色は、画像のその点の色によって変わる。とりうる色は、画像を黒（`000000`）にしたときと白（`FFFFFF`）にしたときの 2 色のあいだにある。重ね方は Slides と SVG と同じく、sRGB の成分ごとに `α·重ねる色 + (1 − α)·画像`。重ねる色が何枚あっても、下から順に同じ式で重ねる。
  - 地の相対輝度（`@od/core` の `lum`）は、画像の成分について単調なので、`[黒にしたときの輝度, 白にしたときの輝度]` の範囲に収まる。
  - 文字の色の輝度がこの範囲の中にあれば、画像の色によってはコントラストが 1 になる。このときは保証できないので、新しい `layout/text-on-image`（警告）で「画像の上の文字。読めるかを画像で確かめる」と出す。
  - 範囲の外にあれば、コントラストがいちばん低いのは、文字の輝度に近いほうの端。その色を地として、今のコントラストの検査をかける（画像によらない値なので、`estimate` にしない）。
  - `opacity` が 1 なら範囲は 1 色になり、今の単色の地と同じ検査になる。`overlay` がない（または `opacity` が 0）なら、範囲は黒から白までで、どの文字の色も中に入るので、いつも `layout/text-on-image` になる。白い写真に不透明度 0 の黒を重ねた白い文字も、これで見逃さない。
  - 例: navy のテーマの `NAVY`（`1B3139`）を `opacity` 0.55 で重ねると、地は `0F1B1F`（黒い画像）から `828E92`（白い画像）のあいだになる。白い文字は、白い画像の側の `828E92` に対して 3.37 で、今の基準では、表紙のタイトル（34pt の太字。3 以上でよい）は通り、11pt の細字（4.5 以上が要る）は通らない。
- 画像の上にあるかどうかは、Google の形から決める（JSON の `background` を見ない）。文字の枠に重なる要素のうち、文字より下（ページの要素の並びで前）にある画像を探す。その画像と文字のあいだにある、文字の枠を覆う塗りの四角を、下から順に重ねる。不透明な塗り（`alpha` が 1）があれば、そこから上だけを見る（今の検査と同じ地になる）。Google から読んだデッキでも、手元で組んだデッキでも同じに決まる。
- 版面の領域（`areas`）がタイトルのかたまりに重なるときは、警告しない（文字を画像の上に載せる版面がありうるため）。上と同じ `layout/text-on-image` で確かめさせる。

## lint がページの版面を知る方法

Google のデッキに目印は書かない。手元のデッキの版面を、今の lint のページの対応づけで引く。

- `kumu lint deck.json --presentation <URL>` は、いつも同じ JSON から手元のデッキを組み、Google のページと対応づけている（`google` の層。build がページの ID の末尾に付ける中身のハッシュ（`pagesOf`）と、ファイル名のキー（`pageNames`）を使う。[lint.md](lint.md)）。
- 手元の `Deck` に「ページの ID → 版面の名前」（`Deck.pageLayouts`）を持たせる。lint は、Google のページに対応した手元のページの版面で、本文の領域とフッターの検査をする。
- 今の `lint()` は `Deck` を受け取らない（`LintOpts` は `copyright`・`metrics`・`warnings`・`local`）。そのため、`LintOpts` に `pageLayouts`（手元のページの ID → 版面の名前）を足し、呼ぶところで渡す。
  - `cli.ts` の lint（123 行あたり）と、`html.ts` の診断（109 行あたり）。どちらも `l.deck` を持っているので、`l.deck.pageLayouts` を渡す。
  - 手元のデッキの lint では、ページの ID がそのまま手元のページの ID なので、表を直接引く。Google のデッキでは、`local` で対応づけた手元のページの ID で引く。
  - 版面の名前から領域を出すときは、**組むときに実際に使った版面とフッターの値**を使う。`markValues(p)`（`p` が持つテーマの目印）からは読まない。
    - 理由: `deckContext()`（`theme.ts`）は、保存したテンプレートの masters・layouts（`--template`）とテーマのファイルを一緒に使うとき、配置はテーマのファイルの値で決める。ところが `p` には、テンプレートを作ったときの目印が残る。テーマのファイルの版面を変えたあとは、`p` の目印の版面が古く、描いた位置と lint の基準が食い違う。
    - `Deck` に、組んだときの値（`Deck.layoutDefs`。組み込みと合わせた `pageLayouts` と `footer`）を残す。`LintOpts` に `layoutDefs` を足し、`cli.ts` と `html.ts` が `l.deck.layoutDefs` を `pageLayouts` と一緒に渡す。lint は自分の `compile()` の中で動き、組んだときの `state` は残っていないので、値で渡す。
    - Google のデッキの lint でも、手元で組んだときの値を使う。Google のデッキが古いテーマで組まれていれば、テーマの目印の違いは今も `google` の層が知らせる。そのうえで、版面の検査は今の JSON とテーマで組むはずの位置を基準にする。
    - `layoutDefs` を渡さない `lint()`（公開 API）は、`markValues(p)` の `pageLayouts`・`footer` を組み込みと合わせて使う。目印もなければ、組み込みの値を使う。
    - テスト（回帰）: `pageLayouts.page.title` を書いたテーマで、テンプレートを作る（疑似 API）。そのあと、テーマのファイルの `title.y` と `footer` を変える。その状態で、`--template` で保存したテンプレートを使って `lint` と `html` を出し、次の 2 つを確かめる。
      - 診断が、変えたあとの版面とフッターで出る。古い目印の値では出ない。
      - `layoutDefs` を渡さない `lint()` は、目印の値で検査する（今の公開 API の動きを保つ）。
  - テスト: `image-left` のページで、`lint()`（手元）・CLI の lint・`html.ts` の `index.html` の診断が、どれも版面の本文の領域で出る。
- 対応する手元のページがないとき（画面で足したページ、`lint()` に `local` や `pageLayouts` を渡さないとき）は、`page` の版面で検査する。画面で足したページは、今も `google` の層が知らせている。
- フッターの位置はデッキ全体で 1 つなので、テーマ（JSON のテーマか、Google のデッキの目印から読んだテーマ）の `footer` で検査する。

この方法を選んだ理由:

- 対応づけはもう lint にあり、新しく足すのは「ページの ID → 版面」の表だけで済む。
- Google のページに目印を書かないので、Google への要求は変わらない（fixture も変わらない）。
- 代替テキストに目印を書く案は取らない。ページ番号の枠は、1 枚目と `foot: false` のページで消すので、目印も残らない。タイトルの枠に書くと、スクリーンリーダーが読み上げる。
- 要素の位置から版面を推し量る案も取らない。タイトルの位置が同じで本文の領域だけが違う版面を、見分けられない。

## テンプレートの目印の長さ（確かめた）

`themeMark` は、テーマの値を、テンプレートのレイアウトにあるページ番号の枠の代替テキストに、JSON で書く。`footer`・`pageLayouts` を足すと長くなるので、上限を確かめた（2026-12-03）。

- Slides API の文書に、`updatePageElementAltText` の `description` の長さの上限は書かれていない。
- 使い捨てのプレゼンを作り、スライドの図形とレイアウトの要素の代替テキストに、1,000 字から 1,000,000 字までを書いた。どれも書けて、`presentations.get` で同じ文字列が読み戻せた。プレゼンは確かめたあとゴミ箱に移した。
- 今の navy のテーマの目印は 142 字。`footer` と、組み込みの版面の上書き 3 つ、名前つきの版面 3 つ（`areas` を 2 つずつ）を足すと、およそ 1,200 字。上限よりずっと短い。
- 目印には、テーマのファイルに書いた `pageLayouts`・`footer` を、書いたとおりに書く。組み込みと合わせた値も、組み込みとの差だけも書かない。省略と明示で動きが違う項目があるため。組み込みと同じ値でも、書いてあれば残す。
  - `title.w`: 書いてあれば、パターンの測った `w` に勝つ。組み込みと同じ 12.13 を書いた場合でも勝つ。
  - `footer.pageNumber`: 書いてあれば、組むたびにページ番号の枠の位置を確かめ、違えば置き直す。既定と同じ値を書いた場合でも確かめる。
  テーマのファイルに書くのは使う人が変えたい項目だけなので、そのまま書いても目印は短い（上の見込みの 1,200 字は、この書き方での値）。
- テスト: 組み込みと同じ値を明示したテーマで、次の 3 つが同じになることを確かめる。
  - 目印に書いて `themeFrom()` で読み戻したテーマが、キーの有無まで元のテーマと同じ（`isDeepStrictEqual`）。
  - 読み戻したテーマで組んだ要求が、元のテーマで組んだ要求と同じ。
  - タイトルの幅と、ページ番号の枠を置く要求の有無。

## 実装で直すところ

| ところ | 変えること |
|---|---|
| `consts.ts` | 版面の定数を、組み込みの版面とフッターの既定の値に移す（新しく `layouts.ts`）。`consts.ts` には残さない |
| `theme.ts` | `state.pageLayouts`・`state.footer` を足し、`useTheme` で組み込みとテーマの値を合わせて入れる。`readTheme` で検証する。`themeExtras` に `pageLayouts`・`footer` を、テーマのファイルに書いたとおりに足す（組み込みと合わせない。差も取らない）。テンプレートの目印（`themeMark`）にも書く。`markValues` は色以外のキーをそのまま読むので、そのまま戻る。`state.variants` に、パターンごとの `pageLayout` を足す。`layoutMark`・`LAYOUT_MARK`・`themeFrom()` で、パターンの `pageLayout` を目印に書いて読む（「テンプレートを作り直しても、パターンの `pageLayout` を残す」）。ページ番号の枠を置く式を `numberPlace` にまとめる（`styles()` と build の確かめで使う） |
| `consts.ts` の `THEME_KEYS`、`spec/schema.ts` の `SPEC_THEME`・`SPEC_PAGE`・`SPEC_TYPES`・`SPEC_UNIT` | `footer`・`pageLayouts`・`pageLayout`・`areas` を足し、表紙と扉のパターン（型の名前 `layouts`）に `pageLayout` を足す |
| `spec/colors.ts` | v2 のテーマとページにも同じキーを通す。色はないので変換は要らないが、[role-colors.test.ts](../packages/slides/test/role-colors.test.ts) で通ることを確かめる |
| `deck.ts` | `page()`・`band()`・`source()`・`cover()`・`divider()` が、選んだ版面の値を読む。`finish()` は `state.footer.copyright` を読む。`page()` と `slide()` に `pageLayout` を渡し、`Deck.pageLayouts` に記録する。組んだときの版面とフッターの値を `Deck.layoutDefs` に残す（lint に渡す）。タイトルを 24pt から縮める判定と、リードが 2 行になる見込みの警告は、`W` ではなく `title.w` で測る。`cover()`・`divider()` のタイトルの幅は、「表紙と扉のタイトルの幅」の順で決め、パターンの `w` より右に出れば警告する。`band()` は、版面の `body.x`・`body.w`・下端で描き、高さは `bandH(…, body.w)` で決める（`spec/files.ts` の下端の限りと同じ値）。版面の定数を直接読むところ（今は `page()`・`cover()`・`divider()`・`band()`・`source()`・`finish()` と `variant()` の既定の幅）を残さない |
| `measure.ts` | `bandH(head, sub)` は、結論バンドの文字の幅を `W − 2·BAND_PAD_X` に決めて行数を見積もる。版面の `body.w` を渡せるようにする（`bandH(head, sub, w = W)`）。幅 5.8 in の版面では、今の式の 0.65 in に対して 0.90 in が要る文がある（レビューで確かめた）。`cols()` の既定の `X`・`W` は、版面を使うところから呼ばない（今の呼び出しは `template.ts` だけで、幅を渡している） |
| `spec/files.ts` | `specPage()` の本文の上端と下端の限りを版面から取る。結論バンドがあるときの下端の限り（164 行あたり）は、`bandH` に `body.w` を渡す。`areas` を領域ごとに `flow` する |
| `template.ts` | `measured()` が、パターンの `w`・`tone` だけを書き換え、`pageLayout` などほかのキーを残す。`styles()` のページ番号の枠を `state.footer.pageNumber` で置く（`themeReqs` と同じ関数を使う）。見本のページが版面の値を読む。第 3 段で、テーマの版面ごとに見本のページを足す |
| `lint.ts` | `BODY_TOP`・`BODY_BOTTOM` を、ページの版面の値にする。`FOOT_TOP` は `footer` から取る。`LintOpts` に `pageLayouts`（ページの ID → 版面の名前）と `layoutDefs`（組んだときの版面とフッターの値）を足す。`cli.ts`・`html.ts` が `l.deck` から渡す。手元のデッキはページの ID で、Google のデッキは対応づけた手元のページの ID で版面を引く。`layoutDefs` がなければ `markValues(p)`、それもなければ組み込みの値を使う（上の「lint がページの版面を知る方法」） |
| `google/notes.ts`（第 2 段） | `DECK_FIELDS` のマスターとレイアウトの `pageElements` に `transform,size` を足す（ページ番号の枠の実際の位置を読むため。`PLAN_FIELDS` と CLI の `remote()` も、これで読むようになる） |
| `google/build.ts`（第 2 段） | `resolveBuild()` で、`footer.pageNumber` があれば、デッキのページ番号の枠の実際の位置と比べ、違う枠を置き直す要求を作る。テーマの差（`themed`）と別に送り、`plan` に出す（「全体のフッター」） |
| `test/spec.test.ts` | `specSchema()` の比較先を、Python 版の `fixtures/python/schema.json` から `fixtures/slides/schema.json` に移す。移す PR では、中身を Python 版と同じにしておく |
| AGENTS.md・PORTING.md（2026-12-04 に消した） | 「resolved form・errors・schema を Python 版と同じに保つ」を、「新しいキーを書かない JSON では今と同じに保つ」に書き換える |
| `docs/new-element.md`・README | テーマの `footer`・`pageLayouts`、ページの `pageLayout`・`areas`・`background`、画像の `fit` の書き方 |

装飾の画像（第 5・6 段）で、さらに直すところ:

| ところ | 変えること |
|---|---|
| `spec/schema.ts` | 部品の `image` に `fit`、ページの `page`・`blank`・`cover`・`divider` に `background`、`cover`・`divider` に `areas` を足す |
| `spec/page.ts` | 領域の中の画像で `w`・`h` がなければ、領域の大きさにする（縦横の比を求めない） |
| `spec/files.ts` | `background` を解く。表紙と扉の `areas` を、タイトルより先に置く |
| `deck.ts` | `image()` に `fit` を足す。`cover` なら、枠と同じ比の仮の PNG で `createImage` し、本物の画像で `replaceImage`（`CENTER_CROP`）を足す。仮の PNG を作る関数を足す。背景を置き、いちばん下に送るメソッドを足す。`cover()`・`divider()`・`page()` の文字の色を `background.tone` で決める |
| `google/build.ts` | 上の「build（変わったページだけを作り直す、画像の使い回し）」の 3 つ。`pagesOf` の持ち主のページ、`cover` の画像の ID のハッシュと `placed` の記録、`replaceImage` の送り直し。ページの ID の振り直しが、`replaceImage` の `imageObjectId` と `updatePageElementsZOrder` の `pageElementObjectIds` にも効くことも確かめる |
| `local.ts`・`svg.ts` | 上の「手元の形と描画」 |
| `lint.ts` | `layout/text-on-image` を足す。文字の下の画像と半透明の塗りを探し、黒と白の画像に重ねた 2 色の範囲でコントラストを検査する（上の「lint」） |

`html.ts` は、lint に `pageLayouts` を渡す 1 か所だけを変える（ブラウザーの viewer には入らないので、`gen_viewer.ts` は要らない）。`raster.ts`・`browser.ts` は変えない。`svg.ts` は第 5 段だけで変え、そのときは `gen_viewer.ts` を実行し直す。

## 進め方

issue #12 に段を足し、1 段を 1 issue・1 PR にする。どの段も、新しいキーを書かないデッキで `fixtures/slides/` が変わらないことを確かめる。変わってよいのは、新しいテストの fixture と、第 3 段で足す見本のページだけ。

1. **定数を版面とフッターに移す（出力は変えない）。** 内部名の `page`・`cover`・`section` を `state.pageLayouts` に、フッターの既定を `state.footer` に置く。`deck.ts`・`spec/files.ts`・`lint.ts`・`template.ts` がそこから読むようにする。JSON の形は変えない。`KUMU_WRITE_FIXTURES` は使わず、`bun test` がそのまま通ることを確かめる。
2. **テーマで全体のフッターと組み込みの版面を上書きする。** テーマの `footer`、`pageLayouts`（組み込みの名前の上書きと、`extends` つきの表紙と扉の版面）、表紙と扉のパターンの `pageLayout` を足す。テンプレートの目印に書いて読み戻す。schema の比較先を移し、AGENTS.md・PORTING.md を書き換える。テスト:
   - 上書きしたテーマで、タイトルの要求の `translateY` が動く。著作権表示も全ページで動く。
   - `footer.pageNumber` を書いたテーマで組むと、番号の枠の位置が違えば置き直す要求が出る。書かなければ出ない（枠が動いていても、テンプレートの位置を正とする）。
   - 疑似 API は、`fields` に書いた項目だけを返す形にする（今の疑似 API が全部を返すなら、`DECK_FIELDS` で読む形に絞ってから渡す）。読む項目に `transform`・`size` がないと、位置の確かめができないことをテストで捕まえるため。
   - 目印は同じで、番号の枠の位置だけが違うデッキ（疑似 API で枠を動かしたもの）を組むと、`themeReqs()` は送らず、置き直す要求だけを送る。`plan` に「ページ番号の位置」が出る。位置が同じなら `plan` は何も出さない。
   - 書かなかった項目は組み込みのまま。
   - `themeFrom(themePages(…))` で `footer`・`pageLayouts` が戻る。
   - テンプレートを作る流れ（疑似 API）で、パターンの `pageLayout` が `measured()`、書き戻すテーマのファイル、目印から読んだテーマのどれにも残る。
   - 表紙のタイトルの幅: テーマに書いた `title.w` がパターンの `w` に勝つ。書かなければ `w − 2·INSET`（今と同じ要求）。`w` より右に出れば警告する。
   - 検証のエラーと、フッターに重なるときの警告。
   - Google で一度組み、ページ番号と著作権表示の位置を `kumu compare` で確かめる（[compare.md](compare.md)）。
3. **本文のページの名前つきの版面と `areas`。** `extends: "page"` の新しい名前、ページの `pageLayout`・`areas`、組み込みの `image-left`・`image-right`、`Deck.pageLayouts` と lint の引き方、版面ごとの見本のページ。テスト:
   - `image` の画像が領域に置かれ、本文が反対の半分に流れる。
   - `areas` から本文へ矢印を引ける。
   - 狭い版面（`body.w` 5.8 in）の結論バンド: 高さが `bandH(…, 5.8)` になり、描いたバンドの上端と、本文の下端の限り（とその警告）が同じ高さを使う。組み込みの `page` では、今と同じ高さ（fixture が変わらない）。
   - lint が版面の本文の領域で検査する（JSON と、Google のデッキの両方。Google は疑似 API のテスト）。
   - Google で一度組んで、手元の画像と比べる。
4. **表紙に話す人の欄。** `cover` に `speaker` を足し、版面に `speaker` のかたまりを足す。ページの JSON の形が変わるので、[new-element.md](new-element.md) の手順で進める。
5. **画像の `fit` とページの背景（`background`）。** 版面の仕組みとは別に進められる（第 1 段のあとならいつでもよい）。[new-element.md](new-element.md) の手順の「今まで使っていない Slides の要求」（`replaceImage`・`updatePageElementsZOrder`）にあたるので、Google で一度組んで見る。確かめること:
   - 枠と同じ比の仮の画像で作って `CENTER_CROP` で置き換えると、枠を埋めて切れることと、`presentations.get` の形（大きさは枠、`cropProperties` は 0 でない辺だけ）は、URL の画像で確かめ済み（「今の画像の置き方と、Slides API で決まっていること」）。この段では、仮の画像も本物の画像も Drive に上げた手元の画像のときに同じになることと、縦長の画像を横長の枠に置いて上下が切れることを確かめる。
   - 手元で計算した `cropProperties` が、Google の返す値と小数 4 けたまで合う。
   - `CENTER_CROP` で置き換えた画像の `contentUrl` が、切り抜く前と後のどちらの画素か（使い回しの前提。比をハッシュに入れるので、どちらでも正しく組めるが、記録に残す）。
   - 同じ URL で 2 回目の build をすると、本物の画像を使い回し、運ぶのは仮の画像だけになる。
   - `SEND_TO_BACK` した背景が、ページ番号の枠と著作権表示より下にある。
   - `overlay` の `alpha` が、Google と手元の画像で同じ濃さに見える（`kumu compare`）。
   - テスト:
     - `fit` を書かない画像は今と同じ要求になる。
     - `cover` では、仮の PNG での `createImage` と、`replaceImage` が足される。仮の PNG の比が枠と合う。
     - 本物の画像だけを差し替えると、ページを作り直す。
     - 背景の要求の順と、`tone` の決め方。
     - `layout/text-on-image`。次の 4 つの場合を確かめる。
       - 不透明度 0 の黒を重ねた白い文字は警告になる。
       - 不透明度 1 は、単色の地と同じ結果になる。
       - NAVY の 0.55 の上の白い太字 34pt は通る。
       - 同じ地の上の細字 11pt は、コントラストの不足になる。
     - build の 3 つ（上の「build」の節のテスト）。
6. **表紙と扉の `areas`。** 第 3 段の `areas` を `cover` 系・`divider` 系の版面と、ページの `cover`・`divider` に広げる。テスト: 領域の画像が領域の大きさで置かれ、タイトルより下に重なる。版面にある領域を使わないページは何も置かない。

## この計画で扱わないこと

- 字の大きさ（タイトルの 24pt、フッターの 9pt など）や色を、版面で変えること。
- ページや版面ごとにフッターの位置を変えること（全体で 1 つにする）。
- 手元の画像にページ番号を描くこと（`svg.ts` の shortcut のまま）。
- Google のテンプレートの、タイトルの枠（プレースホルダー）の位置を読んで、版面にすること。
- 本文の中の段組み。今の `row`（`itemRatios`）で書ける。
- 画像のぼかし、明るさの調整、グラデーションの重ね。Slides API で書けない。
