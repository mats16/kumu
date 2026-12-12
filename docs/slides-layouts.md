# 名前つきの版面（pageLayouts）でページの配置を決める

設計と実装の記録（開発者向け）。テーマとページの書き方は、利用者向けのスキルの [skills/kumu-slides/references/themes.md](../skills/kumu-slides/references/themes.md) と [components.md](../skills/kumu-slides/references/components.md) に書く。キーや既定の値を変えたら、そちらを直す。

公開 JSON では扉を `divider` と書く。内部の名前とテーマの目印では `section` のまま持ち、テーマのファイルを読むときに名前を変換する（`themeLayoutNames`）。

2026-12-06 に、Google のテンプレートから組む道をなくした。`kumu new` は白紙の pptx から作り、表紙と扉の置き物はテーマの版面の領域の中身（`areas` の `content`）に書く。テーマの `cover`・`divider` は、レイアウトの名前でなく、パターンの定義（`pageLayout`・`tone`・`backgroundColor`）の並びになった。レイアウトの目印（`ai-deck-factory layout=…`）、パターンの `w`、`measured()`・`alignDecor` はなくなった。

## 実装の状態（2026-12-03）

名前つきの版面、フッター、領域、背景と画像の fit を実装した。新しいキーを書かないデッキでは、`fixtures/slides/` の要求・`local.json`・ページのハッシュは変わっていない（`KUMU_WRITE_FIXTURES` を使わずに `bun test` が通る）。
変わったのは、書けるキーの一覧を並べるエラーの文（`fixtures/spec/cases.json` の 1 件、`misc.json` の早見表、テーマの知らないキーの文）と、`fixtures/slides/schema.json`（Python 版の `schema.json` から移した比較先）。

- コード: [layouts.ts](../packages/elements/src/layouts.ts)（テーマの版面とフッターの定義・検証）、[page-layout.ts](../packages/slides-core/src/layout/page-layout.ts)（スライド上の配置と警告）。読むところは `theme.ts`（`state.layouts`、目印、`numberPlace`・`numberReqs`）、`layout/scene-builder.ts`（版面・`fit`・背景）、`spec/layout-page.ts`（本文の領域、`areas`、`background`）、`lint.ts`、`presentation/simulate.ts`・`page-svg.ts`、`google/build.ts`。
- テスト: [layouts.test.ts](../packages/slides-google/test/layouts.test.ts)、`google.test.ts`（`fit: cover` の画像の使い回し・送り直し・持ち主のページ）、`template.test.ts`（パターンの `pageLayout` とページ番号の枠）、`role-colors.test.ts`。
- 見本: `fixtures/parity/deck_layouts.json`（10 ページ。テーマは `fixtures/parity/themes/layouts.json`、画像は `fixtures/parity/img/` の色の帯）。Google の画像と形は `fixtures/compare/parity-layouts`（[compare.md](compare.md)）。

実装の詳細:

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
