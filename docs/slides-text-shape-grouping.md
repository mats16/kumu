# 図形と文字を別々に座標へ置き、グループにまとめる（計画）

Google Slides に書く箱を、角丸のあり・なしや図形の種類に関わらず、同じ形にそろえる計画。#6 の design → scene → encoder の前段で、scene が持つ「背景の座標」と「文字の座標」を、そのまま Slides の要素にできる形にする。

## 方針

- 図形は、図形として箱の座標に置く。文字は持たせない。
- 文字は、透明の四角（文字の枠）として文字の座標に置く。
- 1 つの部品の背景と文字の枠は、1 つのグループにまとめる。カードは、印・見出し・本文まで 1 つのグループにする。
- 角丸の半径は、図形の大きさに関わらず一定（`CORNER_RADIUS`）にする。Google 標準の `ROUND_RECTANGLE` は半径が短い辺の 1/6 で決まるので、これまでどおり円と四角の組み合わせで描く。
- Python 版との出力の一致は求めない。SVG は Slides に合わせて描く側に置く。

Slides API で決まっていること:

- 文字の内側の余白は 0.1 in（`INSET`）で、API からは変えられない。文字の位置は、文字の枠の座標と、この 0.1 in と、段落の字下げだけで決まる。グループに入れても位置は変わらない。
- 線（矢印）はグループにつなげない。グループ・表・線は接続点を持たない（`LineConnection` の文書）。グループの中の図形にはつなげる。

## いまの形

[packages/slides-core/src/layout/scene-builder.ts](../packages/slides-core/src/layout/scene-builder.ts) の `box()` と `text()` は、場合によって次のように描き分けている。

| 場合 | 背景 | 文字 | グループ |
|---|---|---|---|
| 四角・矢羽根など・Google 標準の角丸で、左右の余白（`inner`）が 0 | 図形 1 つ | 図形そのものに入れる | なし |
| 上と同じ図形で、`inner > 0` | 図形 1 つ | 透明の枠 `[x+inner, y, w-2·inner, h]` | 背景と枠 |
| 一定の半径の角丸（既定） | 円と四角、または線と弧のグループ | 透明の枠 `[x+inner, y, w-2·inner, h]` | 背景と枠（入れ子） |
| 正円・番号の丸（`ELLIPSE`・`wide`） | 図形 1 つか、角丸の部品 | 透明の枠（円より広げることがある） | 背景と枠 |

カードとコードの状態:

- `Deck.card()` の見出し・本文・項目と `Deck.code()` の文字は、背景とは別の `text()` で置いており、背景とグループになっていない。
- 印（`icon`・`num`・`image`）のあるカードは、spec の `marked()`（[spec/page.ts:789](../packages/slides-core/src/spec/page.ts)）が組む。`card()` には背景だけを渡し、印は `${loc}.icon`・`.num`・`.image`、見出しは `${loc}.head`、本文は `${loc}.text` という別の部品として続けて出す。`Deck.card()` を変えるだけでは、これらはグループに入らない。

矢印のつなぎ先の状態:

- spec の `made`（[spec/files.ts:152](../packages/slides-core/src/spec/files.ts)）は、`card`・`code` では `d.anchor` を、ほかの部品では呼び出しの戻り値を、つなぎ先の ID にしている。
- `card()`・`code()` は、背景の `box()` の戻り値を `this.anchor` に入れてから中の文字を描く。`text()` は `this.anchor` を触らない。
- 角丸の `box()` は、文字を入れなくても箱と同じ大きさの透明の枠を作り、それを返す。この枠がつなぎ先になっている。
- `text()` の戻り値は文字の枠なので、`inner > 0` の箱では、見えている辺より `inner` だけ内側の枠がつなぎ先になる。そのため `SpecPage.place()`（[spec/page.ts:960](../packages/slides-core/src/spec/page.ts)）の `shrink` は、余白のある左寄せなどの `text`・`label`・`stat` を、つなげる部品（`anchors`）から外している。
  - 外れた部品の間のまっすぐの矢印は、図形につながず、座標で引く。
  - 外れた部品に辺の指定や折れ線を書くと、エラーになる。

## 変えたあとの形

1 つの部品は、次の要素でできたグループにする。

1. **背景**: 箱の座標 `[x, y, w, h]` に置く。図形 1 つか、角丸の部品のグループ（円と四角、線と弧）のどちらか。文字は持たない。角丸の部品は、Slides 上で背景を 1 つとして選べるよう、今と同じく内側のグループにしておく。
2. **つなぎ先**: 矢印をつなぐ図形。どの場合も、座標は箱と同じ `[x, y, w, h]` になる。
   - 背景が図形 1 つなら、その図形をつなぎ先にする。
   - 背景が角丸の部品なら、グループにはつなげないので、箱と同じ大きさの透明の四角を置く（今の `box()` の枠と同じ）。文字のない単独の `box()` でも置く。
   - 文字の枠が箱と同じ大きさなら、文字の枠をつなぎ先にも使う。
   - 正円・番号の丸（`ELLIPSE`・`wide`）は spec でつなぐ部品ではない（`CONNECT` に `num` はなく、楕円の `text` は `OUTLINE` の条件で外れる）。つなぎ先の四角は作らない。`this.anchor` は、背景が図形 1 つならその図形、角丸の部品なら文字の枠にする（今と同じ）。
3. **文字の枠**: 透明の四角を、文字の座標に置く。座標は今の枠と同じ。
   - 普通の箱は `[x+inner, y, w-2·inner, h]`。
   - 正円・番号の丸は、今の文字の枠と同じく、`ring` から横に広げた座標にする（[layout/scene-builder.ts](../packages/slides-core/src/layout/scene-builder.ts)。円の幅か、数字の幅に 0.2 in を足した幅の広いほうに、さらに 0.1 in 足した幅）。背景は `ring` の座標に置く。文字の枠を `ring` に戻すと、数字が折り返すおそれがある。
   - カードは、見出し・本文・項目・印の座標。

これで、角丸あり・なしの違いは背景の部品だけになる。背景・つなぎ先・文字の枠の座標は、どちらも同じになる。

### つなぎ先の決まり

`Deck.anchor` は「最後に戻った部品の、つなぎ先の ID」とする。

- **部品の最後で入れる**: 部品を描く公開のメソッド（`box`・`text`・`label`・`num`・`card`・`code`）は、戻る直前に `this.anchor` を入れる。中で別の部品を呼んでも、呼んだ側の最後の値が残る。
  - `card()`・`code()` は、背景のつなぎ先を変数に取っておき、中の `text()` を描き終えてから `this.anchor` に入れ直す。
  - `label()`・`num()` は `text()` の最後の値をそのまま使う。
- **何も描かないときは null**: 空の文字で塗りも線もない `text()` は、`this.anchor = null` にして戻る。前の部品の値を残すと、ほかの部品につながってしまう。
- **塗りか線だけの場合**: 空の文字で塗りか線がある `text()` と、単独の `box()` は、背景のつなぎ先を入れる。
- **spec 側**: `made` は、どの部品でも呼び出しのすぐあとに `d.anchor` を読む。呼ぶ前に `d.anchor` を null にし、つなぎ先を入れない矢印・表・画像に、前の部品の値が残らないようにする。

### グループの決まり

- Deck は、ページの一番上の階層の要素の ID を、作った順に持つ。グループにした子はそこから外し、グループの ID に置き換える。
- `mark(sid)` で今の位置を返し、`groupSince(sid, mark)` でそれ以降に作った要素を 1 つのグループにする。要素が 1 つ以下ならグループにしない。表は Google がグループにできないため、表を含む複数要素の範囲は要求を積む前にエラーにする。
- グループの要求（`groupObjects`）は今と同じく `finish()` でまとめて送る。子のグループが先にできるよう、作った順に送る。
- **使う場所**:
  - 単独の `box()` の背景とつなぎ先の四角（背景が角丸の部品のとき）。今の `roundGroups` と同じで、背景だけを動かして、つなぎ先の四角が残らないようにする。
  - `text()` の背景と文字の枠（とつなぎ先の四角）。
  - `card()` の背景・見出し・本文・項目（`step` の番号の丸を含む）。
  - `code()` の背景・帯・信号の丸・文字。
  - spec の印のあるカード: `card` の部品と、同じ `loc` に `.` を付けた続きの部品（`.icon`・`.num`・`.image`・`.head`・`.text`）を描く間を `mark`・`groupSince` で囲む。これらの部品が `sp.out` の中で続いて並ぶことは、実装のときにテストで確かめる。

### 部品の並びを描く処理を 1 つにする

spec の部品の並び（`sp.out`、`resolved.json` の `els`）を Deck に流す処理は、今は 2 か所に同じ形で書いてある。

- `spec/files.ts` の `for (const c of sp.out)` のループ（[spec/files.ts:145-153](../packages/slides-core/src/spec/files.ts)）。
- `deck.test.ts` の `replay()` の中のループ（[deck.test.ts:20-26](../packages/slides-google/test/deck.test.ts)）。

印のあるカードのグループと `made`（つなぎ先）の解決を片方だけに足すと、実際に組むデッキと、テストや期待値を書き出すときの再生とで、出力が食い違う。そこで次のようにする。

- `spec/files.ts` のループを、`drawEls(d, sid, els)` として切り出して export する。中身は、矢印の `link` を `made` で ID に直すこと、部品を呼ぶこと、`made` に `d.anchor` を入れること、印のあるカードを `mark`・`groupSince` で囲むこと。
- `deck.test.ts` の `replay()` は、中のループをやめて `drawEls` を呼ぶ。`replay()` は `packages/slides-google/test/replay.ts` に移す。

これで、実際に組むとき・テスト・期待値の書き出しが、同じグループ化とつなぎ先の解決を通る。

## 変更する場所

- `layout/scene-builder.ts` `box()`
  - 背景と、角丸の部品ならつなぎ先の透明の四角を描き、2 つを `groupSince` でまとめる。つなぎ先の ID を `this.anchor` に入れる。戻り値は従来の文字の枠とし、`inner` がなければつなぎ先と同じにする。背景だけを描く処理は `_bg()` に分け、`text()` も使う。
  - `BoxOpts.inner` と `box.raw.inner` は後方互換のため残し、従来の文字の枠の座標を保つ。矢印のつなぎ先は `inner` によらず箱全体にする。
- `layout/scene-builder.ts` `text()`
  - 塗りか線があるときは、`box()` で背景を描き、文字の枠を `_shape()` で別に置き、`groupSince` でまとめる。塗りも線もないときは、今と同じく文字の枠だけを置く。
  - 戻り値は文字の枠の ID のままにする。`code()` は、この ID に段落の書式を足している。
  - `this.anchor` は上の「つなぎ先の決まり」に従って入れる。
- `layout/scene-builder.ts` `card()`・`code()`・`label()`・`num()`: 上の 2 つの決まりに合わせる。
- `layout/scene-builder.ts` に `mark()`・`groupSince()` を足す。今の `roundGroups` はこれに置き換える。
- `spec/files.ts`
  - 部品の並びを描くループを `drawEls()` に切り出す（「部品の並びを描く処理を 1 つにする」）。`made` は、どの部品でも `d.anchor` にし、印のあるカードの部品を `mark`・`groupSince` で囲む。
- `test/replay.ts`（新しく作る）: `deck.test.ts` の `replay()` を移し、中のループを `drawEls()` に替える。
- `test/fixtures.ts`（新しく作る）: 期待値と比べる `matchFx()`。`KUMU_WRITE_FIXTURES=1` のときは比べずに書く。
- `spec/page.ts` `place()`
  - `shrink` の条件を消す。どの部品でも、つなぎ先は箱と同じ大きさになるので、余白のある左寄せの `text`・`label`・`stat` もつなげる。
  - 図形の種類の条件（`OUTLINE` は四角と角丸だけ）は残す。
  - 辺の指定・折れ線のエラーメッセージ（[spec/page.ts:1113](../packages/slides-core/src/spec/page.ts) 付近）から「中央寄せの」を外す。
  - spec のスキーマの説明（`SPEC_UNIT` の `route` など）に同じ条件があれば合わせる。
- `svg.ts`・`local.ts`: 変えない見込み。透明の枠、入れ子のグループ、グループの中の文字は、今の角丸のカードですでに描いている。`svg.ts` を変えたときは `tools/gen_web.ts` を回し直す。

`alt`・`title`（棒グラフの棒）は文字のない図形 1 つの箱なので、今のまま背景に付ける。

## 見た目が変わるところ

- **矢羽根など（`CHEVRON`・`HOME_PLATE`・`FOLDED_CORNER`・`CAN`）で、中央揃えの文字**: いまは Google がその図形の中に決める範囲に文字が入る。変えたあとは、箱と同じ大きさの文字の枠に入る。SVG はもともと箱の範囲で描いているので、Google と SVG の差は縮む見込み。
- **余白のある左寄せの `text`・`label`・`stat` の間の矢印**: いまは図形につながず、`ARROW_PAD` だけ離して座標で引いている。変えたあとは箱の辺につながり、`ARROW_PAD` の隙間がなくなる。辺の指定と折れ線も書けるようになる。
- **四角の箱と、Google 標準の角丸**: 文字は今と同じ位置。要素は 1 つから 3 つ（背景・文字の枠・グループ）に増える。
- **一定の半径の角丸**: 今と同じ。
- **カード**: 見た目は変わらない。印・見出し・本文が背景と 1 つのグループになり、Slides で 1 つとして動かせる。
- **Slides 上での編集**: どの箱でも、文字を直すにはグループの中までダブルクリックして入る。今の角丸のカードと同じ操作になる。

## テストと fixtures

### 移すテストと残すテスト

TS の出力を Python 版の出力と比べるテストは、新しい期待値へ移す。Python 版の出力を入力に使って TS の別の処理を確かめるテストは、そのまま残す。

| テスト | 比べているもの | 扱い |
|---|---|---|
| `deck.test.ts`（[:44-51](../packages/slides-google/test/deck.test.ts)） | Deck の `requests`・`local`・`meta`（スライドの ID・画像・ノート・警告・`dark`） | 移す |
| `engine.test.ts`（[:15-21](../packages/slides-google/test/engine.test.ts)） | `loadDeck` の `requests` と `meta` のスライドの ID・ノート・警告 | 移す |
| `role-colors.test.ts`（[:36](../packages/slides-google/test/role-colors.test.ts)） | v2 の JSON から組んだ `requests` | 移す |
| `template.test.ts` の見本のページ（`specimen`） | 組み込みのテーマの見本のデッキの要求（`fixtures/template/specimen.json`） | 移す（入力の `theme`・`origin` は今のファイルから読む） |
| `google.test.ts` の `fixtures/parity` のハッシュ（[:458-477](../packages/slides-google/test/google.test.ts)） | TS で組んだデッキの `pagesOf` のハッシュ（Python の答えを埋め込み） | 移す（期待値を TS の出力から書き直す） |
| `google.test.ts` の `pages_of`・`build_plan`（[:446-456](../packages/slides-google/test/google.test.ts)） | Python の `requests.json` を入力にした `pagesOf`・`buildPlan` | 残す |
| `render.test.ts` | Python の `local.json` を入力にした SVG | 残す |
| `spec.test.ts`（[:116-117](../packages/slides-google/test/spec.test.ts)） | 警告とスライドの数 | 残す（この変更で変わらない見込み。変わったら移す） |

- 要素が増えると、`oid()` の番号がずれ、後ろのスライドの ID も変わる。そのため `meta.json` も新しい期待値に含める。
- `masters.json` は箱を描かないので変わらない見込み。変わらなければ `fixtures/python/` のものを使い続ける。

### 新しい期待値

- `fixtures/slides/<theme>/` に `requests.json`・`local.json`・`meta.json` を置く。`fixtures/parity` のハッシュは `fixtures/slides/parity.json`、見本のページは `fixtures/slides/specimen/<名前>.json` に置き、`google.test.ts` の埋め込みをやめる。
- 書き出しは、別のスクリプトではなく、テストそのものが行う（`KUMU_WRITE_FIXTURES=1 bun test`）。テストと書き出しで呼び出しがずれない。書いたあとに、ふつうの `bun test` で確かめる。
  - `deck.test.ts`・`template.test.ts`・`google.test.ts` が書く。`engine.test.ts`・`role-colors.test.ts` は `deck.test.ts` が書いた `requests.json` を読むだけにし、3 つの経路（`replay`・`loadDeck`・v2）が同じ出力になることを確かめる。
  - Bun の `toMatchSnapshot` は、3 つのテストが同じ期待値を持つことと、PR で JSON の差分を読みたいことから使わない。
- 入力（`resolved.json`・`phrases.json`・`fixtures/samples`・`fixtures/parity`）は今の場所のまま使う。
- `fixtures/python/` と `fixtures/google/` は、Python 版の記録として残す。上の「残す」テストが使い続ける（2026-12-04 に `fixtures/google/` とハッシュの照合は消した）。
- `AGENTS.md` と `PORTING.md` の「Python 版と同じ出力を保つ」の決まりを書き換える。新しい決まりは「Deck の出力の期待値は `fixtures/slides/`。変えたら `KUMU_WRITE_FIXTURES=1 bun test` で書き直し、PR に理由を書く」。
- `fixtures/spec/cases.json` の「arrow bent no anchor」は、左寄せの `label` がつなげるようになって通るので、つなげない部品（塗りのない `text`）に替える。

### 足すテスト

`group.test.ts` に置く。

- Deck
  - 四角と一定の半径の角丸で、`inner` が 0 と正の場合。背景・つなぎ先・文字の枠の座標が、角丸あり・なしで一致すること。
  - 文字のない単独の角丸の `box()`: 背景とつなぎ先の四角が 1 つのグループに入ること。
  - 正円と番号の丸: 背景が `ring` の座標、文字の枠が横に広げた座標のままであること。2 桁の番号が 1 行に収まる見込みで、折り返しの警告が出ないこと。
  - `Deck.card()`: 背景・見出し・本文・項目が 1 つのグループに入り、`d.anchor` が背景のつなぎ先であること（最後の本文の枠ではないこと）。
  - 空の文字で塗りも線もない `text()` のあと、`d.anchor` が null であること。
- spec（`loadDeck` で組む）
  - 印のあるカード（`icon`・`num`・`image` のそれぞれ）: 背景・印・見出し・本文が 1 つのグループに入ること。
  - 余白のある左寄せの `label` と `text` の間の矢印（まっすぐ・辺の指定・折れ線）: `updateLineProperties` の `startConnection`・`endConnection` が、グループではなく、箱と同じ大きさの図形を指すこと。
  - 印のあるカードへの矢印が、カードのつなぎ先を指すこと。

## 確かめること

- `bun test`、`bunx tsc --noEmit -p .`、`bun run test:node`（`spec/files.ts` は公開の入口から使われる）。
- 実際の Google（[docs/live-check.md](live-check.md)）:
  - 変更の前と後で `fixtures/parity/` を組み、`tools/live_compare.ts` で画素を比べる。差が出るのは、上の「見た目が変わるところ」だけであること。
  - Slides でカード（印のあるものを含む）、余白のある `label`、文字のない角丸の `box` を動かして、矢印が見えている辺についてくること。透明のつなぎ先の四角が元の場所に残らないこと。
  - 番号の丸の数字が折り返さないこと。
  - グループの中の文字を直せること。
- 1 ページあたりの要求の数と要素の数を、変更の前と後で PR に書く。

## 実装で確かめたこと（2026-12-03）

- `bun test`（332 件）と `bunx tsc --noEmit -p .` が通る。
- 手元の SVG: `fixtures/python/<theme>/local.json`（変更の前）と新しい `local.json` を 3 つのテーマの全ページで描き、画像が同じだった。変更の前の HEAD と後で `fixtures/parity` の 17 ページを描いても同じだった。
- 見本の警告とページの数は Python と同じ。見本の中の、図形につないだ矢印の数（17）も同じ。
- 実際の Google での確認は、まだしていない。

## 決めること

- **矢羽根などの文字の枠**: 箱と同じ大きさにするか、図形ごとに狭めるか。この計画は、まず箱と同じ大きさにし、画素の比較で困る図形があれば、その図形だけ座標を決める案で書いている。

## この計画で扱わないこと

- カード以外の spec の要素（`stat`・図など）が出す複数の部品を、1 つのグループにまとめること。
- 左右の余白を、文字の枠を狭める代わりに段落の字下げで作ること。
- scene（#6）そのものの実装。

1 つの issue にして #12 の一覧に足し、1 つの PR で進める。
