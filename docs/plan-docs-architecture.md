# 計画: Docs のアーキテクチャ刷新とローカルレンダリング

状態: v5 を実装済み（2026-12-08）。以下は実装時の設計判断とチェックポイント。旧 `packages/docs` は `packages/docs-core` と `packages/docs-google` に分割し、CLI は `packages/cli/src/docs.ts` へ移した。

## 実装結果

- Step 1〜6（5a・5b を含む）を実装した。
- `doc.json` + Markdown → `DocumentIR` → 画像寸法解決 → `SceneDeck<"resolved">` → 共通 SVG / WebP / HTML / Viewer の流れを追加した。Google Encoder は同じ `DocumentIR` を直接読み、Google 側にフロー文書として組む。
- `docs-core` は `@kumu/core` のみ、`docs-google` は core / google / docs-core のみに依存する。パッケージ境界テストで検査する。
- Google Docs の行送りを主要 4 書体で実測し、段落間余白が max になることも確認した。数値は [測定記録](docs-layout-measurements.md) を参照。A4 Viewer の表示とページ送りは Headless Chrome で確認した。
- `fixtures/docs/expected/` は入力メタ情報・型付き blocks・位置付き warnings のみを更新し、Google への要求列（batches）は更新前と完全一致。Slides のページハッシュと appProperties キーも維持した。
- 全体テスト、型検査、Node パッケージの tarball 実行検証、スキル形式検査を通過。実 Google 結合テストは `KUMU_TEST_DRIVE_FOLDER_ID=root` で 2 件成功し、作成した文書は終了時にゴミ箱へ移動した。
- レイアウト lint は warn のみ。ローカル PDF、Google との改ページ完全一致、fresh agent による `body` / `files` の命名比較は未実施。

## 前提とゴール

- **前提:**
  - 正式リリース前の v0.x であり、旧 `doc.md`（YAML front matter 付き単一ファイル）の後方互換・移行コードは置かない。
  - **進め方:** Step 1〜6（5a・5b を含む 7 チェックポイント）に分けてコミットを積み上げ、**最終的には単一の PR** にまとめる（各ステップ末で `bun test` と `bunx tsc --noEmit -p .` を通し、ファイル移動コミットと編集コミットを分ける）。
- **方針:** `slides` のアーキテクチャ刷新（[plan-zero-based-architecture.md](plan-zero-based-architecture.md)）で確立した **型付き IR・依存注入・共通レンダラー** を `docs` にも適用する。ただし `docs` は固定キャンバスではなく **フロー文書（自動改ページ）** であるため、無理に `slides` と同じ 1 層 IR には押し込めず、用途に合わせて 2 層 IR とする。
- **ゴール:**
  1. 入力を **`doc.json`（上位マニフェスト）＋ `body`（Markdown ファイル列）** へ刷新し、スキーマ検証・`SourceOrigin`・CLI ルーティングを `slides` と揃える。
  2. `@kumu/docs` の責務を **環境非依存コア（`@kumu/docs-core`）** と **Google Docs / 外部プロセス層（`@kumu/docs-google`）** に分離する。
  3. **`DocumentIR` → 非同期画像寸法解決 → Paginator → `SceneDeck`** により、既存の描画基盤（`@kumu/slides-render` の SVG / WebP / 単一 HTML / Viewer）を共用した **Google 非依存のローカルレンダリングとオフライン Lint** を実現する。

---

## 1. 入力フォーマット: `doc.json` + `body`（単一 vs 複数 Markdown の整理）

### 1.1 単一 Markdown か、複数 Markdown に分けるか

設計上の論点は **「メタデータの置き場（front matter vs JSON）」** と **「本文のファイル粒度（単一 `.md` vs 章ごとの `.md`）」** の 2 軸に分かれる。

- **メタデータは `doc.json` に分離する:**
  - 現行の [packages/docs-core/src/md.ts](../packages/docs-core/src/md.ts) は簡易 YAML パーサー（文字列と 1 段の配列のみ）を自前実装しており、ネスト構造（表紙の行・左語・ロゴなど）や未知キーの `nearKey` 候補提示、`@kumu/core/schema` による単一スキーマ検証と相性が悪い。
  - 上位を JSON にすることで、`slides` の `deck.json` と同じスキーマ検証・`kumu schema`・`apiVersion` ルーティングに統一できる。また本文 `.md` が純粋な Markdown になる。
- **本文のファイル粒度は `body: string[]` で両方に対応する:**
  - **単一 Markdown が有利な場面（2〜5 ページ程度の短い文書）:** 全体構造や用語の一貫性を 1 ファイルで俯瞰・検索でき、ファイル移動のオーバーヘッドがない。Google Docs 自体も 1 本のフロー文書なので、短文では `body: ["body.md"]` の 1 ファイル構成が最も自然。
  - **複数 Markdown が有利な場面（10 ページ超の計画書・RFP・テンプレート文書）:** AI エージェントが 1 章だけを編集するときのコンテキスト消費と編集ミスを抑えられ、章単位の並列執筆や `doc.json` 上での章の並び替え・除外（テンプレート運用）が容易になる。
  - `body` を文字列配列に統一しておけば、**コンパイラのコードパスは 1 本のまま**で、短文は `["body.md"]`、長文は `["01-summary.md", "02-background.md", ...]` と用途に応じて使い分けられる（[agent-first.md](agent-first.md) の「効果とコストを書いて選択を委ねる」方針にも一致）。

### 1.2 語彙の整理（1 語 1 意味）

現行の語彙衝突を `slides` と対称に解消する。

- **`sections` は使わず `body` にする:** `docs` ではすでに「節」が H1 見出しの区切りを指す（[packages/docs-google/src/check.ts](../packages/docs-google/src/check.ts) の `conform`・`omit`・`skeleton`）。同じ `doc.json` 内で `sections` がファイル、`omit: ["付録"]` が見出しの節を指すと 1 語 2 意味になるため、本文 Markdown ファイル配列のキー名は `cover` / `title` に対する本文を示す **`body`** とする（`files` のように画像まで含みそうな曖昧さも避ける）。
- **`doc.json` と `document.json` を分ける:** 現行 `kumu-docs check` は Google Docs API（`documents.get`）の生 JSON を `doc.json` として書き出している（[packages/cli/src/docs.ts](../packages/cli/src/docs.ts)）。入力マニフェストを `doc.json` とし、Google API ダンプは `slides` の `presentation.json` と対称な **`document.json`** に改名する。

| 役割 | `slides` | `docs`（刷新後） |
|---|---|---|
| 入力マニフェスト | `deck.json` | **`doc.json`** |
| 本文ファイル | `pages: ["*.json"]`（1 ファイル = 1 ページ） | **`body: ["*.md"]`**（ファイル境界で改ページしない） |
| Google API の生 JSON | `presentation.json`（Slides の `Presentation`） | **`document.json`**（Docs の `Document`） |
| `lint` の Google 側指定 | `--presentation <デッキ>` | **`--document <文書>`** |

### 1.3 `doc.json` のスキーマと制約

`@kumu/core/schema`（`SchemaType`）で単一定義する。既存の snake_case（`cover_left`, `skeleton_ok`）は camelCase に統一する。

```jsonc
{
  "apiVersion": "docs/v1",
  "kind": "document",
  "name": "Lakebase の導入の検討｜Internal Only",
  "theme": "standard",             // 省略可（既定 standard または --default-theme）
  "lang": "ja",                    // 省略可（既定 "ja"）
  // 表紙を使う場合（表紙の直後に自動改ページ。title / subtitle とは排他）
  "cover": {
    "lines": ["Lakebase の導入の検討", "提案書"],
    "left": "Acme 株式会社",
    "logo": "logo.png"             // 省略時は --logo の値を使う
  },
  // 表紙なしで 1 ページ目先頭に題・副題を置く場合（cover とは排他）
  // "title": "Lakebase の導入の検討",
  // "subtitle": "2026 年 12 月 8 日",
  "body": [
    "01-summary.md",
    "02-background.md"
  ],
  // テンプレート運用メタ（任意）
  "template": "poc_plan",
  "source": "https://docs.google.com/document/d/...",
  "omit": ["付録"],
  "skeletonOk": [{"section": "導入スケジュール", "reason": "お客様要望により 2 節へ分割"}]
}
```

- **機密区分の扱い（既存決定の維持）:** [plan-page-badges.md](plan-page-badges.md)（6 節）の決定どおり、`classification` のような専用キーは作らず、**`name` 末尾の `｜Internal Only` / `｜Confidential` からフッターへ付ける現行の決まり（`write.ts` の `footerText`、`cli.ts` の `d.name.split("｜")[0]` 照合）をそのまま維持する。**
- **`cover` と `title`/`subtitle` は排他:** `cover`（表紙ページあり）と `title`/`subtitle`（表紙なしで 1 ページ目先頭に題を置く）は代替関係であるため、両方書かれた場合はスキーマ検証で `KumuError` にして止める。`title` なしで `subtitle` のみを書いた場合もエラーとする。
- **改ページの扱い:** `doc.json`（および `body` のファイル境界）には改ページ指定を持たせない。明示的な改ページは Markdown 内の `\newpage` で表現し、それ以外はレンダラー（Google Docs / ローカル Paginator）が自動改ページする。
- **`body` のルールとファイル境界の挙動:**
  - 1 件以上の `.md` パス（`doc.json` のディレクトリからの相対パス）。同じファイルの重複指定はエラーで止める（`slides` の `pages` と同じ）。
  - **ファイルの終わりで段落・箇条書き・引用・表を必ず閉じる**（次ファイルへブロックを跨がない）。
  - **`表: ...` の行がファイル末尾にあれば現行どおり警告**を出し、次ファイルの先頭にある表とは結び付けない（`図: ...` も同様にファイル境界を跨がず通常の段落とする）。
  - **図番号（`図 1`・`図 2`…）と表番号（`表 1`・`表 2`…）はファイルをまたいで文書全体で連番を継続する。**
  - 各 `.md` ファイルには front matter を置かない（先頭に `---` で囲まれた front matter があれば、`doc.json` へ移すよう案内する `KumuError` で止める）。
  - **画像パスと `mermaid/` の解決基準:**
    - 各 `.md` 内に書いた相対画像パス（`![題](img.png)`）は **その `.md` ファイルのフォルダからの相対パス** で解決し（エディタの Markdown プレビューと一致させる）、見つからなければ `--assets` フォルダを順に探す。
    - `doc.json` 内の `cover.logo` の相対パスは **`doc.json` のフォルダからの相対パス** で解決し、見つからなければ `--assets` を探す。
    - `mermaid` ブロックから生成する PNG のキャッシュ先（`mermaid/<hash>.png`）は、章フォルダへ散らさないため **`doc.json` のフォルダ直下の `mermaid/` に固定** する。
    - **`DocumentIR` に保持するパスの形:** `doc.json` のフォルダ以下で見つかった画像（`.md` からの相対解決・`cover.logo`・`mermaid/<hash>.png`）は、期待値（`fixtures/docs/expected/`）がマシンごとに変わらないよう **`doc.json` のフォルダからの相対パス** で持ち、Google に貼るとき（`carry`）とページ分割前に寸法を読むとき（`resolveImageSizes`）に `doc.json` のフォルダ基準で絶対パスへ直す。`--assets` フォルダから見つかった画像は現行（`doc.ts` の `asset()`）と同じく **絶対パス** で持つ（`https://` URL は URL のまま保持し、SVG URL のみ `wsrv.nl` PNG 変換）。
  - 本文の Markdown 記法（`#`〜`###`、段落、`**太字**` / `***赤太字***` / `` `コード` `` / `[文字](URL)` / `<br>`、箇条書き 2 段、`>` 引用、`出典:`、`表: 題 {widths: ...}` + GFM 表、`![題](画像){width=...}`、`図: 題 {width: ...}` + ```` ```mermaid ````、`\newpage`、`<!-- -->`）は現行どおり維持する。

---

## 2. パッケージ責務分離とパイプライン

### 2.1 パッケージ構成（ターゲット DAG）

`@kumu/slides-render` の改名（`@kumu/render` 等）は今回の目的に必須ではないため行わない（改名が必要なら単独の PR とする）。`VirtualFS` を `@kumu/core/fs` へ移すことで、`packages/slides-render/src/html.ts` が持つ `@kumu/slides-core` への `import type` 依存も自然に解消し、`@kumu/slides-render` は `@kumu/core` のみに依存する中立な描画パッケージになる。

```text
@kumu/core           純粋計算・SceneDeck・resolveTextLayout・schema・origin・textlint・VirtualFS（昇格）
   ▲         ▲              ▲                   ▲
   │         │              │                   │
@kumu/google │      @kumu/slides-render   @kumu/docs-core（node: 禁止・VirtualFS 注入）
   ▲         │      （@kumu/core のみ依存）   doc.json + *.md → DocumentIR
   │         │                                DocumentIR → Paginator → SceneDeck
   │         │                                オフライン Lint（構造・表記・レイアウト・conform）
   ├─────────┼───────────────────────────────┬──┘
   │         │                               │
@kumu/slides-core   @kumu/slides-google   @kumu/docs-google（Node 専用）
                                            DocumentIR → Google Docs Encoder（write/google）
                                            check（Google PDF/JSON・fidelity・skeleton）
                                            export / mermaid-cli アダプタ
                                              ▲
                                         @kumu/cli（統合 CLI & npm ファサード）
```

| パッケージ | 責務 | 許可する内部依存 | Node API |
|---|---|---|---|
| `@kumu/core` | 現行機能に加え、**`VirtualFS`（`memoryFs`, `overlayFs`, `trackingFs`）を `@kumu/core/fs`**、**`nodeFs` を `@kumu/core/fs-node`** へ昇格して `slides-core`・`slides-render`・`docs-core` で共有。`SourceOrigin` に `line?: number` を追加 | なし | ルート不可、`/node`・`/fs-node` 可 |
| `@kumu/slides-render` | `SceneDeck` → SVG・`createRenderer`・`mountViewer`・WebFonts ＋ `/node`（resvg/WebP・単一 `index.html`・`fetchFonts`・`renderChanged`）。`VirtualFS` を `@kumu/core/fs` から読むことで `slides-core` への型依存を解消 | `@kumu/core` | ルート不可、`/node` 可 |
| `@kumu/docs-core` | `doc.json` 検証・Markdown 連結パース → **`DocumentIR`**、テーマ解決、**Paginator（`DocumentIR` → `SceneDeck`）**、オフライン Lint（構造・表記・レイアウト・`conform`） | `@kumu/core` | 不可（`VirtualFS` と `renderDiagram` を DI） |
| `@kumu/docs-google` | `DocumentIR` → Google Docs `batchUpdate` Encoder（`write.ts`, `google.ts`）、Google 固有 Lint、`check`（`fidelity`, `skeleton`, Google PDF 取得）、`exportDoc`、`mermaidPng`（`npx @mermaid-js/mermaid-cli`）。**`@kumu/slides-render` には依存しない** | `@kumu/core`, `@kumu/google`, `@kumu/docs-core` | 可 |
| `@kumu/cli` | `apiVersion`（`slides/v1` / `docs/v1`）とコマンドによる統一 CLI ルーティング、`render` / `html` / `serve` のオーケストレーション、npm 公開ファサード | 上記すべてへ一方向依存 | 可 |

- **`@kumu/docs-core` で `node:` を禁止する理由:** ブラウザでのページ分割自体はスコープ外（8 節）だが、`VirtualFS` 注入＋`node:` 禁止に保つことで、(1) `memoryFs` を使ったディスク I/O なしの高速・決定的な単体テストが書ける、(2) 将来ブラウザ側で `compileDocument`（`DocumentIR` 生成・オフライン構造 Lint）を提供する入口を作る余地を残せる。
- **境界検査:** [packages/cli/test/boundaries.test.ts](../packages/cli/test/boundaries.test.ts) の `ALLOWED` / `TYPE_ONLY` を上記 DAG に合わせて更新し、`@kumu/docs-core` に `node:` インポートがないことも検査対象に入れる。

### 2.2 2 層 IR と単方向パイプライン

```text
[1. Load & Parse]    VirtualFS 読込 → doc.json スキーマ検証 → body/*.md を順にパース（同期）
                     （各ブロックに SourceOrigin { file, pointer: "", line: N } を付与）
        ▼
   DocumentIR        型付き論理ブロック列 + DocTheme + meta + warnings + SourceOrigin
        │            ※ 座標・改ページ位置を持たない意味 IR
        │
        ├─▶ [Google Docs Encoder] (@kumu/docs-google)
        │     DocumentIR → write.ts / google.ts → Google Docs API（フローのまま組む）
        │
        ├─▶ [構造・表記・テンプレート Lint] (@kumu/docs-core)
        │     DocumentIR（+ 任意で template の DocumentIR）→ Diagnostic[]
        │
        └─▶ [画像寸法解決（非同期）→ Paginator] (@kumu/cli → @kumu/docs-core)
              ローカル画像（VirtualFS）＋ https 画像（fetch）の寸法（w×h）を先に解決
              → paginateDocument(doc, glyphs, imageSizes): SceneDeck<"resolved">
                ├─▶ SVG / WebP / 単一 HTML / Viewer (@kumu/slides-render)
                │   ※ Viewer には確定済み SceneDeck<"resolved"> のみ渡す（Viewer は組版を読まない）
                └─▶ レイアウト Lint（孤立見出し・下の大きな空き・はみ出し、初期は warn 止まり）
```

### 2.3 `SourceOrigin` と `DocumentIR` の型イメージ

#### `SourceOrigin`（`packages/core/src/origin.ts`）
現行の `pointer: string` は RFC 6901 JSON Pointer（`""` がルート）という契約を持つ。Markdown ブロックの位置で `pointer` に `"line:18"` のような非 JSON Pointer 文字列を入れず、オプショナルな行番号フィールドを追加する。

```ts
export type SourceOrigin = {
  readonly file?: string;
  readonly pointer: string; // RFC 6901 JSON Pointer（"" はルートまたは行ベースソース）
  readonly line?: number;   // 1 始まり行番号（Markdown 等）
  readonly expandedBy?: ExpandedBy;
};
```

- `formatOrigin` は `line !== undefined` のとき `02-background.md:18` を返し、`pointer` があるときは従来どおり `p1.json#/body/0` を返す。

#### `DocumentIR`（`@kumu/docs-core`）
現行 [packages/docs-core/src/doc.ts](../packages/docs-core/src/doc.ts) のタプル型 `Block`（`["p", style, runs, opt]`）を、タグ付きオブジェクト（`kind`）＋ `origin?: SourceOrigin` へ刷新する。

```ts
export type DocBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly runs: readonly Run[]; readonly origin?: SourceOrigin }
  | { readonly kind: "paragraph"; readonly runs: readonly Run[]; readonly keepWithNext?: boolean; readonly origin?: SourceOrigin }
  | { readonly kind: "title"; readonly runs: readonly Run[]; readonly origin?: SourceOrigin }
  | { readonly kind: "subtitle"; readonly runs: readonly Run[]; readonly origin?: SourceOrigin }
  | { readonly kind: "quote"; readonly runs: readonly Run[]; readonly origin?: SourceOrigin }
  | { readonly kind: "source"; readonly runs: readonly Run[]; readonly origin?: SourceOrigin }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly ListItem[]; readonly origin?: SourceOrigin }
  | { readonly kind: "code"; readonly text: string; readonly origin?: SourceOrigin }
  | { readonly kind: "table"; readonly rows: readonly (readonly (readonly Run[])[])[]; readonly caption: string | null; readonly widths: readonly number[] | null; readonly origin?: SourceOrigin }
  | { readonly kind: "image"; readonly src: string; readonly caption: string | null; readonly widthMm: number; readonly origin?: SourceOrigin }
  | { readonly kind: "cover"; readonly lines: readonly string[]; readonly left: string | null; readonly logo: string | null; readonly origin?: SourceOrigin }
  | { readonly kind: "pageBreak"; readonly origin?: SourceOrigin };

export type ListItem = { readonly level: 1 | 2; readonly runs: readonly Run[] };

export interface DocumentIR {
  readonly format: "kumu-doc/1";
  readonly name: string;
  readonly themeName: string;
  readonly theme: DocTheme;
  readonly lang: string;
  readonly meta: DocumentMeta;
  readonly blocks: readonly DocBlock[];
  readonly warnings: readonly DocumentWarning[];
  readonly readFiles: readonly string[]; // serve の監視対象（doc.json + body/*.md + 画像）
}
```

- Mermaid ブロック（```` ```mermaid ````）はパース時に注入された `renderDiagram(code, theme)` コールバックで画像パスへ変換し、`image` ブロックとして `DocumentIR` に格納する（テンプレート照合時など描画不要の経路では未指定／スキップ可能）。

---

## 3. ローカル Paginator と `@kumu/slides-render` 共用設計

### 3.1 `@kumu/core/scene`・`@kumu/slides-render` への最小拡張（Step 5a）

既存の `slides` の出力（ページハッシュ `fixtures/slides/parity.json` および `compare` の画素差）を 1 ビットも変えずに、次の 4 点を一般化する。

1. **`layoutParagraphs` / `resolveTextLayout` の行高さ算出と表セル余白の引数化（`packages/core/src/scene.ts`）:**
   - 現行 [packages/core/src/scene.ts:502](../packages/core/src/scene.ts) は行送りを `big * LINE * sp`（`LINE = 1.2` 固定）で計算しているが、Docs の行送りは書体のメトリクスに依存し、たとえば Noto Sans JP では「字の 1.88 倍 × 行間 %」（[packages/docs-core/src/theme.ts](../packages/docs-core/src/theme.ts)）となる。`themeFont` では別書体も選べるため、**`1.88` の単一定数に固定せず、`scene.ts` がすでに読んでいる書体の `ascent` / `descent`（`glyphs.vertical(family, weight)`、`scene.ts:380-383`）から行高さを算出するか、`themeFont` で選べる書体ごとの Google Docs 実測値表を引けるコールバック／オプション（`lineHeight?: (ctx: { big: number; asc: number; desc: number; sp: number; family: string; weight: number }) => number`）を渡せるようにする**（省略時は従来の `big * LINE * sp`）。
   - 表のセル余白も現行 `scene.ts:545,552` は `CELL_X = 6.79` / `CELL_Y = 7.2` 固定だが、Docs の表は **5pt 固定**（`write.ts:172`）。`TableNode`（または `resolveTextLayout` オプション）に `cellPadX?: number` / `cellPadY?: number`（省略時は `CELL_X` / `CELL_Y`）を追加する。
2. **箇条書きマーカーの一般化（`packages/core/src/scene.ts`, `packages/slides-render/src/scene-svg.ts`）:**
   - `TextParagraph` / `ResolvedTextLine` に任意のマーカー文字列（`bulletLabel?: string`、例 `"•"`, `"◦"`, `"1."`, `"a."`）を追加する。既存の `bullet: true` は従来どおり `"•"` として動作させる。
3. **ページ番号の非表示指定（`packages/core/src/scene.ts`, `packages/slides-render/src/scene-svg.ts`）:**
   - 現行 [packages/slides-render/src/scene-svg.ts:384-397](../packages/slides-render/src/scene-svg.ts) は 2 ページ目以降に必ずページ番号を描き、`footerPageNumber` 未指定時はスライド用既定値 `DEFAULT_PAGE_NUM_RECT`（`x = 844.56pt`、A4 幅 `595pt` の外）に配置する。一方 kumu が Google Docs に組む文書はページ番号を持たない（Docs API で入れられない、[packages/docs-google/src/google.ts](../packages/docs-google/src/google.ts)）。
   - `SceneDeck` に **`readonly pageNumbers?: boolean`**（省略時は `true`）を追加し、`scene-svg.ts` で `deck.pageNumbers === false` のときはページ番号を描かないようにする。Docs Paginator は `pageNumbers: false` を指定する。
4. **`SIZES` のアスペクト比維持（`packages/slides-render/src/raster.ts`）:**
   - 長辺基準を **現行と同じ `large: 1600` / `medium: 800` / `small: 200` に据え置き**、ページサイズ `pageSize` の縦横比から短辺を算出する。
   - 16:9（960×540 pt）のスライドは `[1600, 900]` / `[800, 450]` / `[200, 113]` と完全一致し、A4 縦長（595.28×841.89 pt）では `[1131, 1600]` / `[566, 800]` / `[141, 200]` となる。

### 3.2 Paginator の基本アルゴリズム（Step 5b）

1. **非同期の画像寸法解決（Paginator の前段）**
   - `compileDocument`（同期）は `DocumentIR` を返す。
   - ローカル描画・レイアウト Lint を実行する CLI / Node 経路では、Paginator を呼ぶ前に **`resolveImageSizes(doc, fs)`（非同期）** で全 `image` / `cover.logo` の幅・高さ（px）を集めた `ReadonlyMap<string, { w: number; h: number }>` を作る。
   - ローカル画像は `VirtualFS.readBytes` から PNG / JPEG / WebP ヘッダを読んで寸法を取得する。
   - `https://` 画像は `fetch` で取得してヘッダから寸法を読む。**オフライン環境や取得失敗時はエラーで止めず、警告（stderr / `diagnostics`）を出したうえで仮の比率（16:9）のプレースホルダ枠として描いて続行する**（オフラインでの執筆ループや `example.com` を含むサンプル・テストを止めないため）。
2. **用紙・余白・フッターの算出**
   - `DocTheme` の `page: [wMm, hMm]`（既定 A4 = 210×297 mm → 595.28×841.89 pt）と `marginTb` / `marginLr` から本文領域 `{ x, y, w, h }` を決める。
   - フッター（`footerText(doc.name, copyright)`）を本文下余白に `footerCopyright` として配置し、`SceneDeck.pageNumbers: false` を設定してページ番号を描かない（表紙ページはフッター自体を非表示、本文ページは著作権表示のみ表示）。
3. **ブロックごとの計測と `SceneNode` 変換**
   - **段落・見出し・タイトル・副題・出典**: `TextNode`（`insetX = 0, insetY = 0`）を組み、`layoutParagraphs` に Docs の行高さ計算（書体メトリクス／書体別実測係数）を渡して行折り返しと高さを算出。
   - **引用（`quote`）**: 左の縦線（`LineNode`、幅 3pt、`t.rule`）＋字下げした `TextNode`（色 `t.sub`）。
   - **コード（`code`）**: 背景塗り＋同色枠の `ShapeNode`（`t.panel`）の上に、英数字を `t.mono`・和文を `t.font` に振り分けた `TextNode`。
   - **箇条書き（`list`）**: 項目ごとにインデント（1 段目 / 2 段目）と `bulletLabel`（`•` / `◦` または `1.` / `a.`）を持つ `TextNode`。項目単位でページをまたげる。
   - **画像（`image`）**: 事前解決した寸法の縦横比と `widthMm` から表示高さ（pt）を計算。中央揃えの `ImageNode`（取得失敗時は枠線付きプレースホルダ `ShapeNode`）＋直下のキャプション `TextNode`。
   - **表（`table`）**: 列幅（`widths` または均等割）とセル余白 5pt、Docs 行高さ計算で各行の高さを実測し、`TableNode` を生成。
     - **ページまたぎ:** 収まらない場合、収まるデータ行までで `TableNode` を確定し、次ページの先頭にヘッダ行を再描画して残りの行を続ける（Google Docs の `pinTableHeaderRows: 1` と一致）。
   - **表紙（`cover`）と `\newpage`**: 表紙は 1 ページに配置して強制改ページ。`\newpage` は強制改ページ。
4. **`keepWithNext` の先読み改ページ**
   - 見出し（`heading`）、前置き段落（`paragraph` with `keepWithNext: true`）、表のキャプション、キャプション付き画像は、直後のブロック（表ならヘッダ行＋先頭データ行、箇条書きなら先頭項目）と高さを合算し、溢れるならまとめて次ページへ送る。
5. **1 ページを超える長大ブロック**
   - ブロック単位（表は行単位・箇条書きは項目単位）で分割し、1 ページ高を超える長大段落・コードブロックのみ行単位で分割する。
6. **Viewer の縦長 A4 表示確認**
   - `packages/slides-render/src/viewer.ts` で `h > w` のページを表示したときの枠・ズーム・ページ送りを確認し、必要最小限の CSS を調整する。Viewer はコンパイル／ページ分割モジュールを読まず、確定済み `SceneDeck<"resolved">` を描画するだけとする。

### 3.3 ローカル出力形式の選択（WebP 画像 vs PDF）

- **ローカル `kumu render` の標準出力は `slides` と同じ WebP ページ画像（`--out` / `--pages` / `--changed` / `--base64`）とする。**
  - AI エージェントの実行環境に依らず確実に視覚情報として読め、修正ページだけを低トークンで確認できるため。
- **ローカル PDF 生成はスコープ外**とし、PDF が必要なときは既存の Google 経由 `kumu export <文書URL> out.pdf` および `kumu check` を使う。

---

## 4. オフライン Lint と Google 側 Check の分離

現行 [packages/docs-core/src/lint.ts](../packages/docs-core/src/lint.ts) のルールを 3 層に整理する。

| 層 | 入力 | Google 要否 | 既定の深刻度 | 主な検査項目 |
|---|---|---|---|---|
| **1. `DocumentIR` 層（構造・表記・テンプレート）** | `DocumentIR`（＋任意 `--template <doc.json>`） | **不要** | 現行 RULES に準拠 | `text/*`（`@kumu/core/textlint`）、見出し階層・重複・空見出し・句点・敬体、文体混在、長文・段落文数、1 行字数見積もり、太字過多、箇条書き 1 項目・句点混在、図表の題・出典リンク・幅超過、追跡リンク（UTM）、テンプレート照合（`conform`） |
| **2. `SceneDeck` 層（レイアウト）** | Paginator 出力の `SceneDeck<"resolved">` | **不要** | **初期はすべて `warn`**（リスク 7.1） | ページ末尾の孤立見出し、本文幅からはみ出す図表、ページ下部の不自然な大空き（旧 `doc_layout.py` の代替） |
| **3. Google 層（実物照合）** | `--document <URL または document.json>` | 必要（URL 指定時） | 現行 RULES に準拠 | `doc/font`、`doc/mono-ja`、`doc/not-a4`、`doc/min-size`、`fidelity`（`DocumentIR` と組んだ文書の差分）、`skeleton`（`source` との骨組み比較） |

- `DocumentIR` 層の指摘は `SourceOrigin` から **`02-background.md:18`** のように `body` 内のファイル名と行番号を出す。
- **オフライン `lint` における `mermaid` の扱い:**
  - `kumu lint doc.json` は高速かつオフラインで完結させるため、**`mermaid-cli`（`npx` + Chrome）を実行しない**。
  - 代わりに `<doc.json のフォルダ>/mermaid/<hash>.png` にキャッシュ済み PNG があるかを確認する。
    - **キャッシュ済み PNG がある場合:** その PNG の幅（px）を読み、9pt 未満の文字縮小警告や `doc/wide-figure` を通常どおり点検する。
    - **キャッシュ済み PNG がない場合:** 寸法依存の警告（9pt 未満・幅超過）はスキップし、「`mermaid` の図（`<file>:<line>`）が未描画のため文字サイズ・幅の点検を省いた（`kumu render` または `kumu build` で描画したあとに再点検する）」という **要確認（`warn`）** を出す（終了コード 1 にはしない）。なお、図の題の有無（`doc/no-figure-title`）など寸法に依らない規則は未描画でも常に点検する。
- **旧 Google JSON 誤渡しガード:** 従来の `kumu-docs lint doc.json` は `documents.get` の生 JSON を受け取っていた。同じコマンド・ファイル名で意味が変わるため、渡された JSON に `documentId` または `body.content` があり `apiVersion: "docs/v1"` でない場合は、**「Google Docs API の JSON（`documents.get`）です。入力の `doc.json` を渡し、Google 側の点検には `--document <ファイルまたはURL>` を指定してください」** と案内して終了コード 2 で止める。

---

## 5. CLI コマンド・オプション表・環境変数の統一

### 5.1 ルーティング規則

[packages/cli/src/cli.ts](../packages/cli/src/cli.ts) は次の規則で `slides` と `docs` を振り分ける。

1. **入力ファイルを取るコマンド（`lint`, `render`, `html`, `serve`, `init`, `new`, `build`, `check`）:** 対象 JSON ファイルの `apiVersion`（`slides/v1` vs `docs/v1`）で振り分ける。
2. **入力ファイルがない `schema`:** **`kumu schema docs [--brief]`** で Docs（`doc.json`）のスキーマを出し、引数なし（または `kumu schema slides`）で従来の Slides スキーマを出す。
3. **Docs 固有コマンド（`themes`, `export`）:** `slides` に同名コマンドがないため直接 Docs へ振り分ける（`kumu-docs` エントリも維持）。

### 5.2 オプション表と環境変数の分離（[agent-first.md](agent-first.md) 準拠）

- [packages/cli/src/slides.ts](../packages/cli/src/slides.ts) の `COMMANDS`（Slides 用）と対になる **Docs 用のコマンド別オプション表 `DOCS_COMMANDS`** を単一ソースとして持ち、`cli-args.test.ts` で Slides / Docs 双方の `USAGE` とオプション表の一致を自動検査する。
- **他方の専用オプションは必ず止める:** Docs コマンドに `--composer`・`--company`・`--presentation`・`--lossless` 等を渡されたら「スライド用のオプション（文書では使えない）」と案内して終了コード 2 で止める（逆も同様）。
- **環境変数は振り分け後に読む:** `KUMU_COMPOSER` / `KUMU_COMPANY` / `KUMU_THEME_FILE` 等の環境変数は、コマンドと `apiVersion` が Slides と確定してから `fillEnv` する。壊れた `KUMU_COMPOSER` が設定されていても Docs コマンドは一切止めない。Docs 用の環境変数（`KUMU_DOCS_THEME_FILE` / `KUMU_DOCS_DEFAULT_THEME` / `KUMU_DOCS_LOGO` / `KUMU_DOCS_LANG` / `KUMU_COPYRIGHT` / `KUMU_ASSETS` / `KUMU_FONTS`）も同様に Docs 確定後のみ読む。

### 5.3 Docs コマンド一覧

| コマンド | `docs/v1` (`doc.json`) での動作 |
|---|---|
| `kumu schema docs [--brief]` | `doc.json` の JSON Schema / 早見表を出力（`--composer` 等はエラー） |
| `kumu lint <doc.json> [--document <文書>] [--template <tpl.json>] [--brief]` | Google なしで構造・表記・レイアウト・テンプレートを点検。`--document` 指定時は Google 固有検査を追加 |
| `kumu render <doc.json> [--size large\|medium\|small] [--pages 1,3] (--out <フォルダ> [--changed] \| --base64)` | 非同期画像寸法解決 → Paginator → SVG → WebP を生成し、絶対パス一覧（`{rendered, unchanged, removed}`）または base64 を返す |
| `kumu html <doc.json> --out <フォルダ>` | 確定済み `SceneDeck<"resolved">`・書体・画像・Viewer を埋め込んだ単一 `index.html` を書き出す |
| `kumu serve <doc.json> [--port 8080] [--no-open]` | `doc.json` と `body/*.md` の変更を監視してブラウザで自動再描画 |
| `kumu themes` | `--theme-file` と組み込み `standard` の一覧を表示 |
| `kumu init <テンプレートの doc.json> --out <フォルダ>` | テンプレートの `doc.json` と `body/*.md` 一式を `--out` へ写す（既存ファイルがあれば上書きせず止める） |
| `kumu new <Drive フォルダ> <YYYYMMDD_名前> <doc.json>` | 空の Google Doc を作成して組み上げる |
| `kumu build <文書> <doc.json> [--force]` | Google Doc の本文を置き換える（画面修正・未解決コメントの `guard` 付き） |
| `kumu check <文書> [doc.json] [--template <tpl.json>] [--out <フォルダ>]` | `document.json`・`text.md`・`doc.pdf`（＋`pdftoppm` があれば `p-N.png`）・Google 層 Lint・`fidelity`・`skeleton` 照合 |
| `kumu export <文書> <出力.docx か .pdf>` | Word / PDF で書き出す |

---

## 6. 実装ステップ（チェックポイントコミット構成、最終は単一 PR）

PR は分けず、Step 1〜6（5a・5b を含む）のチェックポイントコミットとして積み上げ、各ステップ末で `bun test` と `bunx tsc --noEmit -p .` を通す。

| Step | 内容 | 完了ゲート |
|---|---|---|
| **Step 1: `VirtualFS` の `@kumu/core` 昇格と `slides-render` 型依存解消** | `packages/slides-core/src/read.ts` → `packages/core/src/fs.ts`、`read-node.ts` → `packages/core/src/fs-node.ts` へ移動。`slides-core` と `slides-render/src/html.ts` の参照を差し替え、`boundaries.test.ts` の `TYPE_ONLY` から `slides-render → slides-core` を撤去。 | `bun test` / `tsc` / `boundaries.test.ts` / `bun run test:node` 通過。既存挙動は完全不変。 |
| **Step 2: `DocumentIR` 型付けと DI 化（入力形式は現行維持）** | `packages/core/src/origin.ts` に `line?: number` と `formatOrigin` の行番号表記を追加。`packages/docs/src/doc.ts` をタグ付き `DocBlock` / `DocumentIR` に刷新し、`doc.ts`・`md.ts`・`theme.ts` から `node:` 直接参照を除去（`VirtualFS` と `renderDiagram` を DI）。 | `KUMU_WRITE_FIXTURES=1 bun test packages/docs` で塊（`blocks`）の期待値を新しいタグ付き形へ書き直す。**Google Docs へ送る要求（`requests` の期待値）は不変**であること。`bun test` / `tsc` 通過。 |
| **Step 3: 入力刷新（`doc.json` + `body`）・CLI 統一・skill／文書更新** | `doc.json` スキーマ定義（`cover` / `title` 排他、`name` 末尾区分維持）、複数 `.md` 連結とファイル境界・画像パス解決ルール（`.md` 相対、`cover.logo` は `doc.json` 相対、`mermaid/` は `doc.json` 直下）実装、`document.json` 改名、`kumu init --out` 必須化、`packages/cli/src/cli.ts` の `apiVersion` 統一ルーティング、`kumu schema docs`、`DOCS_COMMANDS` と `cli-args.test.ts` 更新（Slides 専用オプション拒否・`KUMU_COMPOSER` 非干渉）、Google JSON 誤渡しガード、`fixtures/docs/`・**`skills/kumu-docs/`（`SKILL.md`・`references/`・`examples/`）**・**`packages/docs/README.md`**・**`AGENTS.md`（`doc.md` 記述）**・**`README.md` / `README.ja.md`（CLI 例の `doc.md` 記述）**・**`docs/release.md`（`doc.md` 記述）** を同時更新。 | `bun test` / `tsc` 通過。`write.ts` の生成要求・フッター・名前照合（`d.name.split("｜")[0]`）が既存と等価。旧 Google JSON を `lint` に渡すと案内エラー（終了コード 2）で止まる。壊れた `KUMU_COMPOSER` 下でも Docs コマンドが完走する。 |
| **Step 4: オフライン Lint の分離** | `packages/docs/src/lint.ts` を `DocumentIR` ベース（オフライン完結）と Google `Document` JSON ベース（`--document` 時のみ）に分離。`kumu lint doc.json [--template ...] [--document ...] [--brief]` を実装。`mermaid` は `mermaid-cli` を起動せず、キャッシュ済み PNG があれば寸法点検、なければ未描画 `warn` を出す。 | Google 認証・`mermaid-cli` なしで `kumu lint doc.json` が動き、各指摘が `body` 内の `.md` ファイル名と行番号（例: `01-summary.md:18`）を返すこと、および `mermaid` のキャッシュ有無双方の挙動をテストで検証。 |
| **Step 5a: `scene.ts` / `scene-svg.ts` / `raster.ts` の一般化** | `packages/core/src/scene.ts` に行高さ算出オプション（`glyphs.vertical` の `ascent`/`descent` を渡せる形）・表セル余白 `cellPadX`/`cellPadY`・`bulletLabel`・`SceneDeck.pageNumbers`（省略時 `true`）を追加。`packages/slides-render/src/scene-svg.ts` で `bulletLabel` 描画と `pageNumbers === false` 時のページ番号非表示に対応。`packages/slides-render/src/raster.ts` の `SIZES` を長辺 1600/800/200 基準のアスペクト比維持へ一般化。 | **Slides の出力（`fixtures/slides/parity.json` のページハッシュおよび `compare` の数値）が一切変わらないこと**を、Docs Paginator 実装と切り分けてこのコミット単体で確認。`pageNumbers: false` で 2 ページ目以降にページ番号が出ない単体テストを追加。`bun test` / `tsc` 通過。 |
| **Step 5b: Docs Paginator とローカル `render` / `html` / `serve`** | 非同期画像寸法解決 `resolveImageSizes`（`https://` 失敗時は警告＋16:9 プレースホルダ）と `paginateDocument`（`pageNumbers: false` 設定）を実装。`kumu render` / `html` / `serve` を `docs/v1` に対応。Viewer の A4 縦長表示を確認し `gen_viewer.ts` を再実行。`skills/kumu-docs/` にローカル描画手順を追記。 | サンプル `doc.json` から Google なしで WebP・`index.html`・`serve` が出力され、表のページまたぎ（ヘッダ再描画）・`keepWithNext`・オフライン `https://` 画像フォールバックの単体テストが通る。 |
| **Step 6: パッケージ分割（`@kumu/docs-core` / `@kumu/docs-google`）とレイアウト Lint** | `packages/docs` を `@kumu/docs-core`（`node:` 禁止・`VirtualFS` DI）と `@kumu/docs-google`（Node 専用、`slides-render` 非依存）へ分割（ファイル移動コミットと編集コミットを分離）。`boundaries.test.ts` を更新。Paginator 後の `SceneDeck` に対するレイアウト Lint を **`warn` 止まり** で追加。**`AGENTS.md`（Layout 節と Commands 節の `live.test.ts` パス）**・**`docs/live-check.md`**・**`docs/release.md`（パッケージ構成記述）** を更新。 | `bun test` / `tsc` / `boundaries.test.ts` / `bun run test:node` / 実 Google 結合検証（`KUMU_TEST_DRIVE_FOLDER_ID=... bun test packages/docs-google/test/live.test.ts`）通過。 |

---

## 7. リスクと対策・要実測事項

1. **ページ分割の誤差によるレイアウト Lint 誤検知**
   - ローカル Paginator の改ページが Google Docs 実物と数行ずれると、Google では問題ない文書にレイアウト Lint（孤立見出し・下の大きな空き等）が誤発火するおそれがある。
   - **対策:** `check` で取得した Google Docs の実物ページ画像（PDF → PNG）と突き合わせて行送り・余白合算を校正するまでは、**レイアウト層の Lint はすべて `warn` 止まり（終了コード 1 にしない）** とする。
2. **`https://` 画像の寸法取得と `mermaid` のローカル実行要件**
   - `https://` 画像は事前に寸法を取らないと改ページが決まらないため、同期の `compileDocument` の後に非同期の `resolveImageSizes` 段を置く。オフラインや取得失敗時はエラーで止めず、警告＋仮の 16:9 プレースホルダ枠で描画を続行する（改ページが実物とずれうる旨を警告に含める）。
   - `mermaid` ブロックをローカル描画（`kumu render` 等）で描く場合も、初回は `npx @mermaid-js/mermaid-cli` と Headless Chrome が必要になる（生成済み `mermaid/<hash>.png` は指紋キャッシュを再利用する）。
3. **`kumu init` による複数ファイルの書き出し先**
   - `doc.json` と `body/*.md` をコピーする `init` は複数ファイルを生成する。[agent-first.md](agent-first.md) の「書き出し先は明示する」に従い、cwd への暗黙書き出しをやめて `--out <フォルダ>` を必須とし、既存ファイルがあれば上書きせず止める。
4. **Step 5b 着手前の要実測事項**
   - **書体ごとの Google Docs 行送り係数:** `themeFont` で選べる主要書体（Noto Sans JP, BIZ UDPGothic 等）で Google Docs が `ascent + descent` に対して実際にどの行送りを適用するかを実測し、メトリクス算出式または書体別係数表を決める。
   - **Google Docs の段落間余白の合算ルール:** 前の段落の `spaceBelow` と次の段落の `spaceAbove` が相殺（max）されるか加算（sum）されるかを、`check` の Google PDF 実測で確かめて Paginator に反映する。
   - **Viewer の A4 縦長 CSS:** `packages/slides-render/src/viewer.ts` で `h > w` のページを表示したときの枠サイズ・ズーム・余白を実機確認する。
5. **命名の未検証事項**
   - `doc.json` のキー名 `body` と `files` のどちらが AI エージェントに迷われにくいかは、[agent-first.md](agent-first.md) の「Checking」手順による比較検証はまだ行っていない。Step 3 のスキル更新後にフレッシュセッションでの実地確認を行う。

---

## 8. スコープ外（今回やらないこと）

- **ローカル PDF 生成:** AI エージェントの確認用途は WebP ページ画像で十分に機能し、PDF 生成エンジン（PDFKit / Typst / Chrome）を足すと依存と保守面が大きく膨らむため見送る。PDF は引き続き Google Docs の `export` / `check` を使う。
- **ブラウザ側での動的ページ分割（Viewer 内 `paginateDocument`）:** Viewer はコンパイル・組版モジュールを持たない設計（`AGENTS.md`）を守る。ブラウザ表示（`html` / `serve`）には Node/CLI 側で確定させた `SceneDeck<"resolved">` を渡す。
- **`@kumu/slides-render` の `@kumu/render` への改名:** 今回の目的には不要。必要になった段階で単独 PR として実施する。
- **Docs 向け Composer（カスタム部品・マクロ展開）:** 文書は Markdown の標準ブロックとテーマ JSON で表現し、独自コンポーネント機構は作らない。
- **Google Docs とのピクセル完全一致チューニング:** Step 5b では執筆中の視覚レビューと改ページ概算に実用的な精度を目標とする。差を詰める必要が出た段階で、`slides` の `compare` と同様の枠組みで Google PDF 画像と比較・校正する。
- **旧 `doc.md`（front matter 付き単一ファイル）の互換維持:** v0.x であり二重の入力経路を残さない。
