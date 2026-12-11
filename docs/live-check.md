# Google Slides とブラウザーの実環境での確認（#4）

`fixtures/` と疑似 Google API のテストでは分からない、本物の Slides・Drive とブラウザーでの動きを確かめた記録。公開できる見本（`fixtures/parity/`、17 ページ）だけを、テスト専用の Drive のフォルダで組んだ。

## 共通描画経路への統合後の確認（2026-12-08）

ユーザーの許可を受け、My Drive 直下に[検証専用フォルダー](https://drive.google.com/drive/folders/1IPbg6ur0VKuf6A8Z8QANMCkazpln2-Do)を作って実 API テストを実行した。

- Slides: `KUMU_TEST_DRIVE_FOLDER_ID=<専用フォルダー> bun test packages/cli/test/live.test.ts` は 11 pass、0 fail。新規作成、差分更新、ノート、コメント・画面での修正・途中の共同編集の検出、失敗時の後片付け、large PNG の取得、コードの取り込みを確認した。
- Docs: 同じ環境変数で `bun test packages/docs-google/test/live.test.ts` は 2 pass、0 fail。新規作成、本文照合、変更のない build、表紙・箇条書き・引用・表・コード・画像を確認した。
- [背景画像の専用見本](https://docs.google.com/presentation/d/1Ty8N0L-UYZktqwkTcThJ-MwvNmDa_MfWz1lRQha_DtM/edit)を 2 ページ作り、`presentations.get` → `fromGooglePresentation` → 共通 SVG と Google の large PNG を比較した。背景だけは画素差 0.00%、位置のあるプレースホルダー 2 枠へ文字を入れたページは 0.08%。正方形の画像がページ全面に伸びることを確認した。この Google の見本は位置のないプレースホルダーを返さなかったため、その省略処理は `packages/slides-google/test/decode.test.ts` の単体テストで確認している。
- 同じ見本を一時複製し、`fromGooglePresentation` → `resolveTextLayout` → `encodeGoogleSlides` が返す `stretchedPictureFill` の背景要求を実 API に送った。別の背景色へ変えてから画像を戻しても、元の Google の 1600×900 PNG と全画素が一致した。一時複製はゴミ箱へ移動し、`trashed: true` を確認した（`tmp/calibration-20261208/native-background-roundtrip.json`）。
- 自動テストが作った一時デッキと文書は、テストの後処理でゴミ箱へ移動した。専用フォルダーには比較用の 5 デッキと背景検証の 1 デッキ（2 ページ）だけを確認用に残し、6 デッキであることを Drive API で確認した。

## 環境（2026-12-03）

| 項目 | 値 |
|---|---|
| TS | `main` の 969bc08 に、この確認での直し（下の「直したこと」）を足したもの |
| Python | ai-desktools 8e99259 の `skills/build-slides/scripts/`（`fixtures/python/` を書き出したときと同じ版）。読むだけ |
| 実行 | macOS 26.7、Bun 1.2.20、Python 3.11 |
| ブラウザー | Chrome 158（chrome-devtools の操作） |
| Google | gcloud の ADC（authorized_user）。Python は desk.toml の `[google] quota_project` に ADC と同じ quota project を書く（書かないと Drive が 403 を返す） |

## 再現の手順

### Google を呼ぶテスト（自動。明示したときだけ）

```sh
KUMU_TEST_DRIVE_FOLDER_ID=<テスト専用の Drive のフォルダの ID> bun test packages/cli/test/live.test.ts
KUMU_TEST_DRIVE_FOLDER_ID=<テスト専用の Drive のフォルダの ID> bun test packages/docs-google/test/live.test.ts
```

値はテストで作るスライド・文書の保存先フォルダの ID だけを渡す。`https://drive.google.com/drive/folders/<ID>` の `<ID>` 部分で、URL 全体ではない。未設定時に Drive root を使うことはない。

`KUMU_TEST_DRIVE_FOLDER_ID` がなければ Google を呼ぶテストをすべて飛ばすので、ふだんの `bun test` と公開 CI は認証も Google への書き込みも要らない。見本を `new` で白紙から組み、終わりに作ったデッキをゴミ箱に移す。90 秒ほど。確かめること:

1. `new` で白紙のデッキを作って 21 ページを組み、画像を運ぶ仮のファイル（My Drive の直下の `tmp_images`）が残らない
2. 変えていなければ `plan` が何も作り直さない
3. 1 ページの中身と別のページのノートを変えると、そのページだけを作り直し、ほかのページの ID・ノートが残り、Drive の目印（appProperties の `kumu_slide_revision`）が新しいリビジョンになる
4. 未解決のコメントがあれば、何も書かずに止まる
5. 組んだあとの編集（API で図形を足す）で止まり、`plan` の `screen` に出て、`--force` で組み直せる
6. テーマ・ページ・ノートの 3 回の batchUpdate が、前の応答の `writeControl.requiredRevisionId` を条件に送られる
7. テーマを書いたあと、ページを書く前に共同編集が入ると、ページの書き込みが `does not match the latest revision` で止まり、ノートは書かず、次の `build` も止まる
8. `new` が組めなければ（読めない画像の URL）、作ったデッキをゴミ箱に移し、仮のファイルを残さない
9. `thumbnails --size large --lossless` が 1600×900 の PNG を書く
10. コードのインライン本文・ファイルの指定行・JSON が Google に届き、範囲外の行の編集では更新せず、表示している行の編集ではそのページだけを作り直す

### Python との比べ方（手で。2026-12-03 の記録）

2026-12-04 から kumu は Python 版に合わせないので、この比べ方は繰り返さない。ページのハッシュと appProperties のキーを変えたため、下の「Python で組んだデッキを TS で更新する」の結果（作り直すページなし）は現在には当てはまらない。旧キーだけのデッキは画面での修正を確かめずに build が進むので、画面で直したものは先に原稿へ戻す。

Python の作業場所に `desk.toml` を置き、`DESK_CONFIG=` で `~/.desk.toml` を読ませない。

```toml
[brand]
copyright = "© Example"
company = "Example"

[drive]
desk = "<テスト専用のフォルダの ID>"

[google]
quota_project = "<ADC の quota_project_id>"
```

```sh
S=<ai-desktools>/skills/build-slides/scripts
B=(--copyright "© Example" --company Example --assets $PWD/fixtures/assets)
# テンプレート
bun packages/cli/src/slides.ts template navy --from-base --folder <フォルダ> "${B[@]}"
(cd <作業場所> && DESK_CONFIG= python3 -I $S/template.py navy --from-base)
# 見本を組む（Python は build/ に fixtures/parity を写して、その中で）
bun packages/cli/src/slides.ts new <TS のテンプレート> <フォルダ> 20261203_parity-ts fixtures/parity/deck.json "${B[@]}"
(cd <作業場所>/build && DESK_CONFIG= python3 -I $S/build_slides.py new <フォルダ> 20261203_parity-py --theme navy)
# 形（presentations.get）と Google の画像を比べる
bun tools/live_compare.ts <Python のデッキ> <TS のデッキ> --out /tmp/compare
# 片方で組んだデッキを、もう片方で plan する（更新は次の手順）
bun packages/cli/src/slides.ts plan <Python のデッキ> fixtures/parity/deck.json "${B[@]}"
(cd <作業場所>/build && DESK_CONFIG= python3 -I $S/build_slides.py plan <TS のデッキ>)
```

`tools/live_compare.ts` は、ID の定義と参照（リストのキーも含む）、最上位の presentationId・revisionId・title、画像の一時 URL をそろえてから値で比べ、画像は画素で比べる。要素のアクセシビリティ用タイトル・本文・ノート・外部リンクはそのまま比べる。`packages/slides-google/test/google.test.ts` の見本のハッシュは、Python の `pages_of` を同じ作業場所で呼んで出した（`B.new_run = lambda: "r0"` のあと `B.deck_context`・`B.load_make`・`B.phrase_prefetch`・`B.Deck`・`B.resolved`・`B.pages_of`。`tools/export_google.py` と同じ流れ）。2026-12-03 から、このハッシュは TS の出力から書いた `fixtures/slides/parity.json` にある（docs/slides-text-shape-grouping.md）。

#### Python で組んだデッキを TS で更新する

直前に作った Python のテスト用デッキを使う。他の編集者が触っていない状態で、リポジトリのルートから実行する。`B` と絶対パスの `S` は上の値を使う。共有の `fixtures/parity/` は変えず、一時フォルダの p6 の見出しと p5 のノートだけを編集する。

```sh
PY_DECK="<Python のテスト用デッキの ID>"
PY_BUILD="<Python のテスト用 build フォルダの絶対パス>"
CHECK=$(mktemp -d /tmp/kumu-parity-update.XXXXXX)
cp -R fixtures/parity/. "$CHECK/"

snapshot() {
  bun --eval '
    import { request, SLIDES, DRIVE } from "./packages/slides-google/src/google/request.ts";
    import { noteText, revision, STAMP } from "./packages/slides-google/src/google/notes.ts";
    const pid = process.argv[1];
    const p = await request("GET", `${SLIDES}/${pid}?fields=slides(objectId,slideProperties(notesPage))`);
    const f = await request("GET", `${DRIVE}/files/${pid}?fields=appProperties&supportsAllDrives=true`);
    console.log(JSON.stringify({ stamp: f.appProperties?.[STAMP], revision: await revision(pid),
      slides: p.slides.map(s => ({ id: s.objectId, notes: noteText(s) })) }));
  ' "$PY_DECK"
}
snapshot > "$CHECK/before.json"

bun --eval '
  import { readFileSync, writeFileSync } from "node:fs";
  import { join } from "node:path";
  for (const [file, edit] of [
    ["cards.json", p => { p.title += "（更新）"; }],
    ["markup.json", p => { p.speakerNotes = "ノートだけを書き換えた。"; }],
  ]) {
    const path = join(process.argv[1], file), p = JSON.parse(readFileSync(path, "utf8"));
    edit(p); writeFileSync(path, JSON.stringify(p));
  }
' "$CHECK"
bun packages/cli/src/slides.ts build "$PY_DECK" "$CHECK/deck.json" "${B[@]}" > "$CHECK/result.json"
snapshot > "$CHECK/after.json"

bun --eval '
  import assert from "node:assert/strict";
  import { readFileSync } from "node:fs";
  import { join } from "node:path";
  const read = name => JSON.parse(readFileSync(join(process.argv[1], name), "utf8"));
  const a = read("before.json"), b = read("after.json"), r = read("result.json");
  assert.deepEqual(r.rebuilt, [6]); assert.deepEqual(r.notes_rewritten, [5]);
  assert.equal(a.slides.length, 17); assert.equal(b.slides.length, 17);
  for (let i = 0; i < 17; i++) {
    if (i === 5) assert.notEqual(a.slides[i].id, b.slides[i].id);
    else assert.equal(a.slides[i].id, b.slides[i].id);
    if (i === 4) assert.equal(b.slides[i].notes, "ノートだけを書き換えた。");
    else assert.equal(a.slides[i].notes, b.slides[i].notes);
  }
  assert.ok(a.stamp); assert.equal(a.stamp, a.revision);
  assert.ok(b.stamp); assert.equal(b.stamp, b.revision); assert.notEqual(a.stamp, b.stamp);
  console.log("p6 だけ再作成、p5 だけノート更新、残りの ID・ノート保持、目印更新: OK");
' "$CHECK"

# Python のテスト用ソースにも同じ編集を反映し、更新済みデッキを Python から見る。
cp "$CHECK/cards.json" "$CHECK/markup.json" "$PY_BUILD/"
(cd "$PY_BUILD" && DESK_CONFIG= python3 -I "$S/build_slides.py" plan "$PY_DECK")
```

最後の Python の `plan` は作り直すページなしになる。TS の更新結果は `rebuilt: [6]`・`notes_rewritten: [5]`。更新後の目印は保持する値ではなく、その時点の Drive リビジョンと一致する新しい値になる。前後の記録と編集したソースは `$CHECK` に残る。確認後、デッキとテンプレートはテスト用フォルダからゴミ箱に移す。

### ブラウザー（手で）

```sh
bun packages/cli/src/slides.ts html fixtures/parity/deck.json --out /tmp/view "${B[@]}"   # file:///tmp/view/index.html
bun packages/cli/src/slides.ts live /tmp/parity/deck.json --port 8765 "${B[@]}"           # 写した見本を直して確かめる（ビューアーはスライドショーで開く）
```

書体の欠落は、隔離した `KUMU_HOME` の `cache/fonts` に書体を写して 1 つを壊したファイルに替え、`html` を書き直して見た。

## 結果

### Python と TS

| 確かめたこと | 結果 |
|---|---|
| 組む要求（Google を呼ばない） | 見本の 4,892 件が値で同じ |
| `template navy --from-base` | 形が同じ（ページ 6 枚）、画像の差 0、Drive の名前・説明・プロパティ・目印も同じ |
| `new` で見本を組む | 17 ページの画像の差がすべて 0。形は p3 のページの ID だけが違った（下の「直したこと」1） |
| Python が組んだデッキを TS で `plan` | 直したあとは作り直すページなし（17 ページを残す） |
| Python が組んだデッキを TS で `build`（p6 の見出しと p5 のノートを変える） | p6 だけを作り直し、p5 はノートだけを書き換え、ほかの 15 ページの ID とノートは同じ。目印は次のリビジョンへ進んだ |
| TS が更新したデッキを Python で `plan` | 作り直すページなし |
| テーマの値を 1 つ（GA）替えて `build` | 両方とも、マスターの GA を書き、GA を使う p7 だけを作り直した（358 件）。そのあとの形の差は Google が付けるノートの ID の番号だけ、画像の差は 0 |
| 未解決のコメントで止まる | 同じ文で止まる |
| `new` が batchUpdate で失敗する | 両方とも複製をゴミ箱に移し、仮のファイルを消し、同じ要求の番号（`requests[42].createImage`）のエラーを出す |

### Google の動き

- Drive のリビジョン（`revisions` の最後の ID）は、API の batchUpdate のすぐあとに進んだ。`guard` が画面での修正と取り違えずに使える。
- コメントの追加と削除では、`build` の目印と比べるリビジョンは進まない（コメントを消すと、また組める）。
- 失敗した batchUpdate は 1 件も入らない。既存のデッキへの `build` が失敗しても、ページの ID・ノート・目印は変わらなかった。
- 共同編集のあとで古いリビジョンを条件に送ると、400 `INVALID_ARGUMENT`「The required revision ID '…' does not match the latest revision.」が返る。

### ブラウザー

| 確かめたこと | 結果 |
|---|---|
| `file://` で `index.html` を開く | 17 ページを描き、埋め込んだ書体（Noto Sans JP・Cascadia Mono の 400・700）を読む。コンソールにエラーなし |
| ページ送り | ←→・Home・End で動き、端で止まる。URL の `#p8` で開く・移るとそのページ |
| ノート | N で出し入れ、ページごとの中身（ないページは「（ノートなし）」） |
| 全画面 | F で入り、もう一度 F で出る |
| 書体の欠落 | 読めない書体を使うページ（p8 の等幅）だけに「書体がない: Cascadia Mono:400」と出る。使わないページには出ない |
| 厳しい CSP | 外の画像、インラインの script と style を足すと、どれも CSP が止める |
| `live` | JSON を直すと開いているページが読み直され、同じページに新しい中身が出る。壊れた JSON は 500 でエラーの文を出し、直すと戻る |

## 直したこと

1. **箇条書きの字下げのハッシュ**（`packages/slides-google/src/google/pyjson.ts`）。Python の字下げは `pt(size * 1.3)`・`pt(size / 2)` で必ず float になり、14pt の箇条書き（`7.0`）を JS の数は `7` と書いていた。そのページのハッシュが Python と違い、Python が組んだデッキを TS で組むと、変えていないページを作り直していた。`indentStart`・`indentFirstLine` の `magnitude` を float として書く。`fixtures/` の出力は変わらない（見本に 2 で割り切れる大きさの箇条書きがなかった）。**直す前の TS で組んだデッキは、該当するページを次の `build` で一度だけ作り直す。**
2. **API のエラーの出し方**（`packages/cli/src/slides.ts`）。Google が返したエラーを Bun のスタックトレースつきで出していた。Python と同じく、状態コード・URL・本文だけを出す。

## 残る差と、確かめていないこと

- 上記の実環境の記録のあと、構造比較が本文中の ID らしい文字列や要素のタイトルまで消していた問題を修正した。修正はオフラインの回帰テストで確認し、Google 上のデッキの比較は再実行していない。画像の比較方法は変えていない。
- Python と TS を Google で比べたテーマは navy だけ。white・blue は `fixtures/python/` の値での一致だけ（手元と Google の比較は white・blue も見た。[compare.md](compare.md)）。
- 手元の SVG と Google の画像の差は、この確認では測っていない。#5 の compare で測った（[compare.md](compare.md)）。詰めるのは #6。
- `build` は deck.json のテーマの名前の切り替えを受け付けず、`new` で作り直すよう案内する（Python と同じ）。
- テーマのファイルがないデッキ（ほかの人のテーマ）は、#11 から Python と同じくデッキが持つ値で組み、マスターは書き換えない。疑似 API のテスト（`compat.test.ts`）だけで確かめた。
- 「組み終えたあと、目印を書く前の共同編集」で止まる場面（`組んでいる間に共同編集されたため…`）は、疑似 API のテストだけで確かめた。
- 画面での修正は API の batchUpdate で代用した。人がブラウザーで直したときの Drive のリビジョンの進み方は見ていない。

## カードの帯の追加確認（2026-12-04）

My Drive に保存済み参照デッキの複製を作り、既存 20 ページを保持して `card_edges.json` を 21 ページ目に追加した（116 要求）。左・上の帯、帯の色、番号つき、濃い地、項目の間隔指定を目視と構造で確認した。帯とカードの位置・大きさに構造差はなく、残る構造差は Google のページ番号 placeholder。small・medium・large の全ページの参照を再取得したが、既存 20 ページの画像は変わらなかった。新しいページの画素差は順に 3.53%・1.23%・0.17%。

白紙テンプレートからの全ページ再作成は外部画像の転送でタイムアウトし、失敗した複製は CLI がゴミ箱へ移した。上の確認では既存参照デッキの複製への差分更新を使った。
