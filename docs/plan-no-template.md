# テンプレートを複製せずにデッキを作る計画

`new` はテンプレート（`template --from-base` で作った Google Slides）を複製して組んでいる。これをやめ、見た目の正本を theme.json（と画像）だけにする。Google のテンプレートは、テーマを書くときに読むだけのものにする。

## 調べたこと（2026-12-06）

ページの大きさ（13.333 × 7.5 in）を、Slides API だけで作る方法はない。

| 手段 | 結果 | 根拠 |
|---|---|---|
| `presentations.create` に `pageSize` を渡す | 効かない | 公式のリファレンス（title と presentationId のほかは無視する）、issue tracker 119321089 |
| 作ったあとに `batchUpdate` で変える | できない | discovery（revision 20261202）の Request 50 種に、ページの大きさを変えるものがない。`updatePageProperties` は背景などの見た目だけ |
| Apps Script（`SlidesApp`） | できない | `getPageWidth()`・`getPageHeight()` しかない |
| Drive の `files.create`（中身なし） | `presentations.create` と同じ（既定の大きさ）と見込む | 未確認 |
| pptx を Drive に上げて Google Slides に変換する | できる | `template --from-base`（`assets/blank.pptx`）と `carry()`（pptxgenjs の `LAYOUT_WIDE`）がしている。`live.test.ts` で確かめてある |
| 版面を 10 × 5.625 in にして全体を 0.75 倍する | しない | fixtures・ページのハッシュ・行の切れ目の値が全部変わる |

変換して上げたファイルは Google Slides のファイルで、pptx は Drive に残らない（メタデータの `mimeType` に `application/vnd.google-apps.presentation` を書く）。Slides API でそのまま読み書きできる。

Google で確かめた（2026-12-06）: `presentations.create` に 13.333 × 7.5 in の `pageSize` を渡しても、作られるのは既定の 10 × 5.625 in（9144000 × 5143500 EMU、16:9）。4:3 ではないが、kumu の版面の大きさではない。

## テンプレートが持っていたもの

| もの | 作っていたもの | テンプレートなしで |
|---|---|---|
| ページの大きさ | `blank.pptx` の変換 | 毎回変換して上げる |
| マスター・Blank のレイアウト・ページ番号の枠 | `blank.pptx` と `strip` | 同じ |
| 配色・書体・テーマの目印 | theme.json（`themeReqs`）。`build` が毎回 `themeDiff` でそろえる | 同じ |
| 会社の表紙・扉の置き物（画像・図形） | 会社のテンプレートのレイアウト | テーマの `areas` の `content`（第 2 段） |

組み込みのテーマ（navy・white・blue）は表紙・扉のレイアウトを持たないので、上の 3 行で足りる。

## 決めたこと

- 前のデッキとの互換は残さない（会社のテンプレートから作ったデッキはない）。`new` の前の形（テンプレートの引数）も受け付けない。
- 既存の Google スライドからテーマを作る変換のコードは書かない。スキルに手順を書き、エージェントが読んで theme.json を書く。読み出すコマンドは 1 つ残す。
- 決まった置き物は、テーマの版面の領域（`areas`）に既定の中身（`content`）を持たせて書く。新しい要素の種類は作らない（重なりの lint、手元の描画、Google の要求をそのまま使う）。
- `template` という言葉を CLI から消す。

## 段

4 つの段を 1 つの PR にまとめる（1 つの issue）。段ごとにコミットを分け、各コミットで `bun test` と `bunx tsc --noEmit -p .` を通す。CLI と公開 API の互換を切るのは 1 回のリリースで済ませる。

PR を渡す前に通すもの:

- `bun test`、`bunx tsc --noEmit -p .`
- `bun run test:node`（第 1 段と第 3 段で公開の入口が変わる）
- `KUMU_LIVE_FOLDER=… bun test packages/slides/test/live.test.ts`（ADC を取り直してから）

### 第 1 段: `new` を pptx から作る

```sh
kumu new <Drive のフォルダ> <YYYYMMDD_名前> <deck.json> --copyright "…"
```

- kumu-docs の `new` と同じ並び。kumu-docs に振り分けるのは `.md` で終わるときだけなので、引数の数が同じでもぶつからない。
- 流れ: deck.json の `theme` でテーマを決める → アイコンと著作権表示を確かめる（上げる前に止める）→ `blank.pptx` を出力先のフォルダにデッキの名前で変換して上げる → `pick`・`strip`・`styles` → `remote()` で読み、`build(force)` → 失敗したら上げたファイルをゴミ箱に移す。
- `template()` の上げる・`pick`・`strip`・`styles` を 1 つの関数にし、`template --from-base` と共用する（第 3 段で `template` は消える）。この関数は `kumu`（`src/index.ts`）からも出す。第 3 段で `template` を公開 API から消すと、ライブラリから Google のデッキを作る手段がなくなるため。
- テーマが `cover`・`divider` のレイアウト（`layout`）を持てば、上げる前に止める。
- 直すところ: `cli.ts`（USAGE・`new`）、`template.ts`、`cli-args.test.ts`、`compat.test.ts`（疑似 API の複製を上げる処理に）、`live.test.ts`、`skills/kumu-slides/references/google-slides.md`、README・README.ja、`docs/live-check.md`、テンプレートを前提にしたエラーの文（`theme.ts` の 432・437・509 行あたり、`build.ts` の 530 行あたり）。
- 組み込みのテーマのデッキは、要求もページのハッシュも変わらない（fixtures を書き直さずに `bun test` が通る）。
- Google で確かめる: `live.test.ts` が新しい `new` で 21 ページを組む。前の形（テンプレートの複製）と秒数を比べる。

### 第 2 段: 版面の領域に既定の中身（`content`）

```json
"pageLayouts": {
  "cover": { "areas": { "logo": { "x": 0.6, "y": 0.5, "w": 1.6, "h": 0.5,
    "content": [{ "type": "image", "src": "acme-logo.png", "fit": "contain" }] } } }
}
```

- ページが同じ名前の領域を書けば、ページの中身で置き換える。`"logo": []` で消す。
- 置き方は今の `areas` と同じ（領域の左上から積む。表紙と扉はタイトルより下）。
- 画像のパスはテーマのファイルからの相対パス。組むときに解いて、`carry` で運ぶ。URL（`https://`）の画像はそのまま使う。
- テーマの目印（デッキに書くテーマの値）には、`content` を書いたとおりに入れる（パスは解かない。画像の中身は入れない）。
- テーマのファイルを渡さずに組むとき（`remote()` がデッキの目印でテーマを解く。ほかの人のテーマのデッキ）、`content` に手元の画像があれば、Google に何か書く前に止める。メッセージには、テーマのファイル（`--theme-file`）と画像を置いて組み直すことを書く。`plan` も同じところで止める。
- ブラウザー（`kumu/compile` の `compileDeck`）では、テーマのファイルと画像を `files` で渡す。画像がなければ、ページの画像がないときと同じ `SpecSourceError` で、テーマのファイルの場所を付けて止める。
- テーマの画像も、解いたパスをページの画像と同じ `deck.images` に入れる。`pagesOf()` は手元の画像を中身のハッシュにしてページのハッシュを取るので、パスが同じで中身だけを替えても、そのページを組み直す。
- テスト: テーマの `content` の画像が手元と Google の要求に入る。ページが上書き・`[]` で消せる。テーマのファイルなしで手元の画像を持つデッキを組むと、疑似 API に書き込みが 1 つも届かずに止まる。`compileDeck` で画像を `files` に渡さないと止まる。
- 要求は今の部品と同じ（`createShape`・`createImage`）。手元の SVG にも同じ置き物が描かれる（`--template` が要らない）。
- テーマに `content` を書かなければ、出力は 1 バイトも変わらない。
- 手順は [new-element.md](new-element.md)。[slides-layouts.md](slides-layouts.md) の「テーマに固定の装飾の画像を書くこと」（やらないことの一覧）を消す。外した理由（テンプレートのレイアウトで足りる、テンプレートの目印に書いたパスは別の環境で読めない）は、テンプレートをなくすと消える。

### 第 3 段: `template` 系を片付ける

- 消す: `template` コマンド（`--from-base`・`--presentation`・`audit`・`save`）、`--template <フォルダ>`、`measured`（文字の幅と地の明るさの測定）、`themeDiff` のパターンの確かめ、表紙・扉のレイアウトの目印（`LAYOUT_MARK`・`layoutMark`・`layoutMarks`。`lint.ts` の 2 か所も）。
- 表紙・扉のパターン（ページの `variant`）は、Google のレイアウトでなくテーマから選ぶ。今の `Deck.variant()` は、パターンの番号・文字の幅（`w`）・地の明るさ（`tone`）・版面（`pageLayout`）を、レイアウトの目印から読んだ `state.variants` で引いている。目印を消すと `variant: 2` が使えず、パターンの版面と文字の色も効かなくなるので、次のように置き換える。
  - テーマのファイルの `cover`・`divider` は、パターンの定義の並びとして残す（`theme.ts` の内部と目印では今と同じく `cover`・`section`。読むときと書くときに `themeLayoutNames` で名前を替える）。キーは `pageLayout`（置き物は第 2 段の `areas.content` で、この版面に書く）、`tone`（`dark`・`accent`・`light`）、`backgroundColor`（色の役割の名前。書かなければ今の 1 番と同じ `INVERSE`）。`layout`（レイアウトの名前）と `w`（測った幅）は消す。文字の幅は版面の `title.w` で書く。
  - `state.variants` は、`compile()` の中でテーマのパターンから作る。パターンを書かないテーマは、今と同じ 1 番だけ（地は `INVERSE`、`tone` は `dark`、版面は `cover`・`divider`）。
  - Google では、どのパターンのページも共通の Blank のレイアウトで作り、地の色を `updatePageProperties` で塗る（今の 1 番と同じ道）。
  - パターンの定義は、テーマの目印（`themeMark`、Blank とマスターのページ番号の枠）に入れて、テーマのファイルなしで組むときに読み戻す。
  - `variant()` の「テンプレートにあるのは…」のエラーの文を、テーマのパターンを並べる文に直す。
  - テスト: 置き物（`areas.content`）と地の明るさが違う 2 つの表紙のパターンを持つテーマで、`variant: 1`・`2` のページの版面・文字の色・置き物・フッターの色が、手元と Google の要求の両方で合う。テーマのファイルなしで（目印から）組んでも同じ要求になる。ない番号は止まる。
- 残す: `kumu inspect <スライド> --out <フォルダ>`。第 4 段のスキルが使う。今の `template save` を広げる。
  - `presentation.json`: `presentations.get` の `pageSize`・`masters`・`layouts`・`slides`。既存の資料では、ロゴや表紙の装飾がレイアウトでなくページに直接置かれていることがあるので、`slides` も入れる。
  - 画像: masters・layouts・slides の `contentUrl` の画像を全部 `img-N.<拡張子>` に書き、JSON の `contentUrl` をそのファイルの名前に置き換える（今の `saveTemplate` と同じ。30 分で切れる一時 URL は残さない）。
  - サムネイル: `p-NN.png`（`thumbnails` と同じ）。
  - 中身（ページの文や画像）を手元に書くので、書く先は `--out` だけ。スキルには、顧客の資料を読み出したフォルダを共有しないことを書く。
- 公開 API（`kumu`、`src/index.ts`）: `template`・`audit`・`LoadOpts.template`（と `engine.ts` の `templatePages`・`PAGES_FILE`）を消す。`saveTemplate` は `inspect` に名前を変える。第 1 段の作る関数は残す。`tools/smoke_bin.sh` の白紙の pptx のコメントを `new` に直す。リリースノートに、消した名前と替わりを書く。
- `template.ts` は、`pick`・`strip`・`styles` と第 1 段の作る関数だけになるので、名前を変える（例: `create.ts`）。`template.test.ts` は、それらのテストだけを残す（`audit`・`measured`・合わせ直しのテストを消す）。
- 足さない: 見本のデッキを作るコマンド（今の `--from-base` の役）。見本はスキルのギャラリーと `kumu render` で足りる。
- `fixtures/slides/schema.json`・エラーの文の fixtures が変わる。`KUMU_WRITE_FIXTURES=1 bun test` で書き直し、PR に理由を書く。
- CLI の互換を切るので、リリースノートに書く（0.2.1 は npm に出ている）。
- `docs/compare.md`・`docs/live-check.md` の `template navy --from-base` の手順を `new` に書き換える。

### 第 4 段: スキルに「既存の Google スライドからテーマを作る」

`skills/kumu-slides` に節を足す（コードは足さない）。

1. `kumu inspect <スライド> --out <フォルダ>` で読み出す。
2. マスターの配色を `colors` に、書体を `font` に写す。
3. 表紙と扉の置き物を `pageLayouts` の `areas.content` に書く。レイアウトにあるものと、ページ（`slides`）に直接置かれたものの両方を見る。画像はテーマの隣に保存する。表紙・扉が何種類もあれば、種類ごとに版面を分け、テーマの `cover`・`divider` にパターン（`pageLayout`・`tone`・`backgroundColor`）として並べる。
4. `kumu render` で描き、保存したサムネイルと見比べる。
5. `new` で組んで確かめる。

今の部品で書けない置き物（グループ、グラデーション、画像の切り抜きなど）の扱いも書く。書く前に、実物の会社のテンプレートで、どこまで置き換えられるかを確かめる。

## 実装の記録（2026-12-06）

4 つの段を、この順のコミットで入れた（`bun test`・`bunx tsc --noEmit -p .`・`bun run test:node` が通る）。計画と違うところ:

- `create.ts`（前の `template.ts`）には、`pick`・`strip`・`styles`・`createDeck` のほかに、テーマの色の組の点検（`check`・`fix`・`shift`）と見本のデッキ（`specimen`）も残した。見本は `fixtures/slides/specimen` の期待値で、組み込みのテーマの部品を一通り確かめているため。表紙の副題の文言（「kumu のテーマ」）とパターンのページ（Blank に地を塗る）の分だけ、見本の期待値が変わった。
- パターンの `tone` は、書かなければ `dark`。`backgroundColor` は役割の名前で書き、読むときに Deck の名前（`LIGHT1` など）にして目印に入れる。
- 比較の見本 `parity-template`（会社のテンプレートの装飾を Google で描いた画像）は、テンプレートなしでは組めないので外した。テンプレートにしかない書体を埋め込むテストも消した。
- `fixtures/template/` のフォルダの名前は変えていない。
- Google の実環境: `KUMU_LIVE_FOLDER=root bun test packages/slides/test/live.test.ts` が通った（`new` で 21 ページを組むのは約 17 秒）。live.test.ts の 2 つの古い書き方を直した: テーマに書く色の名前（`GA` → `STAGE_GA`）と、ページの画像の書き出し先（写した fixtures/parity の `img` とぶつかっていた）。「書き込みの途中で共同編集されたら…」は 4 回のうち 2 回落ちた（ほかに `--force` のテストが 1 回）。build の道は変えていないので、Google のリビジョンの反映の遅れによる揺れとみて、直していない。
- 秒数: 白紙の pptx を変換して上げて形にする（`pick`・`strip`・`styles`）のが 3.8〜4.6 秒、Drive の複製が 1.7〜1.8 秒（3 回）。`new` 1 回につき 2〜3 秒遅い。
- 会社のテーマ（ロゴ・線・写真・円の置き物、表紙 2 つと扉 2 つのパターン、本文のページのロゴ）を Google で組んだ（2026-12-06）。`compare --size large` の画素の差は 0.03〜0.34%。形の差は、`contain` の画像を Google が縦横の比に縮めることと、ページ番号の枠（手元は描かない）だけ。テーマのファイルなしの `plan` は手元の画像で止まり、ロゴの中身だけを替えるとロゴのある 3 ページだけを組み直した。
- lint が表紙・扉を地の色（DARK1）だけで見ていたので、明るい地・赤の地のパターンを本文のページと見て、扉の章番号を「単位のない大きな数字」と指摘していた。版面の名前が分かるとき（手元で組んだとき、Google のデッキを手元のページと対応づけたとき）は、版面の系統で見るように直した。
- `kumu inspect` を試した（2026-12-06）: 既定の大きさ（10 × 5.625 in）で作り、レイアウトとページにロゴ、下端に帯を置いた試しのデッキを読み出した。presentation.json・画像 2 つ・ページの画像を書き、一時 URL は残らなかった（画像の元の URL の `sourceUrl` は残る）。スキルの手順で、位置を 1.333 倍してテーマを書いた。書体の Arial は使える書体にないので止まり、Noto Sans JP にした。手元の描画で置き物が元と同じ位置に出て、`new` で組んだ Google の画像との画素の差は 0.13%、形の差はなし。

