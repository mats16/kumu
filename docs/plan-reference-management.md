# デッキレベルの参照管理と事実台帳による出典検証

> 2026-12-10 に形を変えた。今の形は末尾の「記録するときから台帳を使う」の節で、そこまでの本文（`derivedFrom`・`external`・`hidden`・ページの出典 ID の配列・`json/internal-source`・`json/missing-fact-source`・`refs.py` からの書き出し）は前の設計の記録として残している。

GitHub issue [#129](https://github.com/mats16/kumu/issues/129) の「1. デッキレベルの参照管理」と、`ai-desktools` の出典・事実管理（`references.md`・構成案の `## 出典の表`・`refs.py`・`deck-lint-026`）との整合および取り込みを、単一 PR で実装するための設計プラン。

## 背景と実データから確認した要件

1. **重複出典と表記揺れ（`docs/architecture/` 46 枚の調査）**
   - 同一 URL が複数ページで繰り返され（最多 7 回）、ラベルの表記揺れが発生している。
   - 複数出典は全角中黒 `・` で連結し、ページ固有の補足（節名・計測日など）を添える例が多い。
2. **事実と出典の N:N 関係（`ai-desktools` 実作例：`references.md` 241 本・構成案 342 本・事実行 7,587 件の集計）**
   - 構成案 342 本のうち `## 出典の表` を持つ 261 本、そのうち `F<n>` 行を持つ 138 本で、事実（`F<n>`）→ 複数出典（`S<n>`）を含むものが 130 本、出典 → 複数事実を含むものが 137 本、双方を満たす N:N が **130 本（138 本中 94.2%）**。
   - 事実行 7,587 件のうち 1,693 件（22.3%）が 2〜12 個の `S<n>` を参照し、1 つの `S<n>` が最大 60 件の事実の根拠になっている。
   - 計算事実（190 件）は他の事実 `F<n>` のみ参照が 117 件、出典 `S<n>` のみ参照が 64 件、**`S<n>` と `F<n>` の両方参照が 6 件**。見立て（476 件）は出典 0 件がありうる。
   - 出典 4,940 件のうち URL が 3,848 件、URL 以外が 1,091 件。社外可否は「可」2,864 件・「不可」1,812 件。
3. **ページ → 事実の紐付けと非表示出典の需要（実作例 4,413 ページのうち本文ページ 3,741 枚の集計）**
   - 本文ページ 3,741 枚のうち、`authorNotes` に `S<n>` または `F<n>` を記録しているページが **1,210 枚（32.3%）**。内訳は **`F` を含むページが 1,067 枚（88.2%）**、`S` のみが 143 枚（11.8%）であり、実務ではページは出典より事実 ID を主に紐付けている。
   - `source` を表示しない本文ページは 480 枚（うち数字を含むページ 38 枚、`authorNotes` に `S<n>`/`F<n>` を書くページ 145 枚）。記事解説デッキ（全ページ共通の出典を末尾だけに出す）や顧客向け資料（社内検証・会議メモを根拠にするがスライドには出さない）で、**紐付けを保ったまま非表示にする仕組み**が要る。
4. **並列執筆とフォルダ構成（実データ 139 資料のシミュレーション）**
   - `references.md`・`構成案*.md`・`build/deck.json` が揃う 139 資料（4,440 出典・6,241 事実・本文 2,691 ページ）のうち、**136 資料（97.8%）が 1 フォルダ 1 メインデッキ**（うち並列執筆の `pages_<owner>.json` あり 19 資料）。フォルダ横断で `references.md` を共有するスライド資料は 0 件だった。
   - リンク付き `source` を持つ 1,922 ページ中 **1,186 ページ（61.7%）** がリンク以外に節名・計測日などの補足テキストを併記しており、`source` 内のリンク 5,346 件中 **1,364 件（25.5%）** が `references.md` 未登録だった。外部参照ファイルに `references` と `facts` を同梱し、親デッキと子デッキ `pages_<owner>.json` で共有できる形が実態に最も合う。

## kumu と ai-desktools の責務分担

`packages/core` と `packages/slides-core` は `VirtualFS` のみで動作し（ブラウザーバンドル対応）、親フォルダの `../references.md` や `desk.toml` を暗黙に読まない。

| 仕組み | 置き場所 | 役割 |
|---|---|---|
| 出典台帳・事実台帳（`references` / `facts` / `references_file`）、ページの `source` 参照（`note`・`hidden`）・`factIds`、重複排除、未知 ID エラー | **kumu** | オフライン・`VirtualFS` 完結。表記揺れ・重複・壊れた参照を防ぐ |
| オフラインのハルシネーション抑制 lint（社外向けでの非公開出典、未登録数字 `deck-lint-026`、弱い出典、未確認、鮮度切れ） | **kumu** | 明示入力に対して `@kumu/core/reference-lint` + `lint.ts` で検証。書かないデッキには影響ゼロ |
| `refs.py add`（排他ロック・重複判定・Drive/GitHub/HTTP の更新日取得）、`references_index.md` 再生成、独立サブエージェントによる一次情報照合（`prompt_sources.md`） | **ai-desktools** | 外部 API・ワークスペース構造・エージェント運用依存のため残す |
| 両者の接続（正規化・書き出し） | **ai-desktools (`refs.py`)** | `references.md` と構成案 `## 出典の表` を正本に保ち、正規化した `build/references.json` を書き出す |

### `ai-desktools`（`refs.py`）との契約

実データには `S<n>` / `F<n>` を含まない生 URL や「同上」（455 件）、既定外の分類文字列、列ずれ行が少数存在する。kumu は文字列の形からの推測やフォールバックを入れず、`references/v1` スキーマを厳格に検証する。以下は `refs.py` のエクスポート側の責務とする。

- 生 URL や「同上」は該当する `S<n>` へ解決し、解決できない行や既定外の分類・日付はエクスポート時にエラーまたは警告して止める。
- ページに出す出典はすべて台帳を通す（未登録のリンクは `references.md` に登録してからエクスポートする）。配列 `source` 内に台帳外の自由 markup を混在させる機能は設けず、未移行のページだけは移行が完了するまで文字列 `source` のまま残せる。
- `S2 の F26` のような「別資料内の事実番号（箇所メモ）」は `derivedFrom` に誤抽出せず、`derivedFrom` には自表内の計算元 `F<n>` のみを入れる（実データで 159 件確認。真の循環参照は 0 件）。
- `updatedAt`・`checkedAt` が空・`-`・`不明` 等のときはキー自体を省略する（実データで `updatedAt` の空／`-` が 1,158 件）。
- kumu が読まない列（`使い道`、URL でない `場所` の文字列、出典ごとの箇所メモ、計算式、`確認` 欄の括弧書きメモなど）は正本の Markdown に残し、エクスポート時に落とす。
- ID は正本の `S<n>`・`F<n>` をそのままキーとして出力する。
- 現在 `ai-desktools` がページの `authorNotes` に手書きしている `F<n>` を `factIds` へ移す変更は、`ai-desktools` 側（`prompt_pages.md` 等）で行う。

## デッキと外部参照ファイルのスキーマ

[plan-deck-theme.md](plan-deck-theme.md) の `theme` / `theme_file` と同じ排他キー設計を採用する。文字列の形による形式判別は行わない。また、kumu が描画・lint のどちらでも読まないフィールドは定義しない。

### 語の統一（一語一義）

- **`kind`**: 文書の種類（`deck` / `page` / `element` / `theme` / `references`）専用。エントリの分類には **`category`** を使う（`type` はページ種別・部品種別と重なるため使わない）。
- **`external`**: デッキ側（社外向け資料か）・出典側（社外に出してよいか）・CLI（`--external`）のすべてで同じ語 `external` を使う（`audience` は `ai-desktools` で「聞き手」を指すため使わない）。
- **`note`**: 描画する補足専用（`page.source[].note`、既存の `ganttRows[].note` と一致）。描画しないメモ欄には使わない。
- **`facts` vs `factIds`**: `facts` はデッキ・参照ファイル内の事実定義マップ、ページ側からの参照は `factIds`（ID 配列）と分け、定義と参照で同じキー名を混ぜない。

### `deck.json` の追加キー

| デッキのキー | 型 | 役割 |
|---|---|---|
| `references` | `Record<id, Reference>` | インラインの出典台帳 |
| `facts` | `Record<id, Fact>` | インラインの事実台帳 |
| `references_file` | `string`（非空パス） | 外部の参照ファイル（`references/v1` JSON。`references` と任意の `facts` を同梱）へのパス。`deck.json` のフォルダ基準（値渡しは `fs.cwd()`）。絶対パスも可 |
| `external` | `boolean` | 任意（既定 `false`）。`true` のとき社外向け資料として非公開出典の露出と非表示のみの出典欠落を点検する |

- **排他制約**: `references_file` は `references`・`facts` と同時指定を禁止する（空・null を含めキーが存在すればエラー。JSON Schema にも `not: { required: ["references", "references_file"] }` と `not: { required: ["facts", "references_file"] }` を出力する）。実データ 139 資料でフォルダ横断の共有台帳＋デッキ固有 `facts` の事例は 0 件であり、単純な排他に保つ。
- インラインで `references` と `facts` の併用は許可する（`facts` のみも、`sources` を使わない `hypothesis` だけなら可）。

### 外部参照ファイル（`references/v1`）

将来 `kumu-docs`（`doc.json`）とも同じファイルを共有できるよう、`slides/v1` とは独立したヘッダーにする。

```json
{
  "apiVersion": "references/v1",
  "kind": "references",
  "references": {
    "S1": {
      "title": "Databricks Regions",
      "url": "https://docs.example.com/regions",
      "category": "official",
      "external": true,
      "checkedAt": "2026-10-21",
      "updatedAt": "2026-10-01"
    },
    "S2": {
      "title": "定例 10/21",
      "category": "meeting",
      "external": false,
      "checkedAt": "2026-10-21"
    }
  },
  "facts": {
    "F1": {
      "claim": "東京リージョンで使える",
      "category": "availability",
      "sources": ["S1", "S2"],
      "status": "verified"
    },
    "F2": {
      "claim": "3.2 倍（3.24）",
      "category": "computed",
      "derivedFrom": ["F3", "F4"],
      "status": "checked"
    }
  }
}
```

### ID 規則とエントリ仕様（kumu が読む項目のみ）

- **ID（`references`・`facts` のキー）**: `^[A-Za-z0-9][A-Za-z0-9_-]*$`。kumu 単体の意味名（`"rendering"`）と `ai-desktools` の採番（`"S1"`, `"F1"`）の両方を受け付ける。オブジェクトマップで一意性を保証する。
- **`Reference`（出典エントリ）**:
  - `title`（必須）: 非空・1 行・改行なしの文字列（スライド上の表示名）。
  - `url`（任意）: `http://` または `https://` URL（リンク描画に使う）。省略可（URL のない社内資料・会議・口頭）。文字列短縮形（`"S1": "https://..."`）は設けない。
  - `category`（任意）: `"official" | "article" | "internal" | "meeting" | "chat" | "data" | "oral"`（`json/weak-source` で使用。`ai-desktools` の 7 区分と 1 対 1）。省略時は弱い分類とみなさず `json/weak-source` の対象外とする（`refs.py` は常に埋めるが、kumu 単体の軽量利用では省略可）。
  - `external`（任意）: `boolean`（`json/internal-source` で使用。`ai-desktools` の `社外: 可 / 不可` と 1 対 1）。省略時は安全側に倒し、`deck.external === true` のデッキで可視参照されると `json/internal-source`（error）で止める（`hidden: true` なら許可）。
  - `checkedAt` / `updatedAt`（任意）: `YYYY-MM-DD`（実在日付を検証。`json/stale-source` で使用）。
- **`Fact`（事実エントリ）**:
  - `claim`（必須）: 非空文字列（`json/unbacked-number` の数値照合対象）。
  - `category`（必須）: `"availability" | "computed" | "number" | "customer" | "name" | "hypothesis"`（`提供・計算・数字・顧客・名前・見立て` の 6 区分。`weak-source` / `unverified-fact` / `stale-source` の対象判定に使用）。
  - `sources`（任意）: `string[]`（空配列不可）。**Fact ↔ Reference の N:N** を表現する出典 ID 配列。各 ID は同一スコープの `references` に存在必須（未知なら `nearKey` 候補つき `KumuError`）。
  - `derivedFrom`（任意）: `string[]`（空配列不可）。計算・導出元となる他の `facts` の ID 配列（**Fact → Fact の N:N DAG**）。`sources` との併用可。存在しない ID・自己参照・循環参照はロード時に `KumuError` で止める。
  - `status`（任意、既定 `"unverified"`）: `"unverified" | "checked" | "verified"`（`未 / 済 / 照合済`、`json/unverified-fact` で使用）。

## ページ側のスキーマ（`source` の拡張・`hidden`・`factIds`）

`page` と `blank` に以下を設ける（`spotlight` は従来どおり `base` から `source` を引き継ぎ、`factIds` も同様に引き継ぐ）。

```json
{
  "apiVersion": "slides/v1",
  "kind": "page",
  "heading": "...",
  "factIds": ["F1", "F2"],
  "source": [
    { "id": "S1", "note": "「Regions の表」（2026-10-21 確認）" },
    { "id": "S2", "hidden": true }
  ]
}
```

### `source`（出典の表示・紐付け）

- 従来の `markup` 文字列に加え、参照配列 `(string | { id: string; note?: string; hidden?: boolean })[]` を受け付ける。文字列なら従来の markup、配列なら参照 ID と型で 100% 判別する。
- 空配列 `source: []` は `KumuError`（1 件以上必須）。
- オブジェクト要素は `id` 必須、`note` 任意（非空・1 行、スライド描画する補足）、`hidden` 任意（既定 `false`）。
- `hidden: true` と `note` を同時に書いた場合はエラーにせず `json/build` 警告を出す（非表示のため `note` は描画されない）。

#### `hidden: true` の挙動

| 観点 | `hidden` なし / `false`（可視） | `hidden: true`（非表示） |
|---|---|---|
| スライド描画 | `出典:` 行に描画する | 描画しない。全要素が `hidden: true` なら `出典:` 行自体を描画せず `srcLimit` も縮めない |
| ID 存在検証 | 未知 ID はエラー（`KumuError`） | 同様にエラー |
| 未使用参照判定 | 使用済みにカウント | 使用済みにカウント |
| `deck.external === true` × `ref.external !== true`（`false` または省略） | **`json/internal-source` エラー**（社外可と明示されていない出典の露出を阻止） | **許可**（画面に出さず裏付けの紐付けだけを残せる） |
| `json/no-source`（数字に出典がない） | 発火しない | **`deck.external !== true` のみ抑制**。`deck.external === true` では「画面に可視の出典がない（すべて hidden）」と文言を変えて `warn` を残し、顧客向けでの抜け道を防ぐ |
| `json/source-link`（出典行にリンクがない） | 可視出典に `url` が 1 つもなければ発火 | 描画される出典行がないため発火しない |

### `factIds`（ページと事実台帳の紐付け）

実データでページから事実への紐付けが主流（`F` 含む 1,067 枚 vs `S` のみ 143 枚）であることから、ページに任意キー `factIds?: string[]`（空配列不可）を設ける。あるページが依存する事実の集合は **「そのページの `factIds` と、そこから `derivedFrom` を辿って到達する事実の閉包」** で統一する。

- **描画への影響**: なし（`factIds` から可視 `source` を自動導出しない。何を表示し何を `hidden` にするかはページが `source` で宣言的に決める）。
- **検証と lint での効果**:
  1. 存在しない事実 ID はコンパイル時に `nearKey` 付き `KumuError`（origin `/factIds/<i>`）で止める。同一ページ内の重複 ID は重複排除して `json/build` 警告。
  2. `factIds` を書いたページでは、`json/unbacked-number` を**そのページの依存事実（`factIds`＋`derivedFrom` 閉包）の `claim` だけ**と厳密照合する（他ページの数字との偶然一致を防ぐ）。`factIds` を省略したページは従来どおりデッキ全体の `facts` と照合する。
  3. 事実系 lint（`json/weak-source`・`json/unverified-fact`・`json/sourceless-fact`・`json/stale-source`）は**常にページの依存事実に絞って**該当ページ（`page: i`）に出す。
  4. ページの `factIds` の各事実について、その事実の根拠出典（自身の `sources`＋`derivedFrom` 閉包の `sources`、`deck.external === true` のときは `ref.external === true` のみに絞る）が 1 つ以上あるのに、そのどれ 1 つもページの `source`（可視・`hidden` 問わず）に含まれない事実を `json/missing-fact-source`（warn）で検出する。

## 解決・表示・重複排除

- `specPage`（Pass 3）で `source` 配列の可視エントリ（`hidden !== true`）を `Parts` に解決し、既存の `d.source(sid, parts)` に渡す。
  - `url` あり → `[title, { link: url }]`、`url` なし → `title`。
  - `note` あり → 直後にプレーン文字列 `（${note}）`（リンク外）。
  - 複数件は全角中黒 `"・"` で連結。先頭の `"出典: "` は既存の `SceneBuilder.source` がテーマの `sourceHead` で付与する。
- **重複排除**: 同一ページ内で同じ `id` が複数回出た場合は初出順で 1 つに統合し、`json/build` 警告を出す（可視と `hidden: true` が重複した場合は可視を残し、可視同士で異なる `note` がある場合は初出の後に `・` で併記）。
- **平文 ID の誤記検出**: 文字列 `source` がそのスコープの `references` に存在する ID と完全一致する場合、`json/build` 警告で配列 `["<id>"]` を案内する。
- **描画とハッシュの互換性**: `SceneDeck`・`scene-svg.ts`・`google/encode.ts`・`viewer` は変更しない。既存の文字列 `source` はハッシュ不変であり、文字列 `source` を参照配列へ書き換えた場合も、`title`・`url`・区切り（`・`）・`note` の括弧（`（…）`）が手書きの文字列と完全に一致すれば同じ `Parts` と Google 要求になり、ページハッシュ（`fixtures/slides/parity.json`）は変わらない。

## スコープ規則（ネストしたデッキ・単体ページ・`spotlight`）

- **直近デッキスコープ（継承なし）**: ページは自分を直接列挙する `deck` の参照・事実定義だけを見る。子デッキ単体（`pages_<owner>.json`）でも親デッキ経由でも同じ定義を参照する。社外向け判定は別で、いずれかの祖先または直近デッキが `external: true` ならそのページを社外向けとして扱う（子の `false` では解除しない）。
- **親デッキと子デッキの共有**: 双方で同じ `"references_file": "references.json"` を指定すれば二重管理なしで共有できる。`readFiles`（`trackingFs`）に記録されるため `kumu serve` の変更監視も自動で効く。
- **未知 ID の案内**: ページが未知の出典 ID または事実 ID を参照したとき、`SourceOrigin` を該当要素に結び、`nearKey` の候補と定義済み一覧を出す。内側のデッキで未知だが外側のデッキに同名 ID がある場合は「内側のデッキは外側の `references` / `facts` を引き継がない。同じ `references_file` を内側にも指定する」と案内する。
- **単体ページ入力**: `deck` なしで配列 `source` または `factIds` を書いたら `KumuError` で「単体ページにはデッキの `references` / `facts` がない。`deck.json` を渡すか `source` に文字列で書く」と止める。
- **未使用定義の警告**:
  - 「使用済み出典」＝ 1 つ以上のページの `source`（`hidden: true` 含む）または `facts[*].sources` から参照されている出典。
  - **インライン `references`** で未使用の定義があるときだけ `json/build` 警告（`page: 0`、origin `/references/<id>`）を出す。
  - **`references_file`** は並列執筆の子デッキ（`pages_<owner>.json`、実データ 19 資料）が台帳の一部だけを参照して単体 lint する運用のため、デッキ単位の未使用警告は出さない。

## 検証と lint 規則

### ロード／コンパイル時エラー（`KumuError` → `json/spec`）

- `references_file` と `references` / `facts` の同時指定
- 外部参照ファイルの読み込み失敗、`apiVersion !== "references/v1"`、`kind !== "references"`、未知キー・型誤り
- ID 形式違反、`url` のスキーム違反、実在しない `YYYY-MM-DD` 日付
- `facts[*].sources` の未知出典 ID、`facts[*].derivedFrom` の未知事実 ID・自己参照・循環参照
- ページの `source: []`・`factIds: []`、未知出典 ID・未知事実 ID、単体ページでの配列 `source` / `factIds`

### `lint.ts` に追加する規則（`json` 層）

すべて対応する定義（`external`・`facts`・該当メタデータ）があるデッキでのみ発火し、既存のデッキ・テストの挙動は変えない（`NUM` の境界修正に伴う誤検出解消を除く）。スキーマ検証・DAG 循環検証・`factClosure` は `@kumu/core/references` に置き、数値照合と事実・出典の lint 判定本体は `@kumu/core/reference-lint`（`textlint.ts` と並列）に分離する。これにより `@mats16/kumu/compile`（ブラウザーバンドル）へ lint を持ち込まない境界を保ちつつ、将来の `kumu-docs` 展開でも同じ判定関数を共有できる。

| 規則 ID | severity | label | cite | 発火条件と集約 |
|---|---|---|---|---|
| `json/internal-source` | **error** | `社外向け資料に社外可でない出典` | `deck-content-033` | `deck.external === true` で、ページの可視 `source`（`hidden !== true`）が `ref.external !== true`（`false` または省略）の出典を参照。メッセージで「社外不可」と「社外可否（external）が未指定」を区別する |
| `json/unbacked-number` | warn | `事実台帳にない数字` | `deck-lint-026` | `facts` があり、ページ本文（フッター・等幅段落・描画された出典の題名と補足を除く）の統計的数字が照合対象の `facts[*].claim` に含まれない（NFKC・正しい 3 桁区切り・小数部の末尾ゼロを数量ごとに正規化）。ページに `factIds` があればその依存事実（`factIds`＋`derivedFrom` 閉包）のみ、なければデッキ全体の `facts` と照合 |
| `json/missing-fact-source` | warn | `事実の出典がページにない` | `deck-content-033` | `factIds` があり `source` が文字列でない（未指定または参照配列の）ページで、`factIds` の各事実のうち「根拠出典（自身の `sources`＋`derivedFrom` 閉包。`deck.external === true` のときは `ref.external === true` のみ）が 1 つ以上あるのに、そのどれ 1 つもページの `source`（可視・`hidden` 問わず）に含まれない事実」がある。複数出典が付く事実は代表 1 つがあれば足りる。ページごとに 1 件にまとめて事実 ID を列挙（上限 5 件＋ほか N 件）。なお `deck.external === true` で社内出典しかない事実は本規則の対象外だが、数字を含み可視出典がなければ `json/no-source`（warn）で拾われるため抜け道にはならない |
| `json/weak-source` | warn | `製品事実の出典が弱い` | `deck-content-064` | ページの依存事実のうち `availability` / `number` / `name` が参照する `sources` がすべて弱い分類（`article` / `meeting` / `chat` / `oral`）のみ（`category` 未指定は対象外）。ページごとに 1 件にまとめて事実 ID を列挙（上限 5 件＋ほか N 件） |
| `json/unverified-fact` | warn | `未確認の事実` | `deck-content-064` | ページの依存事実に `status === "unverified"` の事実がある（直し方：出典と照合して `status` を更新する）。ページごとに 1 件にまとめて事実 ID を列挙（上限 5 件＋ほか N 件） |
| `json/sourceless-fact` | warn | `出典のない事実` | `deck-content-064` | ページの依存事実に `category !== "hypothesis"` かつ `sources` も `derivedFrom` も空の事実がある（直し方：`sources` または `derivedFrom` を付けるか、`category: "hypothesis"` にする）。ページごとに 1 件にまとめて事実 ID を列挙（上限 5 件＋ほか N 件） |
| `json/stale-source` | warn | `古い出典` | `deck-content-064` | ページの依存事実のうち `availability` / `number` が参照する出典で `updatedAt > checkedAt`、または `today` 基準で `checkedAt` が 14 日超。ページごとに 1 件にまとめて出典 ID・事実 ID を列挙 |

### 事実系 lint の対象範囲と `lint.ts` での接続

- **モード分岐なしの単一規則**: `json/weak-source`・`json/unverified-fact`・`json/sourceless-fact`・`json/stale-source`・`json/missing-fact-source` は**常にページの `factIds` から到達できる事実（`derivedFrom` 閉包）だけ**を対象とし、入力がインラインか外部ファイルかで挙動を切り替えない。`factIds` のないページ・デッキではこれら 5 規則は発火しない（台帳全体の棚卸し点検は `ai-desktools` の `refs.py check` の責務とし、kumu は「実際にスライドに載る事実」に絞ってページ単位で点検する）。`json/unbacked-number` のみ、従来の `deck-lint-026` と同じく `factIds` 未指定ページでデッキ全体の `facts` にフォールバックする。
- **統計的数字パターン（`NUM`）の一本化**:
  - 既存の `@kumu/core/textlint` の `NUM` は先頭境界がなく `M2M` の後半 `2M` を拾い、`[$＄]\s?\p{Nd}` も 1 桁しか拾わない（`$0.25` → `$0`、`$10` → `$1`）ことが実データシミュレーションで判明した。
  - `json/no-source`（および `doc/no-source`）と `json/unbacked-number` で数字の定義が食い違わないよう、`packages/core/src/textlint.ts` の `NUM` 自体を修正し、同じ式から作るグローバル版（`NUM_ALL`）を `textlint.ts` から export して共有する。
  - **和文直後の数字を落とさない先頭境界**: `\p{L}` は和文の漢字・かなも含むため `(?<![\p{L}\p{N}_])` は使わない（「約3倍」「売上は70億」が落ちる）。数字枝の先頭境界は ASCII ラテン文字・数字・アンダースコアのみ（`(?<![A-Za-z0-9_])`）とし、通貨枝は複数桁・小数まで取る（`[$＄]\s?\p{Nd}[\p{Nd},.]*`）。
- **`lint.ts` との接続と責務境界**:
  - `SceneBuilder`（座標組版と `SceneDeck` 構築の責務）本体には参照・事実メタを持ち込まない。`prepareSpec` が収集したページごとの参照・事実メタ（可視／非表示の出典 ID 配列、`source` の形式区分、`factIds`、`origin`）とデッキの参照・事実スコープ（`references`・`facts`・`external`）を `compileToSceneDetailed` で `SceneMeta` に合成し、`BuiltDeck`（論理ページ ID → 物理ページ ID に `remap`）経由で `LintOptions` に渡す。
  - `kumu lint`（`packages/cli/src/slides.ts`）だけでなく、`kumu html`・`kumu serve` が経由する `sceneDiagnostics()`（`packages/slides-google/src/html-deck.ts`）からも同じ `referenceMeta`（および `today`）を `lint()` へ渡す。
  - Google デッキ点検（`kumu lint deck.json --presentation <URL>`）では、手元ページのメタを `matched.get(i)?.[0].objectId` 経由で Google ページに結び付ける。
  - **手元 JSON なしの Google 単体点検（`local` なし）**: 参照・事実・`hidden` メタが存在しないため新規 7 規則は発火せず、`json/no-source` も従来どおり画面テキストの `hasSrc`（`lint.ts:485, 589`）だけで判定する。
  - `json/unbacked-number` は既存の `lint.ts` の段落走査（`!footer && !monoPara`、`lint.ts:486`）で本文テキストを収集して共有 `NUM_ALL` で抽出する。`lint.ts` 自体は `RULES` 定義と `@kumu/core/reference-lint` への薄い配線に留め、肥大化を防ぐ。
- **部分ビルド `chosen`（`packages/slides-google/src/google/build.ts`）**:
  - `kumu build <デッキ> deck.json references.json` のように参照ファイルを部分ビルド引数に直接渡された場合は、テーマファイルと同様に **`KumuError` で止める**（`fileKind` で `apiVersion === "references/v1"` かつ `kind === "references"` を判別し、「参照ファイルはページ単位では選べない。ファイルを指定せずに `kumu build`（または `kumu plan`）すれば、変更の影響があるページだけが自動で組み直される」と案内する）。
- **公開区分と基準日の注入（モジュールグローバル状態なし）**:
  - `LintOptions` に `external?: boolean`、`today?: string`、`referenceMeta?: DeckReferenceMeta` を追加する。
  - CLI `kumu lint` に `--external` を追加（指定時は `deck.json` の `external` より優先して `true`）。`today` は CLI（`kumu lint`・`kumu html`・`kumu serve`）だけが実行日のローカル日付 `YYYY-MM-DD` を内部経路（`lint()` / `htmlLoaded()` / `sceneDiagnostics()`）へ渡す。
  - 公開ライブラリ API（`lint()`・`htmlSlides()`）はオプションを増やさず `today` 未指定を既定とし、`updatedAt > checkedAt` のみ判定して 14 日経過判定はスキップする（日付で出力が変わらない決定論性を保つ）。

## 変更対象ファイル

- `packages/core/src/textlint.ts`: `NUM` に ASCII 英数字の先頭境界 `(?<![A-Za-z0-9_])` と通貨の複数桁・小数を入れ、`NUM_ALL` を export（`json/no-source`・`doc/no-source`・`json/unbacked-number` で共有）
- `packages/core/src/references.ts`（新規）: `references/v1` の型・スキーマ検証（ID・日付・N:N 参照整合・DAG 循環検出）と `factClosure`（`node:`・`textlint.ts` 非依存。ブラウザーコンパイル層から読む。`packages/core/package.json` は `"./*": "./src/*.ts"` のため変更不要）
- `packages/core/src/reference-lint.ts`（新規）: 数値正規化と `findUnbackedNumbers`・事実／出典 lint 判定本体（`textlint.ts` と並列の lint 専用モジュール。`slides-google/src/lint.ts` と将来の `docs-core/src/lint.ts` のみが読み、ブラウザーバンドルには入れない）
- `packages/slides-core/src/spec/schema.ts`: `SPEC_DECK` に `references` / `facts` / `references_file` / `external`（排他制約含む）、`SPEC_PAGE` に `source` 拡張と `factIds`、`SPEC_TYPE`・`specCheck`・`specBrief`・`specSchema`
- `packages/slides-core/src/spec/references.ts`（新規）: 参照・事実定義の読み込み、スコープ管理（内側デッキ独立・親 ID ヒント）、ページ `source` の `Parts` 解決・`hidden`・重複排除、`factIds` 検証、インライン未使用警告
- `packages/slides-core/src/spec/files.ts`: Pass 1 / Pass 3 から `spec/references.ts` を呼び出し、ページごとの参照・事実メタを収集する薄い配線のみ
- `packages/slides-core/src/layout/scene-builder.ts` / `packages/slides-core/src/layout/compile-scene.ts`: `SceneMeta` 型に参照・事実メタを追加し、`compileToSceneDetailed` で `prepareSpec` の収集結果を合成（`SceneBuilder` クラス本体は無変更）
- `packages/slides-google/src/google/deck.ts` / `packages/slides-google/src/google/build.ts`: `BuiltDeck` への `remap` 引き継ぎ、部分ビルド `chosen` で参照ファイルを渡されたときの専用エラー
- `packages/slides-google/src/lint.ts`: 新規 7 規則（`label`・`cite` 付き）の `RULES` 定義、`@kumu/core/reference-lint` への薄い配線、`json/no-source` の `hidden` × `external` 分岐、共有 `NUM_ALL` による抽出、`matched` 経由の Google デッキ対応
- `packages/slides-google/src/html-deck.ts`: `htmlLoaded()` / `sceneDiagnostics()` から `lint()` へ参照・事実メタ（および CLI から渡された `today`）を渡し、`kumu html`・`kumu serve` のプレビュー診断に反映（公開 API `htmlSlides()` のシグネチャと決定論性は維持）
- `packages/cli/src/slides.ts`: `--external` オプション、`today` 渡し、`readDeckPages` の依存列挙に `references_file` を追加
- `docs/lint.md`: `deck-lint-026` の置き場所記述を更新
- `skills/kumu-slides/references/authoring.md`・`skills/kumu-slides/references/lint.md`: 新スキーマ・`hidden`・`factIds`・`facts`・新 lint 7 規則の表と記述（効果とコスト、`deck.external`＝社外に出す資料・`Reference.external`＝社外に出してよい出典の対比、配列 `source`/`factIds` を使うページを単体確認するときは 1 ページだけのデッキを作る手順を明記）
- テスト・fixtures:
  - `packages/core/test/references.test.ts`（新規：`references.ts` と `reference-lint.ts` の単体テスト）
  - `packages/slides-core/test/spec.test.ts`、`packages/cli/test/lint.test.ts`、`packages/cli/test/browser.test.ts`、`packages/docs-core/test/`（`NUM` 修正の文書側影響確認）
  - `fixtures/slides/schema.json`、`fixtures/lint/cases.json`（新規 7 規則それぞれに当たるページを追加）、`fixtures/lint/expected/`、`fixtures/docs/expected/`（`NUM` 修正で差分が出た場合のみ確認・更新）

## 検証と完了条件

- **単体・結合テスト**:
  - `references` / `facts` / `references_file` / `external` の正常系と排他違反（`references_file` と `references` / `facts` の同時指定エラー）・型誤り・未知キー・不正日付・未知 ID（`nearKey`・JSON Pointer 含む）。
  - Fact ↔ Reference の N:N（1 事実→複数出典、1 出典→複数事実）、Fact → Fact の DAG と自己参照・循環参照エラー、`sources`＋`derivedFrom` 併用、出典なし `hypothesis`。
  - ページの `source` 文字列・ID 配列・`{ id, note }`・`{ id, hidden: true }`・全件 `hidden: true`（`srcLimit` 無縮小・出典行なし）・可視＋非表示混在・重複排除・`hidden`＋`note` 警告。
  - `NUM` / `NUM_ALL` 境界テスト: 「約3倍」（和文直後・数える）、「M2M」（ラテン文字直後・数えない）、全角数字「３倍」（数える）、「$0.25」・「$10」（複数桁・小数）。あわせて `packages/docs-core` の lint テストと `fixtures/docs/expected/` に意図しない差分がないことを確認。
  - `factIds` の正常系・未知 ID エラー・重複警告・依存事実（`factIds`＋`derivedFrom` 閉包）でのページ単位 `json/unbacked-number` 厳密照合（他ページ事実に誤マッチしないこと）と省略時フォールバック、`spotlight` の引き継ぎ。
  - ネストデッキの独立スコープ（親と子が同一 `references_file` 共有、子デッキ単体 lint で他担当ページの事実ノイズが出ないこと、子にない ID が親にあるときの案内）、単体ページエラー、部分ビルド `chosen` での参照ファイル指定エラー、`VirtualFS` のみのブラウザーコンパイル、`kumu serve` での `references_file` 編集検知。
  - 新 lint 7 規則と `json/no-source` の全組合せ（`deck.external: true` で可視 `ref.external: false` および未指定が error・`hidden: true` は通過・全件 `hidden` で数字ありは warn、`deck.external: false` で全件 `hidden` は抑制、`json/missing-fact-source` の事実単位 any 判定・複数出典のうち代表 1 つで通ること・`deck.external: true` での `ref.external: true` 絞り込み・社内出典のみの事実＋数字ありで `json/no-source` が拾うこと・文字列 `source` スキップ、`json/unverified-fact` と `json/sourceless-fact` の分離、`category` 未指定の `weak-source` 対象外、`factIds` なしで事実系 5 規則が黙ること、`local` なし Google 単体 lint で黙ること、集約出力、`updatedAt > checkedAt` と 14 日境界）。
- **実データ評価（issue #129）**:
  - `docs/architecture/`（46 枚）の重複出典を参照管理へ適用し、表記揺れ解消・JSON 削減・一致条件を満たすページのハッシュ無変更を確認する。
  - 更新したスキルだけを渡したフレッシュなセッションで複数回デッキ生成し、`source`・`factIds`・`external` の取り違えやエラーからの 1 回修復率を検証する（`docs/agent-first.md`）。
- **単一 PR 内のコミット構成**:
  1. 最初のコミットで `packages/core/src/textlint.ts` の `NUM` 修正（`NUM_ALL` export・境界テスト・既存 `fixtures/lint/expected/` および `fixtures/docs/expected/` の差分）を切り出し、既存規則への影響をレビューしやすくする。
  2. 後続コミットで参照・事実スキーマ、`spec/references.ts`、`reference-lint.ts`、新規 lint 7 規則、CLI／スキル／fixtures・`docs/architecture/` 適用を実装する。
- **ゲート**:
  - `KUMU_WRITE_FIXTURES=1 bun test` で `fixtures/slides/schema.json`、`fixtures/lint/expected/`（および `NUM` 修正の差分があれば `fixtures/docs/expected/`）を更新して意図した差分だけであることを確認し、`fixtures/slides/parity.json` に意図しない差分がないことを確認。
  - `packages/cli/test/boundaries.test.ts` の依存 DAG・ブラウザー層検査と、`kumu html` での新 lint 埋め込み、および `@mats16/kumu/compile` バンドルに `reference-lint` が混入しないことを確認。
  - Bun 1.4.5 で `bun test`、`bunx tsc --noEmit -p .`、`bun run test:node` がすべて通ること。

## 対象外

- **配列 `source` 内での台帳外自由 markup の混在**: 一語一義と表記揺れ防止・未登録 URL の混入防止に逆行するため含めない。ページに出す出典は台帳を通す（未移行ページは文字列 `source` を維持できる）。

- **要素単位の `cite` とインライン脚注番号 `[1]`**: スライド 1 枚の出典行（0.3 in）で足りるため含めない。実運用で不足が測れてから別 issue で検討する。
- **`factIds` からの可視 `source` 自動導出**: どの出典を表示しどれを `hidden` にしどれに `note` を添えるかはページごとに異なるため、自動導出は行わず `source` に宣言する。
- **参考文献ページの自動生成（OPF `referencesSlide()`）**: 暗黙のページ追加を行わない方針のため含めない。
- **OPF の `assets`・`datasets`・`datasources`・テンプレート変数展開**: 既存相対パス＋`asset()` で足りるため含めない。
- **`kumu-docs`（`doc.json`）への `references_file` 配線**: コア検証は `@kumu/core/references` に置くが、`doc.json` スキーマと `docs-core/src/lint.ts` への組み込みは別 PR とする。
- **`ai-desktools` 側の `refs.py` 書き出し実装**: 別リポジトリのため本 PR の対象外（本プランの「`ai-desktools`（`refs.py`）との契約」に従って実装する）。

## 実装後の評価（2026-12-09）

- 参照スキーマ・DAG 検証と lint を分離し、ページ単位のメタデータを `prepareSpec` → `SceneMeta` → `BuiltDeck` → lint／HTML に渡した。`SceneBuilder` クラスと `SceneDeck` の形式は変更していない。
- 同一表示の手書き `source` と参照配列の Google 要求ハッシュが一致すること、全件 hidden のページが出典なしのページと同じ Scene になることをテストで確認した。
- 期待値の既存差分はスキーマ、早見表、未知キーの案内のみ。数値境界の修正による既存 Slides lint／Docs の期待値の差分と、`fixtures/slides/parity.json` の差分はなかった。新しい 7 規則の入力と期待値を `fixtures/lint/reference-*.json`・`fixtures/lint/expected/references.json` に追加した。
- `docs/architecture/` の 46 ページへ適用し、23 ページの 25 件のリンクを 14 件の定義へ統一した。36 ページのハッシュは同じ。9・13・24・28・29・30・40・41・43・45 ページはラベル統一と補足の括弧化でハッシュが変わる。台帳込みの JSON は 81,709 → 81,817 bytes（108 bytes 増）で、今回の資料ではサイズ削減にはならなかった。
- ブラウザーバンドルの lint 非混入、外部台帳だけの編集による serve 再解決、Google の並べ替え後のページ対応、CLI／環境変数の社外指定、HTML の診断埋め込みをテストに含めた。
- 実 Google への書き込みと、フレッシュなモデルセッションでの複数回生成・1 回修復率の測定は行っていない。モデル生成の評価を、決定論的なコンパイル／CLI テストで実施したとみなさない。
- 必須チェック: Bun 1.4.5 の `bun test`（1,184 pass / 12 skip / 0 fail）、`bunx tsc --noEmit -p .`、`bun run test:node` が成功した。書体取得・Chrome 起動・ローカルサーバーを使うテストはサンドボックス外で実行した。

## 記録するときから台帳を使う（2026-12-10）

- 台帳は `references/v1` のファイルを正本にする。デッキや文書がなくても出典を読んだときに書き、デッキは `references_file` で読む（文書からの読み込みは別の PR）。上の「`ai-desktools`（`refs.py`）との契約」にある `references.md` からの書き出しは要らなくなる。
- `kumu lint references.json` が台帳だけを検証し、事実だけで決まる 4 規則（`ref/weak-source`・`ref/unverified-fact`・`ref/sourceless-fact`・`ref/stale-source`）を、ページが使っていない事実も含めて事実ごとに出す（`page: 0`、`where` は `<ファイル>.facts.<ID>`）。デッキの lint はページの `factIds` から届く事実だけを見るので、台帳の棚卸し（`refs.py check` が持っていた役割）はこちらが受け持つ。`kumu facts` は台帳とページを並べて読むものに保つ。
- 足す・書き換えるコマンドは作らなかった。エージェントは JSON を直接書け、検証は lint で止まる。コマンドでしか守れないのは並んで書くときの ID の衝突と上書きだけで、ID の頭を書き手ごとに分ける（`A1`・`B1`）か 1 人がまとめれば避けられる。並んで書く使い方で実際にぶつかったら、ロック付きの追記コマンドを足す。
- kumu はオフラインのまま。出典の更新日を取り直す（`refs.py check --fetch`）と、ワークスペース全体の索引（`references_index.md`）は ai-desktools に残る。
- 出典の `url` をやめ、確かめに開く場所を `location` 1 つにした（http(s) の URL・アプリのリンク `dahlia://…`・パス・口頭）。出典行のリンクになるのは http(s) だけ（スライドの読み手が開けるのはそれだけ）。`url` と書くと `location` を案内して止まる。出典と事実に `authorNotes`（描かないメモ: 使い道・計算式）を足した。どちらも `kumu facts` が照合する人に見せる。上の「Reference」の `url` の記述はこれで置き換わる。
- `ref/unverified-fact` は見立て（`hypothesis`）に出さない。照らす出典がないので消せない警告になり、規則ごと読み流されるため（`refs.py` も見立てを照合しなかった）。
- 「うち 5 時間」に `ref/unbacked-number` が出ないのは作りどおり。`NUM` は時間・個数（「2 時間」「3 社」）を統計の数字に数えない。`ref/no-source` と同じ式なので、広げるならすべてのデッキで数字の点検が増える。
- ページの `source` は記法の文字列だけに戻した（出典 ID の配列・`note`・`hidden`・重複の統合をなくした）。台帳とページのつながりは `factIds` だけで、出典行に何と書くかはページの責務。`hidden` は「画面に出せない出典」を表していたが、それは出典の性質なので台帳の `external` に任せる。
- そのため `ref/missing-fact-source` をなくした（どの出典を画面に出すかをページが決めるので、点検する根拠がない）。`ref/internal-source` は、社外向けの点検で、ページのリンク（出典行と本文）が台帳の社外可でない出典の http(s) の `location` と同じかで見る（Google の文書はファイルの ID、ほかは `#…` と末尾の `/` を除いて比べる）。リンクのない出典名は読み手が開けないので見ない。インラインの出典の未使用の警告は、どの事実の `sources` にもないときに出す。
- `docs/architecture/` の 23 ページを記法の文字列に書き換えた。事実のない台帳だけが残るので、`references.json` と `references_file` を外した。Google への要求は書き換え前と同じ（組むごとの ID の頭を除いて一致）で、ページのハッシュも変わらない。
- 台帳のキーをユーザーの判断で次の形にした（2026-12-10）。出典は `title`・`location`・`category`・`public`・`checkedAt`・`updatedAt`・`note`、事実は `claim`・`category`・`basis: { refs, note? }`・`status`。
  - 出典の `external` は `public`（公開されていて誰に見せてもよい）にした。ai-desktools の「社外」も実際は公開かどうかで使われていて（顧客との議事録も不可）、lint の `--external`（社外向けの資料として点検する）と語が分かれる。規則も `ref/internal-source` を `ref/nonpublic-source` にした（`internal` は出典の category の値でもあるため）。
  - 出典と事実の `authorNotes` はやめ、出典は `note`（文字列 1 つ）、事実は `basis.note`（根拠をどう読んだか: 箇所・計算式）にした。ページの `authorNotes` は `speakerNotes` との対比の名前で、台帳には合わない。
  - 事実の `sources` と `derivedFrom` は `basis.refs`（出典 ID だけ）にまとめた。事実が事実を根拠にする形をなくしたので、`factClosure` と循環の検出も消え、事実の点検の範囲はページの `factIds` そのものになった。計算の事実は、元の値が頼る出典を `refs` に直接並べ、計算を `basis.note` に書く。失うもの: 元の事実が未確認のまま計算の事実だけ確認済みにしても気づけない。ページが計算の事実だけを `factIds` に書くと元の事実の点検が届かない（両方書けば補える）。実データ（`~/Documents` の構成案 400 本・事実の行 8,252 件）で事実だけを根拠にする行は 218 件（2.6%）、出典と事実の両方は 5 件だった。名前を `source` にしないのは、ページの `source`（出典行）と別の意味になるため。
  - 前の形のキー（`external`・`authorNotes`・`sources`・`derivedFrom`・`url`）を今の名前へ案内する対応は置かない（1.0 までは後方互換を持たない）。ほかの知らないキーと同じく、書けるキーの一覧を出して止まる。

## ワークスペースの台帳を探す（2026-12-11）

- ai-desktools が `references_index.md` をやめ、前に使った出典を `grep` で探すと、同じ出典が台帳の数だけ別々に当たる・1 件の値が複数行に割れる・古い記録が先に出る・同じ文書の別の URL がまとまらない、の 4 点で困る。そこで `kumu fact-search <語> <フォルダ|台帳>…` を足した。上の「ワークスペース全体の索引は ai-desktools に残る」は、索引のファイルを書かず、その場で出すこの形に置き換わる。
- 名前はユーザーと決めた（2026-12-11）。OSS の `gh search`・`npm search`・`cargo search`・`qmd search`・`bd search` に合わせて語を位置引数にした。`search` だけにしないのは、台帳しか探さないのに「フォルダに語がない」と読み違えるため。`references` はスキルの `references/` フォルダと紛れる。
- 同時に `kumu facts` を `kumu fact-dump` に改名した（別名は置かない）。`facts` だけでは「事実の一覧」と読め、ページの JSON まで判定せずに書き出すことが伝わらない。`facts` と `facts-search` を並べると親子のコマンドに見える（`live` と `live-poll` のように）。`fact-check` は「kumu が真偽を判定した」と読まれ、`facts-sheet` は表計算に見え、`fact-export` は kumu-docs の `export` と、`fact-inventory` は上の「台帳の棚卸し」（`kumu lint references.json`）とぶつかる。dump は `pg_dump` のように「加工も判定もせず中身を全部出す」の意味で通じる。コードの名前も `factDump`（`fact-dump.ts`）にそろえた。v0.5.3 の `kumu facts` を使う手順（ai-desktools の照合の子のプロンプト）は書き換えが要るので、リリースノートに書く。
- 台帳をまたぐ出典の集約は `scheme://…` 形式の URL だけに限り、`ref/nonpublic-source` と同じ `sameLink` で決める（Google の文書はファイルの ID、ほかは `#…` と末尾の `/` を除く）。相対パスや会話のメモ（`Interview: weekly sync` のように URL と解釈できるものも）は別の台帳で同じ文字列でも別の出典になりうるので、同じ台帳内だけでまとめる。場所のない出典は題が同じでもまとめない。
- 読めない台帳は飛ばして末尾に出し、探すこと自体は止めない。古い台帳が 1 つ壊れているだけでワークスペース全体を探せなくなるのを避けつつ、黙って落として「前に使っていない」と読み違えるのも避ける。
- ページや文書の本文は探さない。本文は `grep` で足り、台帳だけが「1 件を 1 行にまとめる」の要る構造を持つ。
- 同じ日に `fact-dump`・`fact-search` を `refs-dump`・`refs-search` に改名した（ユーザーと決めた。別名は置かない）。`fact-search` の主な用途は前に使った出典を探すことで、`fact` からは読めない。`ledger-search` は kumu の中でしか定義のない語で、エージェントが書く `references.json`・`references/v1` とつながらない。`source-search` はページの `source`（出典行）と同じ語になる。`references-search` は説明書（スキルの `references/`）を探すとも読める。`refs` は `basis.refs` と同じく出典を指し、`ref/*` の規則が出典と事実の両方を含むので、台帳全体の略として通る。`refs-dump` は照合の単位の事実が名前から消えるが、2 つを同じ台帳を扱う兄弟（`gh pr list`・`gh pr view` のように）として読ませるほうを取った。コードの名前も `refsDump`・`refsSearch`（`refs-dump.ts`・`refs-search.ts`）にそろえた。
- 手元のファイルも台帳をまたいでまとめる（2026-12-11）。ai-desktools の試験で、2 つの台帳が同じ CSV を絶対パスで出典にしたのに 2 行に割れた。絶対パス・`~/`・`file://` はどの台帳から見ても同じファイルを指すので、ファイルが消えていてもパスでまとめる。相対パスは基準が決まっていない（ワークスペースからのパスも書かれる）ので、台帳のフォルダから辿れて在るときだけ、そのファイルの実体（シンボリックリンクを解いたパス）でまとめる。在るかを見ないと、会話のメモと同じ名前のファイルを取り違える。ファイルを読むのは CLI で、`@kumu/core` の検索は `localFile` を受けるだけにした（core は `node:` を読まない）。
