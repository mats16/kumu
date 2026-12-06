# lint（組んだデッキの点検）

`kumu lint deck.json` は、JSON を組んだ形（presentations.get の形）に決まりをかけ、指摘をデータで返す（`packages/slides/src/lint.ts`）。規則の一覧は下の表。

```sh
kumu lint deck.json --copyright …                                   # json・layout の層。組むときの警告も json/build に入る
kumu lint deck.json --copyright … --presentation <Google Slides の URL>   # 保存したデッキに 3 層をかける
```

要修正（`severity: "error"`）が 1 つでもあれば 1 で終わる。`--pages` で出すものを絞っても点検はデッキ全体で行い（見出しの数・表紙・扉・章の規則はほかのページがないと数えられない）、終了コードは出した指摘で決める。ほかのページの error は stderr に 1 行で数える。`html`・`serve` の `index.html` は、同じ結果をページごとに「点検」の欄に出す（⋮ のメニューか C キー）。

## 3 つの層

| 層 | 何で決まるか | かけるデッキ |
|---|---|---|
| `json` | JSON の文と組み方（表記の決まり、見出しの句点、出典の行、書体の名前、表紙と扉の並び）。描き方に左右されない | 手元・Google |
| `layout` | scene（`scene.ts`）が決めた行と、要素の位置（文字の大きさの下限、コントラスト、はみ出し、重なり、矢印の位置、行の数） | 手元・Google |
| `google` | 保存したデッキの状態（画面で足したページ・要素、画面で直した文字、build の使わないレイアウトとプレースホルダー、テーマの目印） | Google だけ |

- `layout` は SVG や Google の画像でなく、行と位置のデータを見る。手元と Google の画像が同じでも（`compare` で差が出なくても）、両方に共通の崩れ（塗りの箱から字がはみ出す、上の文字が下の文字に重なる）を見つける。
- 行は、CLI では描くときと同じ書体のファイルの字幅で決める（`render`・`html` と同じ。書体は `--fonts` のフォルダに取ってくる）。`lint()` に `metrics` を渡さなければ、字幅の見積もりで決める（`lint.test.ts` の期待値はこちら）。
- `google` の層の「直した文字」は、build がページの ID に付ける中身のハッシュ（`pagesOf`）で手元のページと対応づけ、ハッシュは build と同じく保存先のレイアウト ID・テーマ適用後の書体で解いた要求から計算する。JSON にテーマがなければ保存先から受け継ぐ。要素は ID の番号の差で対応づける。後から採番するフッターなどは、対応のない同じ種類・位置・大きさの相手が双方で一意なら結ぶ（`compare` と同じ `geometry.ts`）。
- 同じ中身のページが複数あるときは、保存済み ID のファイル名キーも使って元のページを一意に決める。キーのない旧形式はハッシュの候補が 1 枚の場合だけ対応づける。候補が曖昧、またはキーが一致しない場合は、文字の比較と元 JSON の場所の付与を省く。
- 公開 API の `lint()` で `local.pageNames` を省略した場合は、保存済み ID のキーの有無にかかわらず、ハッシュの候補が 1 枚の場合だけ対応づける。`pageNames` を渡した場合は、そのマップでファイル名キーも照合する（CLI は常に渡す）。
- 保存先にテーマの目印がない、またはそのテーマファイルを読めない場合も、点検を続ける。元の build の要求を再現できないため文字の比較は省くが、テーマの目印の欠落や JSON・配置などの指摘は返す。

## 指摘の形

```ts
type Diagnostic = { rule: RuleId; layer: "json" | "layout" | "google"; severity: "error" | "warn"; page: number; message: string; objectId?: string; sourceObjectId?: string; sourcePage?: number; where?: string; path?: string; file?: string; estimate?: boolean };
```

- `page` は 1 から。デッキ全体の指摘は 0。
- `message` は、何が問題か・引用（「…」）・JSON（slides/v1）での直し方の順の文（`見出しに句点がある「…」。句点を消す`）。ページの番号は `page` に持つので書かない。引用より前に「」を書かない（`where` を引用した文から引くため）。
- `where` は元の JSON の場所（`diagram.json.body[1].items[0]`）。Deck が組んだ図形の ID から引き（`Deck.specLocs`）、図形のない指摘は引用した文から引く（`specWhere`）。Google のデッキは、照合した手元の要素の `sourceObjectId` と `sourcePage` から引く。`objectId` と `page` は Google 側のまま保つので、全文を置換したり、保存先でページを並べ替えたりしても元の場所を返す。
- `path` は元の JSON の場所を指す JSON Pointer（`/body/1/items/0`）、`file` はそのページを読んだパス（仮想ファイルは正規化したキー、ディスクは symlink の解釈を保つ読込時の絶対パス。値で渡した JSON ならない）。`where` の表示名は変えず、`html` と `compileDeck` が付ける。
- `estimate` は字幅と行の高さの見込みから出したもの。Google の画像で確かめる。
- 同じ形で、lint 以外の指摘も返す: 組めない JSON（`json/spec`。`compileDeck` が例外の代わりに返す）、描けなかったもの（`layout/render`）、ブラウザーで書体が使えない（`layout/font-missing`）、ブラウザーが描いた行が枠から 0.5 pt を超えてはみ出す（`layout/width-drift`）。後の 3 つはビューアーが描いたページで見つけ、`mountViewer` の `onDiagnostics` に渡す（docs/rendering.md の「アプリに組み込む」）。

## 決まりの ID

- ID はこのリポジトリが持つ（`lint.ts` の `RULES`）。形は `<層>/<名前>`。一度出したら変えない（中身を直しても、層を移しても同じ ID のまま。要らなくなった ID は使い回さない）。
- 各 ID は、短い名前（`[名前]` に出すもの）を `label` に、決まりの出どころ（`slides-lint-001` など）を `cite` に持つ。`label` は 0.1 では `python` という名前だった（ai-desktools の lint.py の指摘の名前と同じ値）。
- ai-desktools は使う kumu のバージョンを固定し、`rule`・`label`・`Diagnostic` の形を互換テストで追う（#9）。

## 文と言い回しの点検をどこが持つか

- 表記の決まり（絵文字・長いダッシュ・置き換え忘れ・空疎な言い回し・和欧間のスペースなど、正規表現で決まるもの）は `json` の層にある。引用は前後 12 字を抜き出す。
- yomiyasu の言い回し（動詞を名詞にした語・直訳の語・たとえの動詞・見出しと箇条の間の読点。deck-lint-027）と、その記録（wording.py、deck-lint-028）は ai-desktools に残す。yomiyasu を取り込み、判断（keep・ask・ok）をワークスペースのファイルに残す仕組みなので、ライブラリに入れない。
- 出典の表にない数字（deck-lint-026）とワークスペースの点検（`checks.py`）も ai-desktools に残す（資料のフォルダとワークスペースのファイルを読む）。
- 表記の決まりは `kumu-core/textlint` にあり、kumu-docs の lint（`packages/docs/src/lint.ts`。ID は `text/…`）と分け合う。

## 規則の一覧

「まだない」は、ai-desktools の `lint.py` にあって kumu にまだない規則。

| 指摘 | 層 | ID | 状態 |
|---|---|---|---|
| 絵文字・長いダッシュ・置き換え忘れ・差し替えの仮ページ（要修正） | json | `json/emoji` `json/long-dash` `json/leftover` `json/stub-page` | TS（ノートの文も見る） |
| 空疎な言い回し・あおり・英語の大文字ラベル・和欧間のスペース抜け・約物の前後のスペース・要確認・TBD・社外秘の表示・スライドに です・ます | json | `json/empty-phrase` `json/hype` `json/caps-label` `json/ja-latin-space` `json/punct-space` `json/tbd` `json/confidential` `json/desu-masu` | TS |
| 見出しの句点・見出しが「ください・します」で終わる（要修正） | json | `json/head-period` `json/head-polite` | TS |
| 言い切りの見出しが多い・箇条書きの句点の混在・数字に出典の行がない・出典の行にリンクがない・人の読むページでないリンク | json | `json/head-claims` `json/bullet-period` `json/no-source` `json/source-link` `json/feed-link` | TS |
| 手の改行のあとの行頭に全角の開き括弧・大きな数字に単位がない | json | `json/open-bracket` `json/number-unit` | TS |
| 書体が Noto Sans JP でない・等幅の Cascadia Mono に和文（要修正） | json | `json/font` `json/mono-ja` | TS（Google のデッキでは画面で替えた書体も見つかる） |
| 1 枚目が表紙でない・12 枚を超えるのに章の扉がない・扉のあとが 1 枚だけの章 | json | `json/no-cover` `json/no-divider` `json/short-chapter` | TS |
| 組むときの警告 | json | `json/build` | TS |
| （lint でない）組めない JSON・描けなかったもの・ブラウザーの書体と行の幅 | json・layout | `json/spec` `layout/render` `layout/font-missing` `layout/width-drift` | TS（`compileDeck` とビューアー） |
| Google に渡した改行で行がそろうと確かめていない形（確かめていない書体、ほかの書体で描く字、切れる所のない字が枠より広い） | layout | `layout/wrap-unverified` | TS（書体のファイルで測ったときだけ。表のセルも見る） |
| 11pt 未満の文字・9pt 未満の著作権フッター（要修正） | layout | `layout/min-size` `layout/copyright-size` | TS |
| コントラストが基準に届かない色の組 | layout | `layout/contrast` | TS（ページと色の組ごとに指摘する） |
| 塗りの箱の端と文字の間が 1 字分より狭い | layout | `layout/pad` | TS |
| 横向きの矢印が両側の箱の上下の中央にない・箱の列の間の矢印が上か下の箱に近い | layout | `layout/arrow-mid` `layout/axis-near` | TS |
| 文字が枠の下からはみ出し、下の文字に重なる見込み・本文が 8 行を超える見込み・見出しかリードが 2 行の見込み | layout | `layout/text-over` `layout/body-lines` `layout/two-lines` | TS（行は scene で数える） |
| （kumu だけ）塗りの箱から字がはみ出す・ページからはみ出す | layout | `layout/text-overflow` `layout/off-page` | TS |
| （kumu だけ）画像の上の文字。半透明の塗りを黒と白の画像に重ねた地の輝度の範囲に文字の色が入れば警告し、外なら近いほうの端とのコントラストを `layout/contrast` で見る（docs/slides-layouts.md） | layout | `layout/text-on-image` | TS |
| （kumu だけ）画面で足したページ・要素、直した文字、レイアウト、プレースホルダー、テーマの目印 | google | `google/added-page` `google/added-element` `google/edited-text` `google/layout` `google/placeholder` `google/theme-mark` | TS |
| 話す資料の字数・提供ステージの札・濃紺の地のコード・点線の角丸・赤の囲みの線・結論バンドの数と言い直し・キッカー | json | — | まだない |
| 本文の下・箱の中・中ほどの空き・列のずれ・線の格子・淡色の帯・コードの箱の上の見出し・濃紺の箱の上の NAVY_BLOCK | layout | — | まだない |
| 文節の途中の折り返し・最終行が 1〜2 字（BudouX の位置を使う） | layout | — | まだない（build は文節の切れ目で改行して組む。最終行は組むときの警告にもある） |
| 画像で測る文字と箱の端の間（check_slides.py の box_pad） | google | — | まだない（Google の画像を測る） |
| 言い回し（yomiyasu）・出典の表にない数字・ワークスペースの点検 | json | — | ai-desktools に残す（上の節） |

「まだない」の規則を足すときは、この表の行を TS にし、`RULES` に ID を足して、`fixtures/lint/cases.json` に当たるページを足す。

## テスト

- 見本: 正常は `fixtures/python/<テーマ>/local.json`（Python 版が組んだ 3 テーマ、22 ページ。書き直さない入力）、異常は `fixtures/lint/cases.json`（規則ごとに当たるページ）と `chapters.json`（表紙・扉）。
- `lint.test.ts` は、規則ごとの指摘のページとコントラストの色の組と数を `fixtures/lint/expected/<名前>.json` と比べる。規則を変えて結果が変わるときは `KUMU_WRITE_FIXTURES=1 bun test packages/slides/test/lint.test.ts` で書き直し、PR に理由を書く。
- 行の数と文字の下端は scene の行で数える（禁則・英数字の語の送り・段落の前後の空きも入る）。`layout/contrast` はページごとに出す。
