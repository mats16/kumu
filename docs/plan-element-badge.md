# 要素の角・辺のバッジ（計画）

`card` や `image` などの矩形部品の角や辺に、短い札（`推奨`・`NEW`・`改善後`・`Beta` など）を貼る記述 `badge` を足す計画。

## 1. 背景と設計判断

[issue #129](https://github.com/mats16/kumu/issues/129) で検討した項目のうち、AI Agent が宣言的 JSON を直接書く観点で以下を整理した。

- **2（汎用レイアウト制約・自動配置）・4（Named Regions 汎用化）は見送る。** 既存の `row` / `stack` / `grid` と `pageLayouts` / `areas`・Composer で十分であり、自動配置や別記法を増やすとパターンが重複し、Agent の思考がレイアウト微調整に分散する。
- **3（ID を使った相対配置・アンカー）は汎用化しない。** 一方で、実務で頻出する「カードや画像の角・辺にバッジを貼る」用途だけは、対象部品の単一キー `badge` として最小の形で取り込む。

### なぜ「ID 参照で別要素を貼る（`arrow` 方式）」ではなく「単一キー」にするか

- **所有関係が JSON 構造と一致する。** `arrow` や `spotlight` は複数要素を結ぶ・またぐため ID 参照が必要だが、要素のバッジは 1 部品の付属品である。
- **配置先を問わない。** `row` / `grid` / `stack` / `frame` のどこに置かれた部品でも同じ 1 キーで書ける（`row` や `grid` の子に別要素として `tag` を差し込む例外ルールが要らない）。
- **編集で壊れない。** 部品の移動・削除・並べ替えをしても、バッジが孤児にならない。
- **最小限の語彙で済む。** 位置は本体の自動配置、輪郭は親要素の輪郭に追従させ、色も親の枠線色に連動させることで、`badge` は `text` と `backgroundColor` だけの極小スキーマにできる（カスタム Composer での配色統一もそのまま効く）。

## 2. 書き方

普段 Agent が書く最小形（文字列ショートハンド）と、色だけを指定するオブジェクト形の両方を受ける。`position` や `shape` は持たせない。

```jsonc
// 最小形（枠線色連動・親の輪郭に追従・上部右寄り起点の自動配置）
{ "type": "card", "title": "自動スケーリング", "text": "負荷に応じて増減する", "badge": "推奨" }
{ "type": "card", "borderColor": "ACCENT", "title": "推奨案", "text": "...", "badge": "推奨" }

// 色を指定する形
{ "type": "image", "src": "img/after.png", "badge": { "text": "改善後", "backgroundColor": "ACCENT" } }
```

### キーの仕様

| キー | 必須 | 型・値 | 説明 |
|---|---|---|---|
| `badge` | 任意 | `string` または `object` | 文字列なら `{"text": <文字列>}` と同義 |
| `badge.text` | 必須 | `string`（記法なしの 1 行） | 札の文字。空文字・改行・強調記法（`**`・`<mark>`・リンク等）は不可 |
| `badge.backgroundColor` | 任意 | `color`（役割名） | 札の地の色。省略時は親要素の枠線色に合わせる（3 節）。文字の色（`color`）は書かせない |

- キー名を **`badge`（単数）** にする理由（[agent-first.md](agent-first.md) の「1 語 1 義」）：
  - `page.badges` の 1 要素（`{"text", "backgroundColor"?}`）と語彙・キー構成・色ルールが完全一致し、Agent が新たに覚えるサブキーがない。
  - `tag`（独立部品）、`label`（矢印や基準線の注記）と衝突しない。
  - 単数に絞ることで `"badge": "推奨"` のショートハンドが書け、複数配置時の重なり規則も増えずに済む。
- 大きさ（文字サイズ・高さ・内側余白）は固定で書かせない（`page.badges` と同じ `BADGE_PT = 10` pt 太字、`BADGE_H = 0.26` in、幅は `badgeW(text, metrics)`）。

### 対象コンポーネント

- **初期対象（必須）:** `card`・`image`
- **同じ矩形枠の兄弟部品（推奨初期値: 初期は対象外、9 節）:** `stat`・`box`・`code`
- **対象外:** 枠を持たない `text`、`tag`、`num`、`icon`、`list`、`arrow`、コンテナ（`row`・`stack`・`grid`・`frame`）、`flow`・`bars`・`gantt`・`table`。
- **配置場所:** `body` のほか、`areas`（`image-left` / `image-right` の `areas.image` やテーマの既定 `content`）内の対象部品にも同じ記法で書ける（ページ右上の `badges`・フッターとの干渉も 6 節の通り判定する）。

## 3. 色の決め方

基本色は**親要素の枠線の色**に合わせ、必要に応じて `badge.backgroundColor` で上書きできる。文字の色は常に地の色から自動で決め、`color` キーは持たせない（[plan-page-badges.md](plan-page-badges.md) の 2.1 節と同じ方針）。

### `badge.backgroundColor` の決定優先順位

1. **`badge.backgroundColor` が指定されている場合**（Agent の明示、またはカスタム Composer による補完・上書き）: その色を使う。
2. **省略されており、親要素に実効の枠線色がある場合**: その枠線色を使う。
   - 親要素に `borderColor` が明示されていれば、その役割色（例: `borderColor: "ACCENT"` → バッジも `ACCENT`、`borderColor: "INVERSE"` → `INVERSE`）。
   - `card` で `borderColor` 省略・`backgroundColor` が `"CARD"`（既定）の場合: 既定枠線の `RULE`（例: `navy` テーマで `#DCE0E2`）を使う。`TEXT`（`#303F47`）とのコントラスト比は約 8.2:1（`navy` テーマ）で文字可読性は満たすが、`CARD`（`#FFFFFF`）との差は約 1.3:1 と小さく、視覚的には控えめなラベルになる（強調したい場合は `borderColor: "ACCENT"` や `badge.backgroundColor` を書く想定）。
   - **同化回避:** 実効枠線色が親要素の地の色に溶ける場合（例: `backgroundColor: "INVERSE"` かつ `borderColor: "INVERSE"`、`ACCENT` 地に `borderColor: "ACCENT"` 等）は優先順位 3 のフォールバックへ回す。判定基準は **(a) 同一役割名（または解決後 hex 一致）のみ**（既定カードは `RULE` 塗りを維持）とするか、**(b) 色の差（例: 非文字コントラスト 3:1 未満）で判定**（既定カードも `INVERSE` 塗りへ回す）とするかを、9-2 の試作と合わせて決める。
3. **省略されており、親要素に枠線がない（または 2 の同化回避に該当する）場合**（現在の `image`、`backgroundColor: "PANEL"` や `"INVERSE"` で `borderColor` なしの `card` 等）:
   - 親要素の地が濃い色（`ON_FILL` に含まれる `INVERSE`・`INVERSE_BLOCK`・`ACCENT`・`STAGE_OSS`）なら `PANEL`（濃い地に同化するのを防ぐ。ただし案 B・案 C で辺にまたぐ場合は、外に出た半分が明るいページの地 `BACKGROUND` 上で淡くなるため、親の地とページの地の両方と区別できる色を選ぶか 9-1 の試作で確認する）。
   - それ以外（`image`、淡い地の部品）なら `INVERSE`（白背景や明るい画像の上で視認性を確保。暗い写真では沈み得るため、その場合は `badge.backgroundColor` で明示する）。

### `page.badges` との違い（1 語 1 義の確認）

- ページの `badges` は `backgroundColor` 省略時に「枠線だけの透明札（文字 `TEXT`・枠 `RULE`）」になるが、要素の `badge` は画像や枠線の上に重ねる前提のため「親の枠線色の塗り札」を既定とする。
- 同じ `badge` の語彙で省略時の振る舞いが異なるため、スキーマの説明（`SPEC_UNIT`）と skill（`components.md`）にこの違いを明記する。もし `CARD` 地＋`RULE` 塗りの見た目が弱すぎる場合は、省略時を「親の枠線色の枠線札（白地または透明）」に揃える案（`image` のみ塗り等）も 9-2 の比較対象とする。

### 文字色の自動決定

- `onGround(fill)[0]` を候補とし、解決した背景色とのコントラスト比が 4.5:1 以上ならそのまま、未満か `ACCENT` の地なら番号の丸と共有の `markInk`（`theme.ts`。`ACCENT` は `ON_ACCENT`＝白、ほかは pt に応じて `numInk`）で選ぶ。ページの `badges` も同じ `badgeInk` を使う。lint の `layout/contrast` は `ACCENT` の地の太字を 3:1 で見る（番号の丸と札が描く組）。
- 縁（枠線、なければ塗り）と塗りが同じ色のカードでは、札を縁の色の枠線札（塗り `CARD`）にして、枠との一体感を保ちつつ塗りと分ける。
- 札は右の角から 0.2 in 内側に置き、枠線の角の丸みを隠さない。

### `image` の枠線について

現行の `image`（`packages/slides-core/src/spec/schema.ts`）には `borderColor` がない。今回の PR では `badge` に集中し、`image` への枠線追加は別 PR とする（9-3）。将来 `image` に任意の `borderColor` を足したときは、追加ロジックなしでそのまま枠線色に連動する。

## 4. 輪郭・置き場所・描き方

### 輪郭は親要素の `shape` を継承（持たない要素は Composer の `card` 既定輪郭）

バッジ固有の `shape` キーは持たせず、次の単純な 2 段ルールで輪郭を決める。

- **`shape` を持つ親要素（`card` 等）:** 親要素の実効 `shape` をそのまま継承する（既定 `round-rectangle`、`accentBar` 付き・明示・Composer 展開による `rectangle`、`pill`）。
- **`shape` を持たない親要素（`image` 等）:** そのデッキで有効な Composer における `card` の既定輪郭を使う。
  - `default` composer → `round-rectangle`（テーマの `cornerRadius`）。
  - `sharp` composer → `rectangle`。
  - カスタム composer → その composer が `card` に補う既定の `shape`（未指定なら `round-rectangle`）。
  - 取得方法: 1 回のコンパイルで 1 回だけ、正当な最小要素 `{ type: "card" }`（`SPEC_EL.card` は必須キーなし）を `chapter: null`・`warn` 無視のコンテキストで Composer に通し、結果を `SpecEnv` に持たせる（モジュールグローバルに置かない）。
    - `card` の `expand` がない場合や、戻り値が `type: "card"` でない場合・`shape` が未指定または許可値（`BOX_SHAPES`）以外の場合は正常系として `"round-rectangle"` を使う。
    - `card.expand` が例外を投げた場合は黙って握りつぶさず、Composer 名を添えた `KumuError` で止めて不具合を露出させる。
    - 限界: Composer が `ctx.chapter` や `backgroundColor` 等に応じて `card` の形を変える場合、得られるのは空の `{ type: "card" }` に対する既定値となる（実装時に `// shortcut:` コメントで明記する）。
    - これにより、`sharp` を含むどの Composer でも追加の専用コードなしで `card` と `image` のバッジ輪郭がデッキ全体で揃う。

### 責務の分担

1. **Agent:** 最小限の `badge`（文字列または `{text, backgroundColor?}`）を書く。
2. **Composer (`expand`):** 親要素の `shape` を変えればバッジの輪郭も自動で揃う（`sharp` composer に追加コードは不要）。カスタム Composer がデッキ固有の配色ルールとして `badge.backgroundColor` を設定・上書きすることは意図した仕様として許可する（優先順位は Composer が返した値が最終値、ただし組み込みの慣例としては Agent の明示値を尊重し未指定の補完を基本とする）。
3. **本体レイアウト層 (`SpecPage`):** 親要素の最終矩形 `(x, y, w, h)`・実効輪郭・実効枠線色を記録し、全要素の配置完了後の後段パスで **`badge` 解決を先、`connectArrows` を後に**実行する（これにより矢印のラベルや番号の丸が既存の回避処理で要素のバッジを自動的に避けられる）。他要素・ページ装飾との干渉と縦並びの横位置揃えを含めて色・位置を決定し、描画命令へ反映する。

### 自動配置調整（`position` なし）

`spotlight.text` の自動回避と同じく、本体が決定論的に干渉しない場所を選ぶ。向きは常に水平（横書き）。横幅の広いカードで少しずらせば済む場面に無理な大移動をさせないよう、上部・下部の各帯で**右端から左方向への最小水平スライド**を行う。

親要素内のバッジ左端の有効範囲を `[minX, maxX]`（`maxX` は右端寄せ、`minX` は左端寄せ）とし、次の手順で位置を決める。

1. **上部（右端 `maxX` 起点）で水平スライド探索する。**
   - 上部帯 `[yTop, yTop + BADGE_H]` と縦方向に重なる障害物の横区間を集める（安全余白 `pad` を含む）。
   - **障害物の測り方:** 内側配置で `card` 内の文字を障害物にする場合、文字枠そのものはカード内幅いっぱい（`scene-builder.ts` の `w - 2 * px`）を占めるため枠ではなく、**各行の実際の文字の占有幅**（`measure.ts` の `firstPt` や `textEnvelope` の見積もり）と印（`icon` / `num` / `image`）の矩形を使う。
   - `bx = maxX` から始め、`[bx, bx + bw]` に重なる障害物があれば、その障害物の左端手前（`ox0 - pad - bw`）へ詰める処理を、重なりがなくなるか `bx < minX` になるまで繰り返す。
   - `bx >= minX`（かつ `frame`・ページ境界内）で収まれば、その位置を採用する。
2. **上部で収まらない場合、下部（`yBottom`）で同じ水平スライド探索を行う。**
   - 同じく右端 `maxX` から左方向へ最小移動で非干渉位置を探す。
3. **上下とも収まらない場合**は第 1 候補（右上 `maxX, yTop`）に置き、`json/build` 警告を出す（6 節）。

- **縦並びの横位置揃え:** 同じ親コンテナ直下（`body`・`stack`・`grid` の同一列）で `x` と `w` の差が `0.01 in` 以内に収まる兄弟要素に複数 `badge` がある場合、同じ帯（上部どうし・下部どうし）のグループ内でバッジの右端ライン（`bx + bw`）を最も左へ寄った値に 1 回だけ揃える（揃えた結果、別の障害物とぶつかる要素があれば警告する）。横並び（`row`）は要素ごとに独立して決める。
- **後段パスが必要な範囲:** 内側配置かつ単体配置だけなら `place` 時点で位置が決まるが、辺またぎ時の外部要素衝突と縦並びの右端揃えを統一して扱うため、全要素配置後の後段パスで位置を確定する。
- **なぜ右端起点の最小スライドか:** `card` の左上には印（`icon` / `num` / `image`）や左揃え見出しが来るため右上が最も空きやすく、ページの `badges` とも視線が揃う。少しだけ干渉する場面でも最小の移動で収まり、アルゴリズムも 1 次元の区間解決だけで決定論的に実装できる。
- 注: `image` は画像内部の被写体位置を判定できないため、自動配置の干渉対象は他要素・境界のみとなり、通常は第 1 候補（右上）に決まる。

### 枠への貼り方（内側密着 vs 辺またぎ vs ハイブリッド）

数値オフセットや貼り方の切替キーは JSON に持たせず、配置ルールを本体で 1 つに固定する。候補は次の 3 案。

| 案 | 座標の決め方 | 長所 | 短所 |
|---|---|---|---|
| **案 A: 内側角・辺に密着（flush / 小余白）** | バッジ矩形を親の `(x, y, w, h)` の内側に収める | 外枠からはみ出さない。`row`・`grid`・`stack` の外枠・`gap`・ページ境界・`tangles()` を壊さない | `card` の見出しが長いと上部の角・辺が塞がりやすく、下部へ移動する頻度が増える |
| **案 B: 辺にまたぐ（straddle）** | 上部／下部とも、バッジの縦中央を親の上辺／下辺に揃える | `card` の見出しや `image` の中身とほぼ被らない。「おすすめカード」等の一般的な見た目と合う | 親の外へ `BADGE_H / 2`（0.13 in）はみ出すため、上段要素（既定 `gap` は 0.2 in）や `frame` 上端・ページ境界との干渉ケアが必要 |
| **案 C: 角は内側、辺（スライド先）はまたぐ（ハイブリッド）** | 右上など角に収まるときは内側密着、辺上へずらす場合は辺にまたぐ | 角に収まる通常ケースでは外枠を壊さず、上辺へずらしても見出しとぶつかりにくい | 位置によって枠からのはみ出し有無が変わるため、規則がやや 2 通りになる |

### 描画・グループ化と他機能との整合

- **描画命令:** 既存の `text`（塗り箱＋中央揃え太字 10pt、`fit: false`）で描く。`page.badges`（`scene-builder.ts` の `addBadges`）と同じ仕組みなので、Google Slides の新規属性は不要であり、`scene-svg.ts` / `encode.ts` / `local.ts` の変更も最小（または不要）で済む。
- **親要素のグループと描画順の維持:** `SpecPage.emit` は `DrawCall[]`（`this.out`）を溜めてから `SceneBuilder` を実行する構造になっている（`spec/page.ts`）。後段パスで位置を確定したあと、次のように反映して「親の直後（前面）に描く」ことと「グループ化」を両立させる。
  - **印なし `card`:** `this.out` 上の該当 `card` 呼び出し（`CardOptions`）に解決済みバッジ情報を渡し、`SceneBuilder.card()` 内の `groupSince(sid, m, "card")` の直前にバッジを描画する。これにより、Google Slides でカードを動かしてもバッジが一緒に付いてくる。
  - **印あり・濃い地 `card`（`marked()` が個別 `emit` する経路）および `image`:** `this.out` 上で親要素の描画呼び出しの直後にバッジの `DrawCall` を挿入する（これにより描画順と `spotlight` の覆い下への収まりが保たれる）。Google Slides でのドラッグ追従まで揃えたい場合は `image`＋`badge` を `groupSince` でまとめることも可能。
- **`card` の `accentBar` との兼ね合い:** 同じ辺に `accentBar` と `badge` がある場合、バッジを前面に描く。
- **`id` / `arrow` / `spotlight`:** 親要素が `id` を持つとき、`sp.ids` に登録する矩形は親要素本体の `(x, y, w, h)` のままとする（矢印の接続点や `spotlight` の基準がバッジでずれないようにする）。`spotlight` で親要素を `focus` したときは親要素と同じ領域にバッジも含まれ、かつ `SceneBuilder.text` で描くためバッジの文字枠は自動で `textBounds` に入り、`spotlight.text` の回避対象になる。

## 5. Composer との連携

- `default` composer: 変更なし（`card`・`image` とも既定のバッジ輪郭は `round-rectangle`）。
- `sharp` composer（`packages/slides-core/src/composers/sharp.ts`）: `card` の既定 `shape` を `"rectangle"` に展開するため、`card` と `image` のどちらの `badge` も自動で四角に揃う。`sharp.ts` 自体の変更は不要。
- カスタム composer: `components.card.expand` 等で `e.badge` を読み、デッキ固有の配色（`backgroundColor` の補完・上書き）を設定できる（意図した拡張ポイントとして許可する）。
  - **優先順位:** `expand` が返した値が本体へ渡る最終値となる。
  - **慣例:** `sharp` の `e.shape ? e : ...` と同様、Agent が明示した値を尊重して未指定時のみ補う形を推奨する（デッキ全体で色を強制統一したい場合の上書きも仕様上許可）。
  - **カスタム部品での宣言:** 現行の `SCHEMA_TYPES`（`packages/slides-core/src/composer.ts`）には `elementBadge` に当たる公開型がない。初期は組み込み部品への展開時に Composer 側で付与する運用に留め、カスタム部品への公開は必要になってから検討する（9-5）。

## 6. 検証・lint

- **スキーマ検証（停止エラー）:**
  - `badge.text` が空文字・空白のみ・複数行（`\n` や `<br>`）・記法を含む場合。
  - `badge.backgroundColor` が役割色でない場合（`SPEC_TYPE.color`）。
  - 対象外の部品に `badge` を書いた場合（未知キーとして停止）。
  - **`badge` と `badges` の取り違え案内（[agent-first.md](agent-first.md)）:**
    - 対象部品に `badges` と書いた場合: 「部品の札は `badge`（1 つ。文字列か `{text, …}`）。ページ右上の複数札はページの `badges`」と案内して止める。
    - ページに `badge` と書いた場合: 「ページの札は `badges`（`[{"text": …}]` の配列）。部品の角・辺ならその部品の `badge`」と案内して止める。
- **レイアウト検証（組むときの警告 / エラー）:**
  - **幅の超過:** `badgeW(text, metrics)` が親要素の幅 `w` を超える場合はエラーで止める（文字を短くするか親の幅を広げるよう案内）。
  - **干渉の判定対象:**
    - 内側配置（案 A、および案 C の角配置）: `card` の見出し・本文の**実際の文字占有幅**、印（`icon` / `num` / `image`）の矩形、およびページの `badges`（`badgeSlot` / `corner`）・フッター・ページ番号（`image-right` の `areas.image` や `blank` の全面画像で重なり得るため）。
    - 辺またぎ配置（案 B、および案 C の辺配置）: `frame`・ページ外へのはみ出し、ページの `badges`・フッター・ページ番号、本文上下端の周辺要素（`lead`・`source`・`takeaway`）、他の本文要素。
  - **干渉時の扱い:** 4 節の自動配置調整で回避を試み、上下とも収まらない場合（および縦並びの右端揃えで干渉が生じた場合）に `json/build` 警告を出す。`position` がないため、警告文には直し方（札の文字を短くする・見出しを短くする・部品の幅を広げる）を明記する（[agent-first.md](agent-first.md)）。
  - **`tangles()` との整合:** 親要素の `badge` は親自身の付属品なので、親要素との「一部だけ重なる」警告（`spec/page.ts` の `tangles()`）は出さない。

## 7. しないこと

- **`badge.position`・`badge.shape` の個別指定。** 位置は自動配置調整、輪郭は親要素追従で統一し、Agent が余分な調整キーを選ばずに済むようにする（手動指定が不可欠な具体例が頻発した段階で再検討する）。
- **要素への複数バッジ（`badges: [...]`）。** 1 要素に複数貼る必要があるなら情報過多のサインであり、記法を単純に保つ。
- **数値オフセット（`offsetX` / `offsetY`）や自由座標。** Agent が座標調整に時間を使うのを防ぐ。
- **縦書き・90 度回転。** Google Slides との描画差と可読性低下を避ける。
- **バッジ内での記法・リンク・フォントサイズ変更。** ページ `badges` と同じ制約に揃える。
- **汎用 ID アンカー（任意要素を別要素の辺に貼る仕組み）。** 必要性が具体例で裏付けられるまで導入しない。
- **ページの `badges` への文字列ショートハンド対応（`["Beta", ...]`）。** 現行の `page.badges` は `{"text": …}` オブジェクトのみを受ける。要素 `badge` と同じ文字列ショートハンドを許容するかは別 issue として切り分け、今回の PR では 6 節のエラー案内にオブジェクト形式を明記する。

## 8. 変更対象ファイルと実装ステップ

[new-element.md](new-element.md) の手順に沿って 1 PR で実装できる規模を想定する。

1. **スキーマ定義** (`packages/slides-core/src/spec/schema.ts`)
   - `ELEMENT_BADGE` スキーマ（`text`・任意 `backgroundColor`）と `SPEC_TYPE.elementBadge`（文字列またはオブジェクト）、および対応する `interface SpecTypes` の `elementBadge` エントリを定義。
   - `EL.card`・`EL.image`（および採択した対象部品）の任意キーに `badge: "elementBadge"` を追加。
   - `SPEC_UNIT` に `badge` および子キーの説明を追加。
   - `badge` / `badges` 取り違えの案内エラーを追加。
   - `packages/slides-google/test/role-colors.test.ts` に `badge.backgroundColor` の色役割検証テストを追加。
2. **共通ヘルパーと配置実装** (`packages/slides-core/src/spec/elements/`・`packages/slides-core/src/spec/page.ts`・`packages/slides-core/src/spec/draw.ts`・`packages/slides-core/src/layout/scene-builder.ts`)
   - バッジの正規化・検証（記法禁止、空文字禁止）・実効背景色決定・親輪郭の引き継ぎ・自動配置調整（上部右端 → 左方向への最小水平スライド → 下部スライド → 縦並びの右端揃え → 全滅時警告）を共通関数（例: `spec/elements/badge.ts`）にまとめる。
   - `SpecPage.checkInner` で検証を呼び、`placeInner`（または各部品の `place*`）で親の実効枠線色・背景色・輪郭・確定矩形・文字占有幅を記録する。全要素配置後の後段パスで **`connectArrows` より前に**バッジ位置を解決し、障害物へ登録して矢印のラベル・番号丸が自動で避けられるようにしたうえで、印なし `card` は `this.out` の `CardOptions` に書き戻して `SceneBuilder.card()` の `groupSince` 内に含め、`marked` カードと `image` は `this.out` 上の親直後へ挿入する。
   - `scene-builder.ts` のコントラスト判定（`addBadges` で使っている `contrast` + `numInk`）を共通化して再利用する。
3. **テスト・fixtures**
   - ユニットテスト: 文字列／オブジェクト両形式、枠線色連動（明示 `borderColor`・`card` 既定 `RULE`・枠線色と親の地の同化回避・枠線なしフォールバック）、コントラスト自動反転、輪郭の継承（`card` の `round-rectangle`・`rectangle`・`pill`、`image` での Composer `card` 既定輪郭追従：`default` で角丸・`sharp` で四角・カスタム Composer）、自動配置（実際の文字占有幅を使った上部右端 → 左方向最小水平スライド → 下部スライド → 縦並びの右端揃え → 収まらない場合の警告）、印なし `card` でのグループ包含、幅超過・記法エラー、`badge`/`badges` 取り違え案内、カスタム Composer による `backgroundColor` 補完・上書き。
   - `KUMU_WRITE_FIXTURES=1 bun test` で `fixtures/slides/schema.json` と `fixtures/spec/misc.json` の `brief` を更新。
   - 既存の `badge` を書かないページのハッシュ（`fixtures/slides/parity.json`）が変わらないことを確認。
4. **Skill・見本・parity・Google 比較**
   - `skills/kumu-slides/references/components.md`・`authoring.md` に `badge` の書き方と、`badges` / `badge` / `tag` の違い（[agent-first.md](agent-first.md) の Skills 方針に沿い、「〜のときに使う」と指示せず、それぞれが何をして何を諦めるか——例: `badge` は部品に追従し自動配置されるが 1 つまで、`tag` は自由に置けるが配置を自分で決める、`backgroundColor` 省略時の挙動差——を書く）を追記。
   - `skills/kumu-slides/examples/gallery/` に見本を追加し、`bun packages/slides-google/tools/gen_skill_gallery.ts` を再実行。
   - `fixtures/parity/deck_badges.json` の前例にならい、既存の `fixtures/parity/deck.json`（保存済み 21 ページ）は変えず、`fixtures/parity/deck_element_badges.json` のような別デッキと Google 参照画像（`fixtures/compare/element-badges/`）を追加して、`packages/cli/test/compare.test.ts`（または `tools/compare_samples.ts`）・`fixtures/compare/expected.json`・`docs/compare.md` の見本一覧を更新する（既存 `google.test.ts` の parity ハッシュと `live.test.ts` のページ数は変更不要）。
   - Google Slides での描画一致を `kumu compare`（`KUMU_TEST_DRIVE_FOLDER_ID`）で確認する（[new-element.md](new-element.md) 手順 7・8）。
   - `bun test` と `bunx tsc --noEmit -p .` を通す。

## 9. 設計時の比較項目（実装時の選択は 10 節）

3〜5 は後から拡張できるため**狭く始める推奨初期値**を置き、試作で比較・決定する対象を 1・2 の 2 点に絞る。

1. **枠への貼り方・自動配置の見え方（4 節、要試作）:** 案 A（内側密着 / 小余白）・案 B（辺にまたぐ）・案 C（角は内側、辺上へずらす場合はまたぐ）のどれを本体の固定ルールにするかを、`card`（通常地・濃い地・縦並び／横並び複数枚）と `image`（`default` の角丸・`sharp` の四角）の試作 1 枚ずつで比較してから決める。あわせて以下も確認する。
   - 案 B・案 C で濃い地カードの辺にまたぐ札がページ地の上でどう見えるか。
   - 縦並びの右端揃えで「見出しの長い 1 枚に列全体が左へ引きずられる」副作用が気にならないか（また縦並び `card` での実用頻度）。
   - 水平スライド探索を採らない代替案（案 A で右上固定＋`card` 見出し 1 行目の幅短縮）と比べた見栄えと実装コスト。
2. **既定カード（`CARD` 地＋枠 `RULE`）での見え方と同化回避基準（3 節、要試作）:** `backgroundColor` 省略時に (a) 同一色のみ同化回避して既定カードは `RULE` 塗りを維持するか、(b) コントラスト差（例: 3:1）で同化回避して既定カードも `INVERSE` 塗りにするか、(c) `page.badges` に揃えて省略時は枠線札（画像のみ塗り）にするか、試作で確認する。
3. **`image` の `borderColor`（3 節、推奨初期値: 別 PR）:** 今回の PR は `badge` に集中し、`image` への枠線追加は別 PR に分ける。
4. **対象部品の範囲（2 節、推奨初期値: `card`・`image` のみ）:** まずは `card`・`image` から始め、同じ矩形枠の `stat`・`box`・`code` への展開は必要になってから足す。
5. **カスタム Composer の追加部品向け `SCHEMA_TYPES` 公開（5 節、推奨初期値: 初期は非公開）:** まずは組み込み部品の `expand` で `badge` を扱う形に留め、カスタム部品のスキーマ公開は必要になってから足す。

## 10. 実装時の選択（2026-12-09）

ユーザーの指示により実装を先に進め、フォントサイズ・位置などの最終デザインは目視確認で決める。

- 初期対象は `card`・`image` のみ。画像の枠線・複数の札・位置指定キーは追加しない。
- ユーザーの明示により案 B（枠線をまたぎ、札の縦中央を上辺・下辺に合わせる。横は角から 0.2 in）と同一 hex のみの同化回避を実装。既定の `CARD` + `RULE` の札は控えめな塗りを維持する。
- 札の描画呼び出しを親の全描画の直後へ挿入し、既存の `drawEls` のグループ化でカードの文字・印・札をまとめる。`CardOptions` やレンダラーの新規属性は不要。
- `shape` のない部品で必要になるまで既定輪郭の取得を遅らせ、1 コンパイルに 1 回だけ実行する。札のない既存デッキの Composer に空カードを渡さない。
- 使用例は skill の gallery と独立した `fixtures/parity/deck_element_badges.json`。既存の 21 ページの parity デッキは変更しない。

検証: スキーマと早見表の期待値だけを更新し、既存の parity ハッシュは維持。独立した部品の札の見本を標準・sharp で描画し、型検査・Node スモークも実行する。Google 実 API で標準・sharp 各 4 ページを組み、3 サイズの画像・形を保存して比較済み。結果は [compare.md](compare.md#部品の札の実-google-確認2026-12-09) に記録した。
