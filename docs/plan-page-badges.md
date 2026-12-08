# ページの右上のバッジ（計画）

ページの右上に、リリース段階（GA・Beta）、対象（社内向け・ワークショップ）、扱い（Confidential）などの札を並べる記述 `badges` を足す。あわせて、次の 2 つをやめる。

- デッキの名前の末尾（`｜Internal Only`・`｜Confidential`）から機密区分を読み、footer に付ける隠れた決まり（6 節）。
- 部品の地の色の `fill`。React・CSS の名前 `backgroundColor` に替え、地の色があれば文字の色は書かせない（2 節）。

札そのものは、本文に `tag` を置けば今でも描ける。それでもページの属性にするのは、次の 2 つのため。

- 置き場所が本文の外（キッカーの行の右端）で、本文の部品では位置が決まらない。
- ページの性質としてキーに書かれていれば、エージェントがページを読むときも直すときも、本文の部品と取り違えない。

## 1. 書き方

```jsonc
{ "apiVersion": "slides/v1", "kind": "page", "title": "…",
  "badges": [{ "text": "Beta", "backgroundColor": "STAGE_PREVIEW" }, { "text": "Confidential" }] }
```

- 札のオブジェクトの並び。キーは `text`（必須）と `backgroundColor` だけ。名前は PR 0 のあとの `tag` と同じ（2.2 節）。
  - `backgroundColor` を書かなければ、枠線だけの札にする（文字は `TEXT`、枠は `RULE`）。表紙・扉、暗い背景の画像のページなど濃い地では、文字は `ON_INVERSE`、枠は `ON_INVERSE_MUTED` にする（footer の文字と同じ切り替え）。
  - 文字の色は書けない。地の色から決まる（2.1 節）。
- 並びの順に、左から描く。
- `text` は記法なしの 1 行。リンクや大きさの記法は使えない。
- 大きさ（文字は 10pt の太字、高さは 0.26 in）、角丸、`padding` は固定で、書けない。
  - 理由: 札は毎ページ同じ場所に出る印なので、ページごとに大きさが違うと揃って見えない。
- 書けるページ: `page`・`cover`・`divider`・`blank`。`spotlight` には書けない（元のページの札を、覆いの下にそのまま出す。4 節）。
- 色はほかの色のキーと同じく役割の名前で書く。リリース段階には、すでにある `STAGE_GA`・`STAGE_PREVIEW`・`STAGE_PUBLIC_PREVIEW`・`STAGE_OSS` を使う（文字は `ON_STAGE` か `ON_INVERSE` に決まる）。
- 札は意味を持たない。何を書いてもよく、`releaseStage` や `classification` のような用途ごとのキーは作らない（機密区分を専用のキーにしない理由は 6 節）。

## 2. 色のキー

### 2.1 地の色と文字の色を両方書かせない

**結論: 札には地の色（`backgroundColor`）だけを書かせ、文字の色は地の色から決める。札に限らず、`text`・`tag`・表のセルでも、地の色があれば `color` は書けないようにする（PR 0。表のセルは実際の地で判定する）。** 以下の今の書き方の数は、今の名前の `fill` で数えた。

- **選ぶ値が 1 つで済む。** 地の色と文字の色は、読める組み合わせがほぼ 1 つに決まる（`INVERSE` には `ON_INVERSE`、`STAGE_GA` には `ON_STAGE`）。両方を書かせると、エージェントは 2 つ目を考え、読めない組み合わせ（`ACCENT` の上の `TEXT`）を作れてしまう。
- **今の書き方も、すべて地の色から決められる。** skills と fixtures で `fill` と `color` を両方書いている部品は 10 個あり、すべて `tag` だった。組み合わせは `STAGE_*` と `ON_STAGE`（8 個）、`INVERSE` と `ON_INVERSE`（2 個）。`INVERSE` は今の `ON_FILL` ですでに `ON_INVERSE` になるので、`color` は書かなくても同じになる。`STAGE_*` は `ON_FILL` にないため、`color` を書く必要があった。
- **すでに半分そうなっている。** `spec/page.ts` は、`color` を書かなければ `ON_FILL`（`consts.ts`。`INVERSE`・`INVERSE_BLOCK`・`ACCENT`・`STAGE_OSS`。ほかは `TEXT`）から文字の色を決めている。足りないのは `STAGE_GA`・`STAGE_PREVIEW`・`STAGE_PUBLIC_PREVIEW` → `ON_STAGE` だけ。ただし `ON_FILL` は「濃い地」の判定にも使われ（カードの見出しを白にする、`itemPitch` を止める、`stat` の文字）、淡い札の地を足すとそれらが変わる。そこで札の地は別の表にし、文字と札と表のセルの色を決める所（`onGround`）だけで引く。
- **失うもの:** 淡い地の上の文字を、全体だけ別の色にする書き方（`ACCENT_SOFT` の上の `ACCENT_TEXT` の文字など）。一部の強調は今の記法 `***…***`（地に合った強調の色）で書けるので、これで足りるとみる。
- **`color` を残すもの:** 地のない `text`（`MUTED` の補足など）、`icon`、`arrow`。どれも色を 1 つしか持たないので、迷わない。
- **表のセルは、セル自身のキーだけでは決められない。** セルの地は、セルの `backgroundColor` のほかに、表の `backgroundColors`（行・列・`"all"` の指定）と見出しの行の地からも決まる（見出しの列は太字になるだけで、地を持たない）。そこで、セルの実際の地で判定する。
  - 実際の地が、セルの `backgroundColor`、表の `backgroundColors`、見出しの行の地のどれかで決まるセルに `color` を書けば止める。メッセージには、地がどこから来たか（「表の backgroundColors の 2 行目」「見出しの行」）を書く。
  - `zebra` の 1 行おきの淡い地と、地のないセルでは、`color` を書ける（地が本文のページと同じ明るさで、文字の色を選ぶ意味がある）。
- **`stat` の `color` は別の問題として残す。** `stat` の `color` は数字の強調の色で、文字の色ではない。地の色と並んでも意味がぶつからないが、同じ `color` という名前で意味が違う。名前を替えるか（`valueColor` など）は、この計画では扱わない。

### 2.2 色と線のキーの名前を React・CSS にそろえる

**結論: `fill` をやめて `backgroundColor` にし、React（style）・CSS と同じ `backgroundColor`・`borderColor`・`borderWidth`・`color` の 4 つにする（PR 0）。** 今は SVG の名前（`fill`）が、CSS の名前（`borderColor`・`borderWidth`・`color`、ページの `backgroundColor`）の中に 1 つだけ混ざっている。

| 今 | 替えたあと | 書く場所 |
|---|---|---|
| `fill` | `backgroundColor` | `text`・`tag`・`box`・`card`・`stat`・表のセル・札 |
| 表の `fills` | `backgroundColors` | `table` |
| `markFill`（番号の丸の色）・`markColor`（アイコンの色） | `markColor` 1 つ | `list` |
| `borderColor`・`borderWidth` | そのまま | 輪郭のある部品 |
| `color` | そのまま（文字の色） | 地のない `text`、`icon`。地の色のある部品では書けない（2.1 節） |
| `backgroundColor` | そのまま | `blank` のページの地 |
| `arrow` の `color`・`lineWidth` | そのまま | 線しかない部品なので、線の色は `color`（CSS の `currentColor` と同じ考え） |

- **エージェントがいちばん当てやすい。** 箱に `backgroundColor`・`borderColor`・`borderWidth`・`color` を書くのは、React と CSS を読んだモデルなら説明なしで当てられる。4 つのうち 3 つは今もこの名前なので、替えるのは `fill` だけで済む。
- **新しい語を足さない。** `backgroundColor` は、すでに `blank` のページの地の色として使っている。部品の `backgroundColor` は部品の地で、どちらも「その物の地の色」なので、意味は 1 つのまま。
- **`fillColor`・`lineColor` の案（Slides・PowerPoint の言葉）はとらない。**
  - `fillColor` は `borderColor` と形がそろうが、`backgroundColor` と「地の色」の名前が 2 つになる。
  - 箱の輪郭を `lineColor`・`lineWidth` にすると、このリポジトリの `line` がすでに文字の行の意味で使われている（`text` の `lineSpacing`、`code` の `lines`・`highlightLines`）ので、同じ部品で `lineSpacing` と並び、`lineWidth` を「1 行の幅」と読み違えうる。
- **`color` を地の色の意味にする案もとらない。** `text`・`tag`・表のセルの `color` は、今は文字の色。地の色の意味に替えると、地のない `text` と `icon` の `color`（文字・アイコンの色）と、同じ名前で意味が 2 つになる。
- **`markFill` と `markColor` は 1 つにできる。** 印が番号なら丸の色、アイコンならアイコンの色で、どちらも「印の色」。番号の数字の色は、丸の色から決まる（2.1 節）。
- **費用:** `fill` は skills と fixtures だけで 163 か所あり、利用者のデッキのほぼすべてに書かれている。正式リリース前なので後方互換は持たない（古い名前は、ほかの知らないキーと同じく止まる。移行のコードは書かない）。名前を替えるだけで要求は変わらないので、ページハッシュは変わらない。

## 3. 置き場所

- 札は、テーマの `badgeSlot: {x, y, w}`（in）の範囲に、右寄せで並べる。
  - 既定は `{x: 9.73, y: 0.4, w: 3.0}`。本文のページのキッカーの行（y 0.4 in、高さ 0.26 in）の右端にあたる。
  - 理由: タイトル（24pt、幅 12.13 in）の幅を削らずに済む。削るのはキッカーの幅だけで、キッカーはふつう短い。
- 札がある本文のページでは、キッカーの枠の右端を、いちばん左の札の左端から 0.15 in 手前までにする。札がないページの出力は変えない。
- 表紙と扉にも、同じテーマの `badgeSlot` の位置に出す。組み込みの版面では、表紙のキッカー（y 2.3 in）と扉の章番号に重ならない。
- `blank` にも出す。`footer: false` は footer とページ番号を外すキーで、札とは別のものなので、札は消さない。本文の部品に重なれば、lint が警告する（5 節）。
- 札が `w` に入りきらなければ止める。エラーには、文字を短くするか数を減らすか、テーマの `badgeSlot.w` を広げるよう書く。
- テーマの `badgeSlot` は、`footer`（copyright・pageNumber）と同じく `{x, y, w}` で書き、`layoutDefs` で検証する。テーマの版面（pageLayouts）のタイトル・キッカーと重なる場合の警告は、今の `layoutWarnings` に足す。
- 名前を `badgeSlot` にする理由: ページの `badges`（札の並び）と、テーマの置き場所を名前で分けるため。同じ `badges` にすると、1 つの語が「札の並び」と「置き場所」の 2 つの意味になる。`area` は版面の `areas` と意味がぶつかるので使わない。

## 4. 描き方

- `tag` と同じ角丸の箱と文字で描く。Slides の新しい要求や属性は使わない（[new-element.md](new-element.md) の「既存の部品の組み合わせ」にあたる）。svg.ts と scene.ts は変えずに済む見込み。変えた場合は `gen_viewer.ts` を実行し直す。
- 位置は `deck.ts` で、ページを組むときに決める。札の幅は、文字の幅の見積もり（`emWidth`）に `padding` を足して出す。
- 札の図形には、決まった ID を付ける（`<ページの ID>_b1`・`_b2`…。ページ番号の `_n` と同じやり方）。lint はこの ID で札を見つける（5 節）。
- **spotlight:** 元のページの札を、ほかの部品と同じく覆い（veil）の下に描く。暗くなってよい。
  - 今の `finish` は、札より前に描いた footer を含めて覆うので、札もページを組むときに描けば、覆いの処理は変えずに済む。
  - spotlight の `text` は本文の外の縦の余白も使うので、札の並びは、footer と同じく `text` が避ける相手に入れる（覆いの下でも、文字が重なると読みにくい）。

## 5. lint

lint は組んだ Slides の形（手元か Google のデッキ）を見ていて、JSON のページを見ない。そこで、判定に使うものの出どころで 2 つに分ける。

- **組んだデッキから読むもの:** 札の位置と文字。札の ID（4 節）で図形を見つける。手元のデッキと Google のデッキのどちらでも同じに読めるので、`LintOpts` に新しい値を足さず、Google のページとの対応づけ（`local`）も要らない。
  - **重なり:** 実装では、組むときの警告にした（`spec/files.ts`。lint は `json/build` で受け取る）。本文と領域の部品の四角は JSON から決まるので、組んだ形を読み直さずに済む。キッカーは、縮めた枠で折り返す見込みを Deck が警告する。
  - **札の扱いの表示:** 札の文字が今の文章の決まり（core の textlint の `confidential`。Internal Only・Confidential・社外秘など）にかかれば、今と同じ `json/confidential` の警告を出す。今の `json/confidential` は footer の社外秘の表示を数えているので、これを札を数える判定に替え、メッセージを「社内向けなら意図どおり。顧客向けなら、その札を外す」にする（6 節。名前の末尾の決まりをやめるので、footer には付かなくなる）。
- **JSON にしかないもの:** 札の表記の揺れ。デッキの中で、同じ `text` の札が違う `backgroundColor` で書かれていれば警告する。エージェントがページごとに色を考え直して、ばらつかせるのを防ぐ。`spec/files.ts` で JSON を解くときに判定し、組むときの警告（`Deck.warnings`。lint は `warnings` で受け取る）として出す。

## 6. デッキの名前から機密区分を読む決まりをやめる

**結論: デッキの `name` の末尾（`｜Internal Only`・`｜Confidential`）から機密区分を読み、footer の著作権表示の後ろに付ける決まりを、slides からなくす（PR 1）。名前はただの名前として扱う。機密区分を出したければ、その札を `badges` に書く。**

- **隠れた決まりである。** 今は `deck.ts` の `finish` が、名前の末尾を見て footer に付けている。この決まりは kumu-slides の skill に書かれておらず、エージェントからは見えない。
- **札で書ける。** `badges` に `{"text": "Confidential"}` と書けば、ページの右上に出る。ページごとに書けるので、一部のページだけ Confidential にすることもできる。
- **専用のキー（`classification`）は、今回は作らない。** 機密区分をキーにすると、デッキとページの継承、入れ子のデッキでの継承、外より緩い区分の警告、lint に区分を渡す経路など、決めることが多い。札で書けるうちは、札で書く。全ページに同じ札を書くことになる手間や、1 ページ書き漏らしても気づけないことが問題になったら、そのときにキーを考える。
- **kumu-docs は変えない。** kumu-docs にも、front matter の `name:` の末尾から footer に付ける同じ決まりがある（`write.ts` の `footerText`）。Docs には右上の札がなく、代わりに書く場所がないので、この計画では残す。slides と docs で決まりが違う状態になるので、skill に書き分ける。
- 正式リリース前なので、移行の手当てはしない。名前の末尾の決まりを使っていたデッキ（`test/replay.ts` の見本を含む）は、footer の文字が変わるので、すべてのページのハッシュが変わる。fixtures を書き直し、リリースノートに 1 行書く。

## 7. しないこと

- **機密区分の専用のキー**（6 節）。
- **デッキ全体の `badges` の既定値。** 札はページごとに変わる性質のもの。必要になったら、デッキに `badges` を足し、ページの値で替える形にする。
- **テーマに札の語彙を定義すること**（`{"beta": {…}}` に名前を付けて、ページから名前で呼ぶ）。表記の揺れは lint で見つけられるので、まずはオブジェクトだけにする。揺れの警告が多く出るようなら、そのときに足す。
- **札にリンクや記法を書くこと。**

## 8. PR の分け方（1 issue 1 PR）

### PR 0: `fill` をやめ、地の色と文字の色の組み合わせを決め直す

- 2.2 節の改名: `fill` → `backgroundColor`、表の `fills` → `backgroundColors`、`markFill` → `markColor`。後方互換は持たない（`OLD_KEYS` にも `kumu upgrade` にも足さない）。`spec/colors.ts` の `COLOR_KEYS` から `fill`・`markFill` を外す（`backgroundColor` はすでにある。表の `backgroundColors` は今の `fills` と同じく別に変換する）。
- custom components の API（`skills/kumu-slides-custom-components/references/api.md` と examples）で `fill` を書いている所も替える。
- `consts.ts` の `ON_FILL` に、`STAGE_GA`・`STAGE_PREVIEW`・`STAGE_PUBLIC_PREVIEW` → `ON_STAGE` を足す。強調の色も `ON_STAGE` にする。
- `spec/page.ts`（または `spec/` の検証）: `text`・`tag` で、`backgroundColor` と `color` を両方書けば止める。メッセージは「文字の色は地の色（backgroundColor）で決まる。color を外す。一部を強調するなら ***…*** と書く」。
- 表のセル: 2.1 節のとおり、実際の地で判定する。テスト: セル自身の指定、表の行の指定、列の指定、`"all"`、見出しの行、見出しの列、`colspan`・`rowspan` で覆ったセル、`zebra` の行で、止まるかどうかをそれぞれ確かめる。
- skills の `tag` の見本（`components.md`）と gallery から `color` を外し、`gen_skill_gallery.ts` を実行し直す。`schema.json` を書き直す。
- `lint` の色の対比（`kumu-core` の contrast）で、`ON_FILL` に足した組み合わせが通ることを確かめる。

### PR 1: ページの `badges` と、名前の末尾の決まりをやめること

- `spec/schema.ts`: `SPEC_PAGE` の `page`・`cover`・`divider`・`blank` に `badges` を足し、札のオブジェクトの形を足す。`backgroundColor` はすでに `spec/colors.ts` の `COLOR_KEYS` にあるので、`badges` の中のオブジェクトにも変換がかかることを `role-colors.test.ts` で確かめる。
- `spec/files.ts`: ページから Deck の呼び出しへ渡す。spotlight は元のページの値を引き継ぐ。札の表記の揺れの警告を、組むときの警告として出す。
- `layouts.ts`・`theme.ts`: テーマの `badgeSlot` を読み、検証し、既定値を持つ。`SPEC_THEME` に足す。
- `deck.ts`: 札を描き、`_b1`・`_b2`… の ID を付ける。キッカーの幅を縮める。spotlight では、札もほかの部品と同じく覆いの下に入る（4 節）。`finish` で名前の末尾を footer に付けるのをやめる。
- `lint.ts`: 札の ID（グループの `_bN`）で札の文字を見分け、`json/confidential` を札を数える判定に替える（デッキで 1 つの警告）。`COPYRIGHT_FOOTER` の正規表現の機密区分の付記と `CLASSIFICATION` は残す（前の版で組んだ Google のデッキのフッターには付記が残っており、読めなくなるとフッターが本文の文字として扱われ、全ページに小さい文字や社外秘の警告が出る）。Google の build は `_bN` の ID を書き換えないので、手元と Google で同じに見分けられる（Google の形でのテストはまだない）。
- fixtures:
  - `KUMU_WRITE_FIXTURES=1 bun test` で `fixtures/slides/schema.json` と `fixtures/spec/misc.json` の `brief` を書き直す。名前の末尾の決まりを使っていた見本も書き直す（6 節）。
  - 札のある本文のページ・表紙・spotlight は、`fixtures/parity/deck_badges.json` にまとめた。2026-12-07 に Google で組み、3 つの大きさの画像を `fixtures/compare/badges` に置いた（違う画素は large で 0.07〜0.19%、行の差は 0.5 pt 以内、折り返しの差なし）。parity の `deck.json` は、保存した 21 ページの画像に合わせて変えない。保存した画像と比べるテストは、画像を撮ったときのフッター（`© Example｜Internal Only`）を著作権表示として渡す。
  - `google.test.ts` のハッシュと `live.test.ts` のページ数を更新する。
- Google: テスト用のフォルダに組み、`kumu compare` で比べ、参照の画像を保存する（new-element.md の手順 7・8。`KUMU_TEST_DRIVE_FOLDER_ID` が要る）。
- skill: `authoring.md`（本文のページのキー。機密区分は札で書く）、`components.md`（`tag` との使い分け: 本文の中の札は `tag`、ページの属性は `badges`）、`themes.md`（テーマの `badgeSlot`）、`lint.md`（`json/confidential` の新しい判定）。gallery に札のあるページを 1 つ足し、`gen_skill_gallery.ts` を実行し直す。kumu-docs の skill には、名前の末尾の決まりが docs だけのものだと書き足す。

## 9. 確認

- 各 PR で、`bun test` と `bunx tsc --noEmit -p .` を通す。
- PR 1 で、Google の描画と SVG の札の位置と折り返しが合うことを `kumu compare` で見る。特に、キッカーを縮めた幅で、Google が同じ位置で折り返すか。
- 公開の入り口とパッケージの形は変えないので、`bun run test:node` は要らない見込み。`kumu/compile` のブラウザーのバンドルに Node の API が入っていないことだけ確かめる。
