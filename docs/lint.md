# lint の作り（開発者向け）

`kumu lint` の使い方・3 つの層・指摘の形・規則の一覧は、利用者向けのスキルの [skills/kumu-slides/references/lint.md](../skills/kumu-slides/references/lint.md) に書く（規則を足したり変えたりしたら、そちらの表も直す）。この文書は、点検の仕組みと、規則を持つ決まりを書く（`packages/slides-google/src/lint.ts`）。

## 実装の入口

- [lint-deck.ts](../packages/slides-google/src/lint-deck.ts) の `lintDeck` は CLI とプレビューで共通。保存先と元のページの対応を一度求め、規則の判定と suppress に同じ対応を使う。`sceneDiagnostics` がプレビュー用に論理 ID へ戻す。
- [lint.ts](../packages/slides-google/src/lint.ts) がページを順に調べ、最後にデッキ全体の判定を行う。[lint/](../packages/slides-google/src/lint/) の `page.ts` でデッキ・ページの情報をまとめ、`elements.ts` で個々の要素、`layout.ts` で配置、`body.ts` で本文の構成を調べる。行の測定は `text-layout.ts`、図形の読み取りは `shapes.ts` が担う。
- 保存先との照合は `saved-slides.ts`、指摘への元ファイルの付与と suppress は `diagnostics.ts` にある。

## 層の作り

- `layout` は SVG や Google の画像でなく、行と位置のデータを見る。手元と Google の画像が同じでも（`compare` で差が出なくても）、両方に共通の崩れ（塗りの箱から字がはみ出す、上の文字が下の文字に重なる）を見つける。
- 行は、CLI では描くときと同じ書体のファイルの字幅で決める（`render`・`html` と同じ。書体は `$KUMU_HOME/cache/fonts` に取ってくる）。`lint()` に `metrics` を渡さなければ、字幅の見積もりで決める（`lint.test.ts` の期待値はこちら）。
- `google` の層の「直した文字」は、`apply` がページの ID に付ける中身のハッシュ（`indexPageRequests`）で手元のページと対応づけ、ハッシュは `apply` と同じく保存先のレイアウト ID・テーマ適用後の書体で解いた要求から計算する。JSON にテーマがなければ保存先から受け継ぐ。要素は ID の番号の差で対応づける。後から採番するフッターなどは、対応のない同じ種類・位置・大きさの相手が双方で一意なら結ぶ（`compare` と同じ `geometry.ts`）。
- 同じ中身のページが複数あるときは、保存済み ID のファイル名キーも使って元のページを一意に決める。キーのない旧形式はハッシュの候補が 1 枚の場合だけ対応づける。候補が曖昧、またはキーが一致しない場合は、文字の比較と元 JSON の場所の付与を省く。
- 内部関数 `lint()` で `local.pageNames` を省略した場合は、保存済み ID のキーの有無にかかわらず、ハッシュの候補が 1 枚の場合だけ対応づける。`pageNames` を渡した場合は、そのマップでファイル名キーも照合する（CLI は常に渡す）。
- 保存先にテーマの目印がない、またはそのテーマファイルを読めない場合も、点検を続ける。前回送った要求を再現できないため文字の比較は省くが、テーマの目印の欠落や JSON・配置などの指摘は返す。

## 指摘の形

```ts
type Diagnostic = { rule: RuleId; layer: "json" | "layout" | "google"; severity: "error" | "warn"; page: number; message: string; objectId?: string; sourceObjectId?: string; sourcePage?: number; where?: string; path?: string; file?: string; estimate?: boolean };
```

- `message` は、何が問題か・引用（「…」）・JSON（slides/v1）での直し方の順の文。ページの番号は `page` に持つので書かない。引用より前に「」を書かない（`where` を引用した文から引くため）。
- `where` は組んだ図形の ID から引き（`BuiltDeck.specLocs`）、組むときの警告は警告が持つ場所を使う。Google のデッキは、照合した手元の要素の `sourceObjectId` と `sourcePage` から引く。`objectId` と `page` は Google 側のまま保つので、全文を置換したり、保存先でページを並べ替えたりしても元の場所を返す。
- `path`・`file` は `where` の表示名を変えず、`html` と `compileDeck` が付ける。`file` は、仮想ファイルなら正規化したキー、ディスクなら symlink の解釈を保つ読込時の絶対パス（値で渡した JSON ならない）。
- ビューアーが描いたページで見つける指摘（`layout/render-warning`・`layout/font-missing`・`layout/width-drift`）は、`mountViewer` の `onDiagnostics` に渡す（docs/rendering.md の「アプリに組み込む」）。

## 決まりの ID

- ID はこのリポジトリが持ち、Slides は `@kumu/slides-core/lint-rules`（`SLIDES_RULES`）、Docs は `@kumu/docs-core/lint`（`RULES`）に置く。形は意味カテゴリによる `<カテゴリ>/<名前>`（`text/`・`structure/`・`ref/`・`layout/`・`build/`・`google/`）とし、評価層は `layer` フィールドで持つ（Slides と Docs で同じ意味の規則は同じ ID にそろえる）。
- 各 ID は、短い名前（`[名前]` に出すもの）を `label` に、決まりの出どころ（`slides-lint-001` など）を `cite` に持つ。

## 理由付きの抑制（`suppress`）

- 共通の検証と適用は `@kumu/core/suppress`（`validateSuppressions`・`applySuppressions`・`suppressType`）に置く。
- `deck.json`・各ページ JSON（Slides）および `doc.json`（Docs）の `suppress` 配列に `{ rule, reason, match? }` を書ける。`reason` は必須（空・空白のみ不可）。未知の規則 ID は末尾名一致や `nearKey` 付きで止め、`severity: "error"` の規則と `build/unused-suppress` は抑制を禁止する。
- 抑制した指摘は消さず `suppressed` に `reason`・`scope`（`"deck" | "page" | "document"`）付きで残し、JSON 出力・`--brief`・HTML ビューアーの checks パネルに必ず表示する。`--no-suppress` で例外を無視して全件表示できる。
- どの指摘にも当たらなかった `suppress` は `build/unused-suppress`（warn）を出す。未実行の層（ローカル点検時の `google/*`、CLI 点検時のビューアー専用規則など）は未使用にしない。`suppress` を書き換えてもページハッシュは変わらない。

## 文と言い回しの点検をどこが持つか

- 表記の決まり（絵文字・長いダッシュ・置き換え忘れ・空疎な言い回し・和欧間のスペースなど、正規表現で決まるもの）は `json` の層にある。引用は前後 12 字を抜き出す。
- yomiyasu の言い回し（動詞を名詞にした語・直訳の語・たとえの動詞・見出しと箇条の間の読点。deck-lint-027）と、その記録（wording.py、deck-lint-028）は ai-desktools に残す。yomiyasu を取り込み、判断（keep・ask・ok）をワークスペースのファイルに残す仕組みなので、ライブラリに入れない。
- 出典と事実の台帳の規則（`ref/unbacked-number`・`ref/no-facts`・照合の 4 規則・`ref/nonpublic-source`）は `@kumu/core/reference-lint` で判定し、Slides はページ、Docs は節（`docSections`）ごとに同じ関数を呼ぶ。台帳の書き出しとワークスペースの点検（`checks.py`）は ai-desktools に残す。使い方は [kumu-refs](../skills/kumu-refs/SKILL.md) を参照。
- 表記の決まりは `@kumu/core/textlint` にあり、kumu-docs の lint（`packages/docs-core/src/lint.ts`）と ID ごと分け合う。

## まだない規則

ai-desktools の `lint.py` にあって kumu にまだない規則。足すときは `RULES` に ID を足し、`fixtures/lint/cases.json` に当たるページを足して、スキルの規則の表に行を足す。

| 指摘 | 層 | 状態 |
|---|---|---|
| 提供ステージの札（言葉と塗り） | json | 入れない（提供ステージの言葉と色の対応は会社ごとに違う） |
| 濃紺の地のコードが等幅でない | json | 入れない（`code` が等幅で組む。原因は Python 版の古い部品だった） |
| 点線の角丸が Google 標準の丸み | json | 入れない（角はテーマの `cornerRadius` で kumu が組む） |
| 赤の囲みの線が 2pt より細い | json | まだない（`ACCENT` の線は既定で 2pt。細くなるのは `borderWidth` を書いたときだけ） |
| コードの箱の上の見出しが塗りの札か帯・濃紺の箱の上の INVERSE_BLOCK | layout | まだない（見出しは `code` の `title` が窓の帯に組む。塗りと塗りの近さは、入れるなら色の組の規則として足す。書き方はスキルの design-principles に書いた） |
| 上下の寄せた文字と塗りの箱の上下の端の間（box_pad の上下） | layout | まだない（scene の行の高さで測れる。`layout/box-padding` は左右だけを見る） |
| 話す資料の 125 字（`--talk`） | json | 入れない（資料の種類は ai-desktools が決める。kumu は `layout/body-chars` の 300 字） |
| カードの中のカード・見出しの上のアイコンのタイル・順序のない番号 | layout | まだない（部品の種類が lint に渡らない。囲みの中のカードは構成図で使う） |
| 行間の狭さ・見出しの前後の空き・単調な間隔 | layout | まだない（行間と間隔は composer の既定が決める） |
| 文節の途中の折り返し（BudouX の位置を使う）・強調した語や「に｜よって」の折り返し | layout | 入れない（改行は kumu が決めて Google にも渡すので、画像で見た位置を書き手が言い換えか `<br>` で直す。スキルの design-principles の Japanese text） |
| 画像で測る文字と箱の端の間（check_slides.py の box_pad） | google | まだない（Google の画像を測る） |

ai-desktools の deck-design（`slides.md`・`slides_patterns.md`）と deck-review（`prompt_slides.md`）の見た目の決まりのうち、JSON と配置から決まらないもの（意味の違う線の描き分け（写すか問い合わせるか など）、比べる図の骨組み、流れの向き、ロゴと接続の書き方、提供ステージの札の置き場所、目次の中身、グラフの尺度）は lint にせず、スキルの [design-principles](../skills/kumu-slides/references/design-principles.md#diagrams-charts-and-labels) に書いた。聞き手の構成に当てはめた図（slides-visual-031・032）は、確かめたことと提案・想定の区別が資料づくりの進め方に依るので、kumu のスキルに入れず ai-desktools に残す。囲みの中の部品の 0.08 in（slides-visual-044）と、枝分かれでも合流でもない折れ線（slides-visual-043）は、組むときの警告（`build/warning`、`spec/element-layout.ts`・`spec/elements/arrow.ts`）が持つ。

## テスト

- 見本: 正常は `fixtures/python/<テーマ>/local.json`（Python 版が組んだ 3 テーマ、22 ページ。書き直さない入力）、異常は `fixtures/lint/cases.json`（規則ごとに当たるページ）と `chapters.json`（表紙・扉）。
- `lint.test.ts` は、規則ごとの指摘のページとコントラストの色の組と数を `fixtures/lint/expected/<名前>.json` と比べる。規則を変えて結果が変わるときは `KUMU_WRITE_FIXTURES=1 bun test packages/cli/test/lint.test.ts` で書き直し、PR に理由を書く。
- 行の数と文字の下端は scene の行で数える（禁則・英数字の語の送り・段落の前後の空きも入る）。`layout/contrast` はページごとに出す。
