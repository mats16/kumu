# インライン強調記法の見直し（計画）

スライドとドキュメントのインライン強調記法 `***…***` をやめ、HTML 標準の `<mark>…</mark>` に替える。あわせて、未閉じタグ・未対応の HTML 装飾タグを黙って素通しせず止める検証を入れ、slides と docs の間のエスケープと説明のズレを揃える。

## 1. なぜ `***…***` をやめて `<mark>…</mark>` にするか

**結論: `***…***` を `<mark>…</mark>` に替える。正式リリース前なので、旧記法の解釈・検出・移行案内は実装しない。**

- **CommonMark の意味を乗っ取っている。** CommonMark / GFM では `***text***` は「太字＋斜体」であり、色を変えない。GitHub・VS Code などのプレビューや AI エージェントの事前学習と意味が食い違う（`docs/agent-first.md` の *Match what agents already assume* に反する）。
- **`**…**` と記号が衝突して破損する。** 同じ `*` を 2 個（太字）と 3 個（強調）で使い分けているため、`**太字と***赤***の混在**` のように隣接・入れ子になると、現在の正規表現パーサは `[["太字と", {bold: true}], "*赤", ["*の混在", {bold: true}]]` と壊れて解釈する。
- **「赤字」ではなく「地の色に合った強調」である。** slides（`spec/elements/text.ts`, `table.ts`）では背景色に応じて `ACCENT_TEXT` / `INVERSE_ACCENT` / `ON_ACCENT` / `MUTED` が自動で選ばれ、`blue` テーマではオレンジになる。色名（`red`）ではなく役割を表す記法のほうが実態に合う。
- **`<mark>…</mark>` が最も既存と噛み合う。**
  - HTML5 標準の「注目・強調箇所」要素であり、CommonMark / GFM でもインライン HTML として有効。プレビューでも強調表示される。
  - すでに採用している `<br>` と同じ最小限のインライン HTML 枠に収まる。
  - 属性が不要なため、JSON 文字列内で `\"` エスケープが要らない。
  - リポジトリ内の実コンテンツ 140 ファイルを走査した結果、既存テキストとの衝突は 0 件だった（比較した `==…==` は `pipx install kumu==<version>` 等に 2 件誤爆、`{accent:…}` 系は docs 既存の `{widths: …}` と 8 件衝突）。
  - 開始・終了タグが明示的なため、`**<mark>…</mark>**`・`<mark>[名前](URL)</mark>`・`<mark>{32:48}</mark>` の入れ子が安全に解ける。
- **失うもの:**
  - 文字数が増える（`***要らない***` 10 文字 → `<mark>要らない</mark>` 17 文字）。
  - HTML 既定の「黄色い蛍光ペン背景」を連想する人がいる。スキルとスキーマ説明に「背景塗りではなく、地の色に合った強調色＋太字になる」と効果を明記して防ぐ。
  - `<mark>` という語が、このリポジトリの「印」（list の `markColor`、consts.ts の `MARK*`）と重なる。`docs/agent-first.md` の「一語一義」に照らし、スキルに「`<mark>` は強調の記法、`markColor` は list の印の色で別物」と 1 行明記する。

### 見送った案

- `==…==`: 技術文書・コード外の比較式やパッケージ版指定（`kumu==1.0`）と誤爆する。
- `[text]{.accent}`（Pandoc Bracketed Spans）: リンクとの入れ子 `[[text](URL)]{.accent}` が書きにくく、`.red` や `{color=ACCENT}` のような構文揺れを誘いやすい。また将来属性が増えると、`backgroundColor` から文字色を決める制約の裏口になりうる。
- `<span class="accent">` / `<span style="…">`: JSON 文字列内で `\"` エスケープが必須になる。
- `<accent>…</accent>`: 非標準タグのため GFM プレビューでサニタイズされて消え、`<mark>` と同じ記述量のまま標準互換だけ失う。
- `{accent:text}`: 独自記法を増やすうえ、docs 既存の `{widths: …}` と構文がぶつかる。

## 2. 新しい書き方と構文規則

### 2.1 `<mark>…</mark>` の意味と入れ子

- `<mark>文字</mark>` は、地の色に合った強調色＋太字になる（slides は `emph`、docs はテーマの `ACCENT_TEXT`）。
- 入れ子:
  - slides: `<mark>` の中に `**太字**`、`{32:文字}`、`[名前](URL)`、`[名前](#p12)`、`` `コード` ``、`<br>` を入れられる。外側から `<mark>` を包む形（`**<mark>…</mark>**`、`{32:<mark>48</mark>}`）も動く。
  - docs: `<mark>` の中に `[文字](URL)`、`` `コード` ``、`**太字**` を入れられる。
  - `<mark>` の中に `<mark>` を重ねる書き方、空の `<mark></mark>`、属性つきの `<mark class="…">`、改行をまたぐ `<mark>` はエラーで止める（slides の `\n` は段落区切りなので段落をまたげない。`<br>` は可）。

### 2.2 エスケープの統一

- slides（`packages/slides-core/src/spec/md.ts`）と docs（`packages/docs-core/src/doc.ts`）のエスケープ集合を揃える。
- docs 側のエスケープ集合 `\\([\\*`[\]])` に `<`・`>` を足し、`\<mark>` のようにタグを文字そのまま出せるようにする。slides 側も `\>` を足して対称にする。
- **docs の `\<br>` の扱い:** docs ではインライン記法を読む前に `packages/docs-core/src/md.ts`（33・40・138 行目）が `<br>` を `\v` に置き換えているため、docs では `\<br>` のエスケープは効かない（変えるなら置き換えの手前でエスケープを見る必要がある）。今回は `md.ts` の `<br>` 置換は触らず、docs のスキル例は `\<mark>` だけを示す。

### 2.3 記法を禁じる欄

- `stat`（`packages/slides-core/src/spec/elements/stat.ts`）の禁止チェック（`MD1`）とエラーメッセージの案内を `<mark>` に合わせる。
- `badges`（`packages/slides-core/src/spec/files.ts`）の記法禁止チェックは `specPlain(specMd(...)) !== text` を見ているため、`specMd` の更新で自動的に `<mark>` も弾かれる。
- **記法を読まない見出し・本文系の欄（`title`・`kicker`・`lead`・`subtitle`・`takeaway`・`card.title`・`list.items[].title`）:** HTML の形にするとエージェントが見出しにも `<mark>` を書きやすくなり、素通しすると生タグが画面に出る。これらの欄に `<mark>`・`</mark>` が含まれていれば「この欄では記法は使えない」と `KumuError` で止める（`code`・`speakerNotes`・`authorNotes` は対象外）。
- `card` の `itemPitch` 付き項目の本文と、`gantt` の列名・行名・補足・節目のラベルも平文なので、同じ検証で強調タグを止める。ガントのバーの本文は `specMd` を通し、強調を使える。

## 3. 不正タグを黙って通さない

`<br>` に加えて `<mark>` が入ると、AI エージェントが「インライン HTML が書ける」と類推して `<span>`・`<b>`・`<strong>`・`<em>`・`<font>` などを書きやすくなる。`docs/agent-first.md` の *Unknown input stops; it is never dropped silently* に従い、コードスパンとエスケープの外にある次の入力を `KumuError` で止める。

### 検知する対象

| 検知するパターン | 検知箇所 | エラーメッセージで案内すること |
|---|---|---|
| 記法に当たらず残った `<mark>`・`</mark>`・`<mark …>`（閉じ忘れ・余分なタグ・空の `<mark></mark>`・入れ子・改行またぎ・属性つき） | 未マッチ断片 | `<mark>…</mark>` の閉じ忘れ・余分なタグ・属性不可などを指摘 |
| 文字装飾・構造用の未対応 HTML タグ（下記リストの開始・終了タグ、および `<br/>`・`<br />`） | 未マッチ断片 | 使えないタグ名を示し、kumu の記法（`**太字**`・`<mark>強調</mark>`・`[名前](URL)`・`<br>`）へ誘導 |

- **止める HTML タグは、文字の装飾・構造に使うタグに限定する:**
  `span`, `b`, `strong`, `i`, `em`, `u`, `s`, `del`, `ins`, `font`, `sup`, `sub`, `small`, `big`, `code`, `kbd`, `a`, `p`, `div`（大小文字を区別せず、タグ名の直後が `>`・空白・`/` の開始・終了タグ）と、`<br/>`・`<br />`。
- **英単語に見える要素名は止めない。** CLI の説明では `kumu new <folder> <title>` のような小文字のプレースホルダが本文に出る。`<title>`・`<label>`・`<source>`・`<data>`・`<time>`・`<output>`・`<URL>`・`<Drive のフォルダ>`・`a < b` などは HTML 要素名であっても止めない。

### 実装方針

- **残存タグ・未対応 HTML 装飾タグ:** `specMd` と `runs` のループには、記法に当たらなかった生テキスト断片を足す箇所（`add(s.slice(i, m.index))` と末尾の `add(s.slice(i))`）がすでにある。この時点ではコードスパン（`` `…` ``）・エスケープ（`\<`, `\*`）・正当な `<mark>…</mark>`・`<br>` はすでにループで消費されて別分岐を通っているため、未マッチ断片を足す直前に正規表現を 1 つかけるだけで、未閉じ／余分／空／入れ子／改行またぎ／属性つきの `<mark>` と未対応 HTML 装飾タグ・`<br/>` をまとめて検知できる（コードスパン除外の別処理や `@kumu/core` への共通化は不要）。
- `<mark>` の閉じタグを探すときは、コードスパンとエスケープを 1 単位で読む。その外の最初の `</mark>` で閉じるため、コード内やエスケープされた閉じタグは文字として扱える。`<mark>a<mark>b</mark>c</mark>` のような入れ子は、内側または外側の未マッチ断片にタグが残り、同じチェックで止まる。

### `loc` の受け渡し漏れを直す

`specMd` に検証を入れると、`loc` を渡していない呼び出し元から止まったときに場所を示せなくなる。次の 4 か所に `loc` を渡す（`flow.ts:94` は 87 行目で既に `parts` を作っているので `specPlain(parts)` を使えば再呼び出し自体が不要になる）。

- `packages/slides-core/src/spec/elements/list.ts:26`（`l` を渡す）
- `packages/slides-core/src/spec/page.ts:235`（`fixedW` 内で `this.whereOf(e, "")` 等から `loc` を渡す）
- `packages/slides-core/src/spec/elements/container.ts:100`（`l` を渡す）
- `packages/slides-core/src/spec/elements/flow.ts:94`（87 行目の `parts` を使う）

## 4. slides と docs の間で揃えるもの

- **正規化出力（`packages/docs-core/src/format.ts`）:** `render()` は `st.red`（強調）を `<mark>${t}</mark>` で出力する。`check.test.ts` の期待値も揃える。
- **「赤の太字」呼びの整理:**
  - スキル・テーマ説明・エラーメッセージでは、「赤の太字（`red bold`）」を「強調の色の太字（`accent bold` / 地の色に合った強調色＋太字）」に揃える（`skills/kumu-docs/references/doc-json.md`, `themes.md`, `packages/docs-core/src/theme.ts` のコメント・役割説明）。
  - **`RunStyle.red` と `theme.red` は今回は改名しない。** docs のテーマ内部名（`head`・`sub` など）はもともと役割名と一致しておらず、`red` だけ改名しても揃わないため。ユーザーから見える `doc.json` のキーはすでに `ACCENT_TEXT` であり、`fixtures/docs/expected/*.json` の不要な差分も避けられる。

## 5. 今回しないこと（今後の判断ポイント）

- **slides の `{32:文字}`（インライン文字サイズ記法）の廃止:**
  - `docs/architecture/` の実スライドで使用 0 件、`fixtures/samples/` 等もほぼ要素全体への適用（`fontSize` + `bold` で代替可）だが、廃止すると `fixtures/parity/markup.json`・`metrics.json` の参照画像（Google 比較用）に影響し、既存デッキの互換も切れる。今回の PR では残し、必要なら別 PR で判断する。
- **slides の `` `code` `` の等幅化:**
  - 現状 `packages/slides-core/src/spec/md.ts` はバッククォートを外して地のフォントのまま出す（docs は等幅）。等幅に変えると既存スライドの描画とページハッシュが変わるため、今回の PR では挙動を変えない。
- **docs の `\<br>` エスケープ対応（`md.ts` の `<br>` 置換順序変更）:**
  - 2.2 節のとおり今回は触らない。
- **docs のブロック記法（`{widths: …}` vs `{width=…}`、`\newpage`）:**
  - パーサ側はすでに `:` と `=` の両方を受理している。インライン記法とは独立のため今回触らない。

## 6. 影響と変更対象ファイル

### ページハッシュ・Google 出力への影響

- **Slides のページハッシュ（`fixtures/slides/parity.json`）は変わらない。** `<mark>…</mark>` を使ったサンプルから生成される `Parts`・`SceneDeck`・Google Slides API リクエストは同一になるため。
- **Google Docs への出力リクエストと `fixtures/docs/expected/*.json` も変わらない。** 変わるのは `format.ts` の比較用文字列表現（`check.ts` の `canonDoc` / `canonJson`）のみ。

### 変更対象

1. **パーサと検証**
   - `packages/slides-core/src/spec/md.ts`: `MD` と `specMd` に `<mark>…</mark>` と `\>` エスケープを追加。未マッチ断片で不正 `<mark>`・未対応 HTML 装飾タグ・`<br/>` を `KumuError` で止める。
   - `packages/slides-core/src/spec/elements/list.ts`, `page.ts`, `container.ts`, `flow.ts`: 3 節の 4 か所で `loc` を渡す（`flow.ts:94` は `parts` 再利用）。
   - `packages/slides-core/src/spec/files.ts`・`elements/card.ts`・`elements/list.ts`: 記法を読まない見出し・本文系の欄（`title`・`kicker`・`lead`・`subtitle`・`takeaway`・`card.title`・`list.items[].title`）の `<mark>` の禁止チェック。
   - `packages/docs-core/src/doc.ts`: `INLINE` と `runs` に `<mark>…</mark>` と `\<` `\>` エスケープを追加。未マッチ断片で同じ残存タグ・未対応 HTML 装飾タグの検証を行う。
   - `packages/docs-core/src/format.ts`: `render()` の出力を `<mark>…</mark>` に変更。
2. **エラーメッセージ・スキーマ説明・テーマ説明**
   - `packages/slides-core/src/spec/page.ts`（`backgroundColor` + `color` エラーの案内文）
   - `packages/slides-core/src/spec/elements/table.ts`（セルの `color` エラーの案内文）
   - `packages/slides-core/src/spec/elements/stat.ts`（記法禁止エラーの案内文）
   - `packages/slides-core/src/spec/schema.ts`（`MD`・`markup` 型の説明）
   - `packages/docs-core/src/theme.ts`（`ACCENT_TEXT` の説明とコメント）
3. **テスト**
   - `packages/slides-google/test/spec.test.ts`: `<mark>` の基本・ネスト（`**<mark>…</mark>**`, `<mark>[a](u)</mark>`, `<mark>{32:48}</mark>`, `<mark>a<br>b</mark>`）・エスケープ（`\<mark>`）・コードスパン内（`` `<mark>` ``）・エラー系（未閉じ `<mark>`、余分な `</mark>`、空 `<mark></mark>`、入れ子 `<mark>a<mark>b</mark>c</mark>`、属性つき `<mark class="a">`、未対応 HTML 装飾タグ `<span>` / `<b>` / `<em>` / `<sup>` / `<br/>`、`title` 等の記法禁止欄、およびプレースホルダ `<title>` / `<URL>` / `a < b` が通ること）を追加。
   - `packages/docs-core/test/`・`packages/docs-google/test/build.test.ts`・`packages/docs-google/test/check.test.ts`: 同等の `<mark>` テストを追加。
   - `packages/slides-google/test/scene-ir.test.ts`: 強調の入力に `<mark>強調</mark>` を使う。
4. **サンプル・fixtures・アーキテクチャデッキ**
   - `fixtures/samples/text.json`, `fixtures/samples/table_merge.json`
   - `fixtures/parity/markup.json`, `fixtures/parity/table_grid.json`
   - `fixtures/docs/samples/basic-body.md`, `fixtures/docs/samples/themed-body.md`
   - `docs/architecture/07-components.json`, `docs/architecture/29-breaks.json`, `docs/architecture/35-cc-where.json`
   - 自動再生成: `KUMU_WRITE_FIXTURES=1 bun test` で `fixtures/slides/schema.json`, `fixtures/spec/cases.json`, `fixtures/spec/misc.json` を更新。
5. **スキル・リリースノート**
   - `skills/kumu-slides/references/authoring.md`, `components.md`, `visual-review.md`（`<mark>` は強調記法、`markColor` は list の印の色で別物と 1 行明記）
   - `skills/kumu-slides/examples/gallery/text.json`, `table_merge.json`（変更後に `bun packages/slides-google/tools/gen_skill_gallery.ts` を再実行）
   - `skills/kumu-docs/references/doc-json.md`, `themes.md`（docs のエスケープ例は `\<mark>` のみ）
   - `skills/kumu-docs/examples/doc-body.md`
   - `docs/release.md`（インライン強調の仕様を 1 行追記）

## 7. 確認

1. `KUMU_WRITE_FIXTURES=1 bun test` で期待値を更新したあと、`bun test` が全件通る。
2. `git diff fixtures/slides/parity.json` および `git diff fixtures/docs/expected/` が空であることを確認する。
3. `bunx tsc --noEmit -p .` が通る。
4. `bun packages/slides-google/tools/gen_skill_gallery.ts` の差分に意図しない描画変化がないことを確認する。
5. （任意・推奨）`docs/agent-first.md` の Checking に従い、更新後のスキル表だけを渡したフレッシュなセッションでスライド・ドキュメントを数回生成させ、`<mark>` の誤記や未対応 HTML タグ混入が出ないか（出た場合もエラー案内で 1 回で直せるか）を確かめる。
