# バリアント比較 HTML（`variants`）と Live Mode（`live`）の要素ピック・比較・ソース反映（計画）

スライドの特定要素（またはページ全体）に対して複数バリアントを実描画＋lint 結果付きで比較し、採用案を元の JSON ソースへ安全に書き戻す仕組みを追加する計画。

- **主用途（チャット完結）:** エージェントが比較用の単一自己完結 HTML を生成し、チャット上でプレビューしつつ `AskUserQuestion` 等でユーザーに選んでもらい、安全にソースへ反映する（**`kumu variants`**）。
- **対話用途（ブラウザ探索）:** ユーザーがローカルプレビュー上で要素を直接ピックし、複数案をその場で切り替えて Accept で書き戻す（**`kumu live`**）。
- **既存 `kumu serve` の保全:** 単純な閲覧・ライブリロード用途の `kumu serve` は読み取り専用のまま変更しない。

---

## 1. 背景と設計判断（Impeccable の仕様との対比）

Impeccable は要素のバリアント比較を次の 2 つの入り口に分けている。

| 観点 | Impeccable `generate` | Impeccable `live` | kumu での対応 |
|---|---|---|---|
| **起点** | チャット（対象と方向性が決まっている） | ブラウザ（画面を見て要素をピック） | **`kumu variants`**（チャット起点） / **`kumu live`**（ブラウザ起点） |
| **案の数** | 1〜8 案（既定 3 案） | 既定 3 案 | 決定論的生成は既定最大 3 案、外部候補は 1〜8 案 |
| **比較方法** | 実ページ文脈で切替・比較 | 同左＋注釈・全体 Steer | 単一 HTML（初期は並べて比較 Grid、クリック/`0`〜`8` でインプレース切替）＋lint 差分＋JSON 差分 |
| **反映** | Accept で元ソースに反映・Discard で破棄 | 同左 | 同一の安全書き戻しエンジン（`baseHash` 楽観ロック・事前コンパイル検証・アトミック書込・Undo/復元） |
| **プレビュー基盤** | 開発サーバへの接続が前提 | 開発サーバへの接続が前提 | **`kumu variants` はサーバ不要の単一自己完結 HTML**（`html_preview` / `file://` で即表示可能）。`kumu live` はローカルサーバ |

### kumu 固有の強み

1. **ソース位置が標準で埋まっている（`SourceOrigin`）:** `scene-svg.ts` が全 SVG ノードに `data-kumu-id`・`data-kumu-path`（RFC 6901 JSON Pointer）・`data-kumu-file` を `rootOrigin()` で出力済み。Composer 展開後の部品も元の JSON 位置を指す。
2. **無破壊インメモリ評価（`VirtualFS`）:** `compileToSceneDetailed` へ渡す `fs` の読み取りを実ファイルの同一性で差し替えることで、ディスクを一切触らずに「特定ファイルの特定 JSON Pointer だけ差し替えた案」をデッキ全体の文脈（テーマ・Composer・章・出典・`spotlight`・リンク）のままコンパイル・SVG 描画・lint できる。
3. **LLM なしの決定論的変換とエージェント作成案の両立:** 宣言的 JSON（`slides/v1`）の構造から「`card` 横並び ↔ `table` ↔ `stat` 群 ↔ `list` ↔ `flow`」等を LLM なしで即座に生成できる一方、エージェントが文言リライトや構成刷新込みで作った任意 JSON 候補も同じパイプラインで比較・反映できる。

### 単純な `kumu serve` との分離方針: 専用コマンド vs `--live` オプション

| 案 | コマンド | 長所 | 短所 |
|---|---|---|---|
| **案 A（推奨）: 専用コマンド分離** | 閲覧専用: `kumu serve`<br>比較 HTML・反映: `kumu variants`<br>ブラウザ対話: `kumu live` | ・`serve` が読み取り専用のまま保たれ、誤って書き込み API や編集 UI を開かない<br>・`agent-first.md` の「1 語 1 義」に沿い、コマンド名だけで役割・権限が判別できる<br>・Impeccable の `live` と語彙が一致し、`kumu live --help` も独立して読める | トップレベルコマンドが 2 つ増える（`variants`, `live`） |
| **案 B: `serve` へオプション付与** | 閲覧専用: `kumu serve`<br>比較 HTML・反映: `kumu variants`<br>ブラウザ対話: `kumu serve --live` | コマンド追加は 1 つ（`variants`）のみ | `serve --help` に閲覧専用と編集可能（書き込み API 付き）の 2 性質が混ざる |

- **既存コマンド名との衝突回避（[agent-first.md](agent-first.md)）:**
  - `compare` はすでに「手元と Google Slides の画像比較」コマンドのため使わない。
  - `apply` をトップレベルコマンドにすると Google への反映（`build`）と誤認され得るため、書き戻しは `kumu variants --apply` として `variants` に閉じる。
- **`kumu html` と `@mats16/kumu/viewer` は変更しない:** 静的プレゼン閲覧用途と公開バンドルの軽量性（`browser.test.ts` のモジュール検査）をそのまま維持する。

---

## 2. 主用途（`kumu variants`）: チャット上 HTML プレビュー ＋ `AskUserQuestion`

### 2.1 エンドツーエンドの流れ

1. **エージェントが複数案を用意して比較 HTML を生成する**
   - **エージェント作成案（Impeccable `generate` 相当 — 文言変更・構成刷新・方向性指定）:**
     ```sh
     kumu variants deck.json --target p03.json#/body/0 --candidates candidates.json --out tmp/v1 --copyright "…"
     ```
     - `--candidates -` で標準入力からも受け取れる（一時ファイル不要）。
     - `--target p03.json`（`#` なし、`pointer = ""`）でページ全体の 3 案比較も可能。
     - `kind: "element"` 単体ファイルを渡したときは `--target` 省略可（既定でルート `""`）。
   - **決定論的自動生成（`--candidates` 省略 — 同じ内容を別コンポーネントへ即変換）:**
     ```sh
     kumu variants deck.json --target p03.json#/body/0 --out tmp/v1 --copyright "…"
     ```
     - kumu 組み込みの `generateVariants` が元要素から最大 3 案を自動生成する。

2. **出力物と stdout サマリ**
   - `<out>/index.html`: サーバ不要・ネット不要の単一自己完結比較 HTML（`kumu html` と同じ厳格 CSP・全案分の WOFF2 フォントサブセット・画像 data URL を埋め込み）。
   - `<out>/manifest.json`: 反映・復元に必要なメタデータ（`deckFile`, `file`, `pointer`, `page`, `baseHash`, `original`, `variants` 各案の `id`・`label`・`description`・`value`・`diagnostics`）。
   - **stdout（機械可読 JSON、`agent-first.md` 準拠の絶対パス）:**
     ```json
     {
       "html": "/abs/path/tmp/v1/index.html",
       "manifest": "/abs/path/tmp/v1/manifest.json",
       "file": "/abs/path/p03.json",
       "pointer": "/body/0",
       "page": 3,
       "baseHash": "sha256:...",
       "original": { "errors": 0, "warnings": 2 },
       "variants": [
         { "id": "v1", "label": "表にまとめる", "description": "3 枚のカードを比較表へ変換", "errors": 0, "warnings": 0, "deltaErrors": 0, "deltaWarnings": -2 },
         { "id": "v2", "label": "指標カード (stat)", "description": "数値を大きく強調した 3 列配置", "errors": 0, "warnings": 0, "deltaErrors": 0, "deltaWarnings": -2 },
         { "id": "v3", "label": "番号付きリスト", "description": "縦方向に手順として整理", "errors": 0, "warnings": 1, "deltaErrors": 0, "deltaWarnings": -1 }
       ],
       "rejected": []
     }
     ```
   - 候補のうち一部がコンパイルに失敗した場合:
     - `--candidates` 省略（自動生成）時: 壊れた案は黙って除外し、通った案だけ出す（1 件もなければ理由を添えて `KumuError` で止める）。
     - `--candidates` 明示時: 壊れた案は `rejected: [{ id, label, error }]` に記録し、有効案が 1 件以上あれば比較 HTML を出力、全案失敗なら直し方付きの `KumuError`（終了コード 2）で止める。

3. **チャット上での HTML プレビュー表示（`html_preview` / `html_render` 等）**
   - **初期表示は「並べて比較（2 列 Grid）」:** チャット上で静止画レンダリング（`html_render`）や初回表示を見ただけで、`Original` と `案 1`〜`案 N` のレイアウト差・余白・lint バッジ（`error` / `warn` と元案からの増減 `↓2`）が一目で分かる。
   - **インタラクティブ操作:**
     - 任意のカードをクリック（またはタブ・`0`〜`8`・`[`/`]` キー）すると、**インプレース拡大表示**に切り替わり、同じ位置・倍率のまま瞬時にフリップ比較できる。
     - **対象ハイライト枠の ON/OFF（`H` キー）:** 差し替えた要素（`data-kumu-path` 一致・配下）の境界を淡い枠で示し、どこが変わったかを視覚的に分かりやすくする。
     - **lint 指摘一覧＆JSON 差分:** 折りたたみパネルで各案の指摘詳細と置換前後 JSON を確認できる。

4. **`AskUserQuestion` での確認 → 安全なソース反映**
   - エージェントは stdout JSON の `label`・`description`・lint 差分をもとに `AskUserQuestion` でユーザーへ選択を求める（例: `v1: 表にまとめる（warn 0, -2）` / `v2: ...` / `変更しない`）。
   - 採用案が決まったら、エージェントが 1 コマンドで書き戻す：
     ```sh
     kumu variants deck.json --apply tmp/v1/manifest.json --variant v1 --copyright "…"
     ```
   - 元に戻したいときは `--variant original` で復元できる（`baseHash` 検証付き）。
   - エージェントが手動で JSON ファイルを書き換える必要がないため、タイポ・フォーマット崩れ・スキーマ違反が起きない。

### 2.2 `--candidates` の入力形式と `--target` の記法

- **`--target <file>[#<pointer>]`:** `formatOrigin`（`packages/core/src/origin.ts`）と同じ表記に揃える（例: `p03.json#/body/0`、`p03.json#/body/0/items/1`、`p03.json`）。相対パスは `deck.json` のディレクトリ基準で解決し、見つからなければカレントディレクトリ基準も確認して一意解決する。
- **`--candidates <file|->`:** 最小の JSON 配列 1 形式に統一する（1〜8 件）。
  ```json
  [
    { "id": "table", "label": "表にまとめる", "description": "3 項目の違いを一覧化", "value": { "type": "table", "rows": [["項目", "内容"], ["A", "..."]] } },
    { "label": "指標カード", "value": { "type": "row", "items": [] } }
  ]
  ```
  - `label`（必須・非空文字列）、`value`（必須・置換 JSON）、`id`（任意・省略時は `v1`, `v2`, …。`original` は予約語として拒否）、`description`（任意）。
- **排他ルール（`checkFlags` で読み込み前に検証）:**
  - `--out` と `--apply` はどちらか 1 つ必須（`render` の `--out` / `--base64` と同じ規約）。
  - `--apply` 指定時は `--variant <id>` が必須、`--target` / `--candidates` は指定不可。
  - `--out` 指定時は `--variant` は指定不可。

---

## 3. 対話用途（`kumu live`）: ブラウザ要素ピック・比較・即反映

単純な `kumu serve` とは別に、対話セッション用の **`kumu live <deck.json> [--port 8080] [--no-open]`** を設ける。

### 3.1 ブラウザ上の操作フロー

1. **要素ピック（Pick）:**
   - 画面右下の **「要素を選ぶ（V）」** ボタンまたは `V` キーでピックモードへ入る。
   - マウス移動でポインタ直下の `[data-kumu-path]` を検出し、要素矩形のハイライト枠＋ラベル（例: `card · p03.json#/body/0/items/1`）を表示。
   - クリックで確定し、比較パネルを開く。
   - **階層パンくず（Breadcrumb）:** `row` / `grid` / `stack` / `frame` は自身では SVG 図形を持たないため、`page > body[0] (row) > items[1] (card)` のパンくずを出し、親コンテナをクリックすると配下全 SVG ノードの合算矩形へハイライトが広がり、「カード横並び ↔ 表 / stat / リスト」の比較に 1 クリックで移れる。
   - **チャット連携用の場所コピー:** 選択中の `--target` 表記（例: `p03.json#/body/0`）をワンクリックでコピーでき、ブラウザで見つけた要素をそのままチャットへ渡して `kumu variants` に繋げるハイブリッド運用もできる。
   - **既存ビューアー操作との非干渉:** ピック中・比較中はキャプチャフェーズでスライド領域のポインタ・キー操作を Live 側が受け止め、`viewer.ts` のクリックページ送りやショートカットと競合させない。`Esc` で終了。
2. **複数バリアント比較（Compare）:**
   - `kumu variants` と **完全に同じ比較 UI** を共有する。
   - `kumu live` ではスライドを 1 枚見ている文脈なので、初期表示は **インプレース切替**（元スライド枠の上にプレビュー SVG を重ね、`0`〜`8`・`[`/`]` でリロードなし切替）、`G` ボタンで **並べて比較（2 列 Grid）** へ切り替えられる。
3. **ソース反映（Accept）・破棄（Discard）・元に戻す（Undo）:**
   - **反映（Accept）:** `POST /api/live/apply` で安全な書き戻しを実行。`serve` の再ビルド＋SSE `reload` で更新結果が反映され（`#pN` 維持）、リロード後も `/api/live/state` から取得した直近 Undo トースト（**「元に戻す」**）を表示する。
   - **破棄（Discard）:** ディスクに触れず元表示へ戻す。
4. **エージェント双方向連携 HTTP API（Impeccable Live 協業パス）:**
   - ブラウザで要素ピック＋メモ入力 → エージェントが `GET /api/live/selection` で取得 → `POST /api/live/proposals` で任意 1〜8 案を投入 → SSE `event: proposal` でブラウザに比較 UI が自動オープン → ユーザーが Accept/Discard → エージェントが `GET /api/live/proposals/:id?wait=1` で結果回収。

### 3.2 `kumu live` のローカル HTTP API と SSE

| メソッド・パス | 概要 |
|---|---|
| `GET /live.js` | Live Mode ブラウザクライアント（`LIVE_JS`） |
| `GET /api/live/state` | 現在の状態（`deckFile`, `pages`, `selection`, `proposal`, `canUndo`, `error`） |
| `GET /api/live/inspect?file=…&pointer=…&page=…` | 対象 JSON、パンくず `ancestors`、`editable`（不可なら日本語理由）、`baseHash`、`target` 表記 |
| `POST /api/live/variants` | `{ file, pointer, page }` → 決定論的バリアント＋`VirtualFS` 評価結果（SVG・差分 WOFF2・lint） |
| `GET / POST / DELETE /api/live/selection` | ブラウザ選択中の要素＋指示メモの参照・更新・解除 |
| `POST /api/live/proposals` | エージェントから 1〜8 案を投入（`VirtualFS` 事前検証＋SSE `event: proposal` 配信） |
| `GET / DELETE /api/live/proposals/:id` | 提案の状態（`pending` / `accepted` / `discarded`）取得・破棄（`?wait=1&timeout=60000` 対応） |
| `POST /api/live/apply` | `{ file, pointer, value, baseHash, proposalId?, variantId? }` の安全書き戻し＋Undo 記録 |
| `POST /api/live/undo` | 直前の `apply` を復元（外部変更があれば 409） |

SSE（`/events`）は既存 `data: reload\n\n` をそのまま保ち、Live 用に名前付きイベント（`event: proposal`, `event: selection`, `event: applied`）のみ足す。

---

## 4. 決定論的バリアント生成（`packages/slides-core/src/variants.ts`）

純粋関数 `generateVariants(element: unknown): ElementVariant[]` として `slides-core` に置く（browser-safe・`node:` なし）。

### 設計原則

- **情報無欠損:** 見出し・本文・数値・印を削らない。結合セル表（`colspan`/`rowspan`）、`itemPitch` 付きカード、複雑な `arrow` を含むコンテナ等、安全に変換できない構造はスキップする。
- **重複排除＋コンパイル保証:** 元と同一 JSON・重複案を除外し、サーバ側の `VirtualFS` コンパイルを通過した上位最大 3 案を提示する。
- **`id` 保全:** 元要素の `id` は置換後のトップ要素へ引き継ぐ。子要素の `id` が `arrow` / `spotlight` から参照されていて壊れる案は `VirtualFS` コンパイル検証で自動的に弾かれる。

### 変換カタログ

| 対象要素 | 生成候補（優先順、コンパイル通過の上位最大 3 案） |
|---|---|
| **`row` / `grid`（全子が `card`、2〜6 個）** | ① `table` 化（`title`＋`text`/`items` を比較表へ） ② `stat` 並び化（各カードから代表数値＋単位が抽出できる場合） ③ `list` 化 ④ 配置・面構成切替（`row` ↔ 2 列 `grid` / `stack`、`PANEL` 面統一、`accentBar` 統一） |
| **`row` / `grid`（全子が `stat`、2〜6 個）** | ① `card` 並び化 ② `table` 化 ③ `INVERSE` / `PANEL` 強調 ④ `align`（`left` ↔ `center`）または `row` ↔ `grid` 切替 |
| **`row` / `grid` / `stack`（汎用コンテナ）** | ① `row` ↔ `stack` ↔ 2 列 `grid`（子 2〜6 個） ② `row` の `arrows: true` 切替（2〜4 個） ③ 2 列 `row` の比率切替（`[2, 1]` / `[1, 2]` / 均等） |
| **`table`（結合なし、データ行 2〜6 行）** | ① `card` 並び化（2〜3 行は `row`、4〜6 行は 2 列 `grid`） ② `list` 化（2 列または `headerColumn` あり） ③ 罫線・縞切替（`borders: "grid"` / `"none"`、`zebra` 反転） |
| **`list`（項目 2〜6 個）** | ① `card` 並び化（`num`/`icon` 付き `row` / 2 列 `grid`） ② `flow` 化（2〜5 項目の短い見出し） ③ `table` 化（`title`＋`text`） ④ 印スタイル切替 |
| **単一 `card`** | ① `PANEL` 面 ② 左 `accentBar`（四角化） ③ `INVERSE` 濃い強調 ④ `list` 化（`items` あり時） |
| **単一 `stat`** | ① `INVERSE` 濃い強調 ② `PANEL` 面 ③ `align` 反転 ④ `card` 化 |
| **`flow`（ノード 2〜5 個）** | ① 番号付き `list` 化 ② 矢印付き `row`（`card` 並び、直列構成時） |
| **`text`** | ① `PANEL` カード化 ② `accentBar` コールアウト化 ③ `list` 化（箇条書き `- ` 複数行） ④ `INVERSE` カード化 |
| **`bars`** | ① `horizontal` 反転（単一系列・`lineChart` なし） ② `ticks` 反転 ③ `table` 化 |
| **`image`** | ① `fit` 反転（`contain` ↔ `cover`） ② `borderColor: "RULE"` 切替 |
| **その他（`page`・`code`・`gantt`・カスタム部品等）** | 組み込み変換が 0 件でも、`--candidates` によるエージェント案比較・`kumu live` ピック・パンくず・JSON 確認・安全書き戻しはすべて利用可能 |

---

## 5. アーキテクチャ・パッケージ境界・CSP / フォント対応

`packages/cli/test/boundaries.test.ts` の依存 DAG と、単体バイナリ（`bun build --compile`）・npm パッケージ（Node 24）の両立を守る。

```
@kumu/core/origin
  └─ RFC 6901 JSON Pointer 解決・不変更新・祖先列挙（プロトタイプ汚染防御付き、browser-safe）

@kumu/slides-core/variants
  └─ generateVariants（純粋関数、browser-safe、node: なし）

@kumu/cli
  ├─ src/variants.ts         … 共通コア: inspectTarget / evaluateVariants / renderCompareHtml / applyVariantPatch
  ├─ src/compare-ui.ts       … 比較 UI 共通モジュール（Grid / インプレース切替 / ハイライト / lint / JSON 差分）
  ├─ src/variants-client.ts  … 静的比較 HTML 用エントリー（サーバ不要、compare-ui.ts のみ）
  ├─ src/live-client.ts      … kumu live 用エントリー（ピック・パンくず・メモ・SSE・Accept/Undo + compare-ui.ts）
  ├─ src/live-client.gen.ts  … gen_live.ts が生成する VARIANTS_JS / LIVE_JS 文字列定数（単体バイナリ・Node 対応）
  ├─ src/live.ts             … kumu live の HTTP ルート・セキュリティガード・Undo・提案セッション管理
  ├─ src/serve.ts            … 既存 servePreview に任意の内部フック追加（既存 kumu serve / kumu-docs は無変更）
  ├─ src/slides.ts           … COMMANDS / USAGE に variants・live を追加
  └─ tools/gen_live.ts       … viewer.gen.ts と同じ生成方式（鮮度テスト付き）
```

### CSP・書体サブセット・評価速度

- **厳格 CSP 準拠:** 比較 HTML（`variants`）も `live.js` も、`viewer.ts` と同じく CSSOM（`el.style`）＋`DOMParser` のみで構成し、`'unsafe-inline'`・`innerHTML`・外部 CDN を使わない。`kumu variants` が出す `index.html` は `default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; font-src data:; img-src data:` で完結する。
- **WOFF2 フォントサブセット:**
  - `kumu variants` の比較 HTML では、元ページ＋全バリアントで使われる文字・ウェイトの和集合を 1 度だけサブセット化して `@font-face` に埋め込む（エージェント生成の新規文字や新規ウェイトでも豆腐にならない）。
  - `kumu live` の動的プレビュー応答では、元ページに不足する文字・ウェイトだけを差分 WOFF2 として返し、ブラウザ側で `new FontFace(...)` → `document.fonts.add(...)` してから描画する（`font-src data:` のまま完結）。
- **評価速度:** `prepareDeck` はデッキ整合性のため全体を通しつつ、`resolveTextLayout` と `renderScenePageToSvg` は対象 1 ページのみに限定し、`LiveSession` ではフォント・不変画像をキャッシュする。

---

## 6. ソース書き戻しの安全性とエッジケース

`kumu variants --apply` と `kumu live` の `POST /api/live/apply` は**同一の `applyVariantPatch` 関数**を使い、以下のガードを必ず通す。

1. **編集対象ファイルのホワイトリスト:** `meta.pageFiles`・`meta.pageBases`・`kind: "element"` 単体ファイルに含まれるページ／要素 JSON のみ許可。テーマファイル（`theme_file`）・`references_file`・インラインテーマ・デッキ外のパスは拒否する。
2. **JSON Pointer の安全検証:** `__proto__`・`constructor`・`prototype` を含むパス、配列の範囲外・非整数インデックス、存在しない親パスを拒否する。
3. **ルートメタキーの保持:** `kind: "element"` 単体ファイルやページファイルのルート（`pointer === ""`）を置換するとき、置換値に `apiVersion`・`kind`・`$schema` が省略されていれば元ファイルから自動で引き継ぐ。
4. **`baseHash` 楽観的ロック＋事前コンパイル検証＋アトミック書き込み:**
   - 対象ファイルの現在 SHA-256 が `baseHash` と不一致なら停止（CLI は `KumuError`、HTTP は `409 Conflict`）し、並行編集の上書きを防ぐ。
   - 書き込み前に `VirtualFS` でデッキ全体のコンパイルを通し、スキーマ違反・リンク切れ・`spotlight.focus` ID 欠落があれば書かずに止める。
   - 元ファイルのインデント（タブ / スペース幅）と末尾改行を検出して維持し、同一ディレクトリ内の一時ファイルへ書いて `renameSync` でアトミックに置換する。
   - Undo / `--variant original` 復元時も直後ハッシュ照合を行い、後から手動編集が入っていれば止める。
5. **ローカル HTTP ガード（`kumu live` のみ）:**
   - `Host` は `127.0.0.1:<port>` / `localhost:<port>` のみ許可（DNS Rebinding 対策）。
   - `POST` / `DELETE` は `Origin` がある場合に同一オリジンのみ許可し、`POST` は `Content-Type: application/json` 必須（別タブからの CSRF 遮断）。
6. **Spotlight ページの扱い:** 背景側要素の `data-kumu-file` は `base` ファイルを指すため、UI・manifest ともに実際の編集先ファイル名を明示する。

---

## 7. しないこと（今回のスコープ外）

- **Impeccable の `Tune` スライダー相当の連続パラメータ微調整:** kumu はテーマ固定の角丸・フォント・色ロールで統一感を保つ設計のため、自由な余白・強調スライダーは持たせず、要素構造の差し替えとパンくずによる粒度切替に徹する。
- **LLM API の直接呼び出し・内蔵:** モデル選択や認証を持たせず、エージェントが `--candidates` または `/api/live/proposals` で案を渡す構成にする。
- **自由座標のドラッグ＆ドロップ編集・WYSIWYG テキスト直接編集・音声指示:** 宣言的自動レイアウトを壊さないため対象外。
- **`kumu-docs`（文書）対応:** 対象はスライド（`slides/v1`）のみ。`docs` が `variants` / `live` に渡された場合はスライド専用コマンドである旨を案内して止める。
- **Google Slides への直接反映・複数ファイル同時パッチ:** 書き戻しは 1 ファイル・1 JSON Pointer 単位のローカル JSON のみ（Google 反映は既存の `kumu build`）。
- **`kumu serve`（既存）・`kumu html`・`@mats16/kumu/viewer` の変更:** 既存の閲覧・単一 HTML 出力・公開 API は変えない。

---

## 8. 変更対象ファイルと実装ステップ

フェーズ 1（共通コア＋主用途 `kumu variants`）とフェーズ 2（`kumu live`）を積み上げる形で実装する。

### フェーズ 1: 共通コアと `kumu variants`（チャット HTML プレビュー＋`AskUserQuestion`＋安全反映）

1. **JSON Pointer ユーティリティ** (`packages/core/src/origin.ts`, `packages/core/test/origin.test.ts`)
   - `unescapePointerToken`, `parsePointer`, `getAtPointer`, `setAtPointer`, `ancestorPointers`（プロトタイプ汚染・配列境界防御付き）。
2. **決定論的バリアント生成器** (`packages/slides-core/src/variants.ts`, `packages/slides-core/test/variants.test.ts`)
   - 4 節の変換カタログを実装し、各変換結果が `compileDeck` でスキーマ・レイアウト通過することと非対象構造の安全スキップを検証。
3. **共通評価・比較 HTML・安全書き戻しエンジン** (`packages/cli/src/variants.ts`, `packages/cli/src/compare-ui.ts`, `packages/cli/src/variants-client.ts`, `packages/cli/tools/gen_live.ts`, `packages/cli/src/live-client.gen.ts`)
   - `inspectTarget`, `evaluateVariants`, `renderCompareHtml`（初期 Grid＋インプレース切替＋ハイライト＋lint 差分＋JSON 差分、厳格 CSP＋WOFF2 サブセット埋め込み）、`applyVariantPatch`（ホワイトリスト・`baseHash`・`VirtualFS` 事前検証・メタキー保持・フォーマット保持アトミック書込）を実装。
4. **CLI 組み込み（`kumu variants`）** (`packages/cli/src/slides.ts`, `packages/cli/src/cli.ts`, `packages/cli/test/cli-args.test.ts`, `packages/cli/test/variants.test.ts`)
   - `COMMANDS.variants`・`USAGE`・排他チェック（`--out` vs `--apply`＋`--variant`）を追加し、ユニット・統合テストを作成。

### フェーズ 2: `kumu live`（ブラウザ要素ピック＋その場比較・Accept/Undo＋エージェント協業 API）

5. **サーバ拡張と Live セッション** (`packages/cli/src/serve.ts`, `packages/cli/src/live.ts`, `packages/cli/src/slides.ts`)
   - `servePreview` に任意の内部フックのみ追加（既存 `kumu serve` / `kumu-docs` は無変更）。
   - `createSlidesLive`（`/api/live/*` 全ルート、ローカルセキュリティガード、差分 WOFF2 フォント、Undo スタック、提案セッション＋`?wait=1`）を実装し、`kumu live` として登録。
6. **Live ブラウザクライアント** (`packages/cli/src/live-client.ts`, `packages/cli/tools/gen_live.ts`, `packages/cli/src/live-client.gen.ts`)
   - `compare-ui.ts` を再利用しつつ、要素ピック（`V`）・ハイライト枠・階層パンくず・`--target` コピー・指示メモ・Accept / Discard / Undo トースト・SSE `event: proposal` 自動オープンを実装。
   - 生成物鮮度テストを追加し、`packages/cli/test/boundaries.test.ts` で `*.gen.ts` を除外対象へ揃える。
7. **スキル更新・E2E 検証**
   - `skills/kumu-slides/SKILL.md` に `kumu variants`（チャットプレビュー＋確認＋`--apply` の使い方とコスト）と `kumu live`（対話探索と HTTP API）を [agent-first.md](agent-first.md) に沿って追記。
   - `packages/cli/test/live-mode.test.ts`: HTTP API・競合 409・CSRF/DNS Rebinding/テーマ保護 403・壊れた JSON 400・`kind: "element"` メタキー保持・SSE・Undo をテスト。
   - Chrome ブラウザ統合テスト（比較 HTML の Grid/切替、`kumu live` のピック → パンくず → 比較 → Accept → リロード後 Undo）。
   - `bun test`・`bunx tsc --noEmit -p .`・`bun run test:node`・`bun run build:bin` をすべて通す。

---

## 9. レビュー時の確認項目

実装に進む前に、以下の 4 点を確認したい（いずれも推奨初期値を本文へ反映済み）。

1. **コマンド構成（1 節・2 節・3 節）:**
   - 推奨: 既存 `kumu serve` は無変更のまま、**`kumu variants`**（比較 HTML 生成＋`--apply` 書き戻し）と **`kumu live`**（ブラウザ対話サーバ）の 2 つの専用コマンドを設ける。
   - 代替: `kumu live` だけ **`kumu serve --live`** にする案でも実装コストはほぼ同じ。どちらが好みか。
2. **比較 HTML（`kumu variants`）の初期表示（2.1 節）:**
   - 推奨: チャット上の `html_preview` / `html_render` で一目で全案を見比べられるよう **「並べて比較（2 列 Grid）」を初期表示**とし、クリックや `0`〜`8` キーで **インプレース拡大切替** に入る（一方 `kumu live` はインプレース切替が既定）。
3. **実装の進め方（8 節）:**
   - フェーズ 1（`kumu variants`）とフェーズ 2（`kumu live`）をまとめて一気に実装してよいか、フェーズ 1 完了時点で一度チャット上プレビューの実物を見てからフェーズ 2 に進むか。
4. **決定論的バリアント生成の対象範囲（4 節）:**
   - `card` 並び ↔ `table` ↔ `stat` 並び ↔ `list` ↔ `flow` の相互変換と単体要素の強調切替を中心に、過不足がないか。

## 10. 実装時の選択（2026-12-09）

レビューでの判断に従い、閲覧専用の `kumu serve` を無変更のまま保ち、**`kumu variants`**（単一比較 HTML＋`--apply` 安全反映）と **`kumu live`**（ブラウザ対話サーバ）の 2 つの専用コマンドへ分離して実装した。

- **共通コア:** `packages/core/src/pointer.ts`（RFC 6901 JSON Pointer 読み書き・祖先列挙・プロトタイプ汚染防御）、`packages/slides-core/src/variants.ts`（決定論的変換）、`packages/cli/src/variants.ts`（`VirtualFS` 評価・WOFF2 サブセット・単一比較 HTML 生成・`baseHash` 楽観ロック＋事前検証＋インデント保持アトミック書込）、`packages/cli/src/compare-ui.ts`（Grid / インプレース切替 / ハイライト / lint / JSON 差分 UI）を両コマンドで共有。
- **配布と境界:** `packages/cli/tools/gen_live.ts` が `VARIANTS_JS` と `LIVE_JS` を `packages/cli/src/live-client.gen.ts` へ事前バンドルし、単体バイナリ・Node 24 npm パッケージの両方で外部ファイル読込なしに動作する。`kumu html` と `@mats16/kumu/viewer` および既存 `fixtures/` は無変更。
- **安全復元:** `kumu variants --apply` 時に `manifest.json` へ `lastApplied` ハッシュを記録し、`--variant original` での元復元時も外部編集による上書き事故を防ぐ。


### レビュー後の実ファイル識別

ページの参照文字列は、`realpath` がシンボリックリンクをたどる前に `resolve` で短縮しない。検査は元の参照を保持し、候補評価と保存前検証は同じ実体を指す読み取りだけを差し替える。字面を正規化したキーでは `link/../page.json` と別ファイルを混同するため、比較用の上書きも実体で照合する。保存と Undo は実体のパスを使い、元のシンボリックリンクを残す。

## 追補: Agent への指示と注釈（2026-12-10）

メモ共有は選択状態を更新するだけで Agent が受信できなかったため、選択と指示を分離する。指示は ID ごとにキューへ保存し、live-poll が注釈 PNG と JSON を明示した出力先へ保存した後に received を返す。処理完了の ack までは再取得できる。UI は queued / received / completed を区別する。汎用 CLI から任意のチャットを起動するのではなく、利用中の Agent が受信コマンドを処理する。利用手順は kumu-slides スキルに記載する。

Impeccable 4.13.1 の Live Mode を一時静的ページで起動し、要素選択、クリックによる位置付きコメント、ドラッグによる線、Generate variants の操作を確認した。実際の live-poll に comments、strokes、screenshotPath が届いた。kumu では比較中の案に対し同じ操作を提供し、サーバーが保持する評価済み SVG とフォントから注釈画像を生成する。ブラウザーから任意の SVG を受け取らない。座標はスライド全体の 0〜1、指示には元の原稿・表示中の案・baseHash を含む。指示だけでは案を反映しない。

指示と提案は Live サーバーのメモリー内にあり、再起動では失われる。指示は未完了 20 件、コメント 50 件、線 100 本を上限にし、超過時は明示的に停止する。Agent の受信を要することをスキルと待機表示で伝える。
