# 計画: ゼロベースでのアーキテクチャ刷新

状態: 案 v5（2026-12-07）。3 回目のレビュー指摘（`raw` 撤廃対象の 7 ファイル実 Google 撮り直し、正規化要求の定義、`core/text.ts` 見積もり・`\v` の維持、Phase 1 `phrases.json` 削除例外、Phase 3 `SourceOrigin` 条件の正確な限定、`compare` 構造照合のオフライン Encoder 経由、`fixtures/docs/expected` ゲート、`.d.ts` 正規表現拡張への簡素化、リリースノート 1 行、目印更新対象フィクスチャ補完）をすべて反映した。

## 前提とゴール

- **前提:** 既存実装の維持・後方互換を一切前提としない（正式リリース前の v0.x であり、旧キー・旧目印の読み取りや移行コード・互換ガードは置かない）。
- **進め方:** Phase 1〜7 のチェックポイントに分けてコミットを積み上げるが、**最終的には単一の PR** としてまとめる。
  - 各フェーズ末でテスト・型検査が通る状態を保つ。
  - 後で削除する旧実装（`deck.ts`・`spec/page.ts` 等）の内部語彙を先行改名する二度手間を避ける（`@kumu/core` 境界の機械的な import 改名のみ例外とする）。
  - ディレクトリ移動・パッケージ分割を行う際は、**ファイル移動だけのコミットと編集のコミットを分離**し、Git の改名検出とレビュー性を保つ。
- **ゴール:** 次の 2 つの根本課題を解消し、プラットフォーム中立な型付き Scene Graph IR（`SceneDeck`）と依存注入（DI）による単方向パイプラインへ刷新する。
  1. **Google Slides の `batchUpdate` 命令列が IR になっている構造**（`localJson` リプレイ、`breaks.ts` の後付け改行パッチ、`iconOf` 逆パース、文字列置換 ID/画像差し替え）の解体。
  2. **グローバル可変状態・二重語彙・正規表現ベースのソース位置逆引き・パッケージ間の逆参照・命名の世代混在**の一掃。

## 冒頭に固定する 2 つの不変契約

### 契約 1: 配置は既存の `core/text.ts` 見積もり（環境非依存）、行の確定は別段（`resolveTextLayout`）

箱の高さ、`w: "fit"` の幅、`flow` のノード幅、および和文の文節改行（`\v`）などの **Layout は、既存の `core/text.ts` の処理（`emWidth`・`flow`・`wrapLines`・`phraseParts`＋同期 BudouX）をそのまま使って決定する**（[rendering.md](rendering.md) の意図された設計を維持する）。これにより、フォントを持たないブラウザーの `compileDeck` と Node の配置が常に 100% 一致し、`Glyphs` 経由への無用な統合で箱サイズや `\v` 位置が変わるのを防ぐ。

- `phraseParts` が文節の切れ目に入れた `\v` は `SceneNode` の段落テキスト（`Paragraph`）にそのまま残す。
- 実フォント（Node の TTF `Faces` / ブラウザーの `DomGlyphs`）を使うのは **別段の `resolveTextLayout(scene, glyphs)` のみ** とする。`resolveTextLayout` は段落内の `\v` を強制改行として扱ったうえで、枠に収まらない行だけを実フォント幅で折り返す。
- `resolveTextLayout` が形状を変更してよいのは **「表の行の高さ（Google と同じ自動伸長）」だけ** に限定し、それ以外の箱の位置・大きさは一切変えない。

### 契約 2: 正規化した Google への要求は不変（意図的変更のみ専用コミットで分離）

> 2026-12-08: 実装で「Google の状態の同値」に替えた（理由と確かめ方は末尾の「実装で変えた判断」）。下の定義は当初の案として残す。

`fixtures/compare` に保存済みの Google 画像が比較対象として有効なのは、**Google へ送る描画要求が当時と同じ場合だけ**である。したがって、Phase 1〜5 を通じて正規化した要求を不変条件とする。

- **正規化要求の定義:** `requests.json` の生 ID（`r0_0001` 等）の文字一致は要求せず、**`pagesOf` と同じ正規化**（ページ単位で出現順に ID を `#0, #1, …` へ振り直し、画像は中身の SHA-256、リンクはリンク先ページの正規化表現に変換した `canonJson`）で比較する専用テストを置く。要求の配列順は Z-order（重なり順）に影響するため比較対象に含める。
- **意図的な要求変更の扱い:**
  - `raw` 撤廃（Phase 3）: 比較用見本 7 ファイルの角丸半径が変わるため、該当ページを **実 Google で組み直して `fixtures/compare` の画像・`presentation.json`・`expected.json` を撮り直す**（必須手順）。
  - `kumu theme=` / `kumu bar` への改名（Phase 6）: 代替テキスト（`description`）のみで描画画素に影響しないため、フィクスチャ更新専用コミットに分離して差し替える。

## 変えない強み（維持する設計判断）

- **コンパイルとビューアーの軽量分離:** ブラウザー向けエントリ（`kumu/compile`・`kumu/viewer`）に WASM・Google API・Lint 実行コード・`node:` を入れず、表示だけのアプリがコンパイラを読まない構造。
- **`Glyphs` 抽象によるテキストレイアウトの単一実装:** Node（TTF 実測）・ブラウザー（SVG DOM 実測）・下書き（見積もり）を同じインターフェースで扱う構造。
- **Composer のマクロ展開モデル:** 独自部品やルールセットを組み込みプリミティブへ展開することで、自動レイアウトや描画一致の保証を自動で継承する構造。
- **エージェントファーストの外部設計:** [agent-first.md](agent-first.md) の原則（1 語 1 意味、未知の入力で近い候補を示して止める、日本語 `KumuError`、使い方は `skills/` に集約）。

## 現状の構造課題

| # | 課題 | 主な該当箇所 | 構造的な弊害 |
|---|---|---|---|
| 1 | Google `batchUpdate` 命令列を IR として流用 | `deck.ts`, `local.ts`, `breaks.ts`, `renderer.ts`, `compile-deck.ts`, `theme.ts` | 300 万 EMU 正方形丸め、UTF-16 添字パッチ、`wsrv.nl` URL 逆パース、`JSON.stringify` 文字列置換が全層に漏出する |
| 2 | 6 箇所のモジュールグローバル可変状態と直列ロック | `theme.ts`, `core/text.ts`, `read.ts`, `spec/page.ts`, `spec/files.ts`, `google/request.ts`, `compile.ts` | 並行コンパイル・SSR・Worker 実行が不可能。ブラウザーの `AsyncLocalStorage` は `await` を跨げない暫定実装 |
| 3 | 不要な 2 パス組版と後付け改行パッチ | `engine.ts` (`phrasePrefetch`), `core/budoux.ts`, `breaks.ts` | 同期で動く BudouX のためにデッキ全体を 2 回組版している。また、改行確定のたびに `localJson` → `toSvg` 空回し → 既存 `reqs` の UTF-16 添字書き換えを行っている |
| 4 | 二重の語彙と不要な Python 再現コードの残存 | `spec/colors.ts`, `consts.ts`, `theme.ts`, `spec/py.ts`, `spec/page.ts` (`OLD_KEYS`) | 公開名（ロール色・`divider`・camelCase）と内部名（`NAVY`・`section`・snake_case）の往復変換と、CPython 再現コードの保守負荷が高い |
| 5 | スキーマ・型・検証の 5 分裂と `Record<string, any>` | `spec/schema.ts`, `composer.ts`, `spec/page.ts`, `layouts.ts`, `docs/theme.ts`, `spec/files.ts` (`drawEls`) | 主要境界が `Dict`/`Obj`（`any`）で型検査が効かず、要素追加時に複数箇所を手動同期する必要がある |
| 6 | ソース位置追跡の正規表現・文字列パース依存 | `compile-deck.ts` (`LOC`), `composer.ts` (`Origins`), `spec/files.ts` (`specWhere`), `lint.ts` | メッセージ文言や `「」` の位置を変えるだけで診断・`odPath` の紐付けが壊れる |
| 7 | パッケージ間の逆参照・交差依存・God File | `slides/src/cli.ts:339` → `../../docs/src/cli.ts`, `google/drive.ts` → `raster.ts`, `lint.ts` → `create.ts`, `spec/page.ts` (1,797 行), `deck.ts` (858 行) | モノレポ境界が破綻し、要素・Google・CLI の変更影響が広がる |
| 8 | 命名規則の世代混在・衝突・非対称 | `OdError` / `odPath` / `ai-deck-factory` / `kumu_*`, `loadDeck` vs `compileDeck`, `loadTheme`（Slides/Docs で別意味）, `Line`/`Spot`/`Theme` の型名衝突, `py*` 接頭辞 | 3 世代のブランド名や省略型・異名同義が混在し、人と AI エージェントの双方で誤読・誤用を招く |

（注: `composer.ts` ↔ `composers/sharp.ts` は `import type` のみで実行時循環はないため、必須の解体対象から外す。）

## ターゲットアーキテクチャ

### 1. パッケージ境界・許可依存マトリクス・入口ごとの到達範囲

最終形は 7 パッケージとするが、**Phase 2 では 5 パッケージ（`@kumu/core`, `@kumu/google`, `@kumu/slides`, `@kumu/docs`, `@kumu/cli`）までを切り、Slides の 3 分割は旧経路を撤去する Phase 6 で実施する**（移行途中の仮置きを避けるため）。

| 最終パッケージ | 責務 | 許可する内部依存 | Node API | 到達する公開エントリ |
|---|---|---|---|---|
| `@kumu/core` | 純粋計算（`emWidth`・`flow`・`wrapLines`・`phraseParts`・`Glyphs`・**`resolveTextLayout`**・同期 BudouX・色計算・`roundHalfEven`・`codePoints`・共通テキスト lint・**共通 Schema Builder**）＋ `/node` サブパス（TTF 読込・WOFF2 サブセット） | なし | ルート: 不可<br>`/node`: 可 | すべて（`/node` は Node/CLI のみ） |
| `@kumu/google` | Google Workspace 共通基盤（Auth・`GoogleClient`・Drive・`guard`・`stamp`・`carry`）。`carry` の SVG → PNG 変換はコールバック DI としレンダラ非依存 | `@kumu/core` | 可 | `.`（Node）, CLI |
| `@kumu/slides-core` | Slides スキーマ・Composer・Layout → **`SceneDeck<"estimated">` IR**。<br>入口を `/compile` と `/lint` に完全分離し、`/compile` は `/lint` の型のみ `import type` | `@kumu/core` | 不可（`VirtualFS` を注入） | `/compile`（Browser/Node）<br>`/lint`（Node/CLI のみ） |
| `@kumu/slides-render` | `SceneDeck` → SVG・`createRenderer`・`mountViewer`・WebFonts（ルート: Browser 互換）＋ `/node` サブパス（resvg/WebP・単一 `index.html`・`svgToPng`） | `@kumu/core`, `@kumu/slides-core`（**型のみ** `import type`） | ルート: 不可<br>`/node`: 可 | `/viewer`（Browser/Node）<br>`/node`（Node/CLI のみ） |
| `@kumu/slides-google` | `SceneDeck<"resolved">` → Google Slides `batchUpdate` Encoder・差分計画・`new` / `plan` / `build` / `inspect` / `thumbnails` / `compare`・Google 固有 Lint・`fromGooglePresentation` | `@kumu/core`, `@kumu/google`, `@kumu/slides-core`, `@kumu/slides-render/node` | 可 | `.`（Node）, CLI |
| `@kumu/docs` | Markdown → `Doc` IR → Google Docs Encoder・Docs Lint・`check`・`export` | `@kumu/core`, `@kumu/google` | 可 | CLI（および Docs ライブラリ） |
| `@kumu/cli` | 統合 CLI（Slides / Docs ルーティング・`serve`・`compare`）＋ npm 公開ファサード（`@mats16/kumu`） | 上記すべてへ一方向依存 | 可 | `kumu` CLI, `.`（Node） |

- **依存穴の解消:**
  1. `carry(paths, { rasterizeSvg })` により `@kumu/google` から `raster.ts` 依存を撤廃する。
  2. Schema Builder を `@kumu/core/schema` に置き、Slides と Docs の両方から使う。
  3. `@kumu/slides-render` は `@kumu/slides-core` を `import type` のみとし、`resolveTextLayout` を `@kumu/core` に置くことで、`/viewer` へのコンパイラ混入と `/compile` への Lint 混入を両方防ぐ。
  4. `packages/core/src/brand.ts` の業務ルール（`needBrand`, `CLASSIFICATION`, `PLACEHOLDER_COPYRIGHT`, `COPYRIGHT_PT`）は上位層へ移し、`google/drive.ts` の `.desk/comments.json` 直読みは `ignoredCommentIds?: ReadonlySet<string>` 引数へ改める。

### 2. 単方向パイプライン（2 段構成：環境非依存 Layout ＋ フォント実測による行確定）

```text
[1. Load & Parse]    VirtualFS 読込 + AST 全ノードへ SourceOrigin 付与 + 単一スキーマ検証
        ▼
[2. Compose]         章進行（divider）確定 → page / component マクロ展開（SourceOrigin チェーン継承）
        ▼
[3. Layout]          CompileContext（Theme, core/text.ts 見積もり・phraseParts(\v), 同期 BudouX, Assets）で配置決定
                     ※ 環境非依存: Node とブラウザーで 100% 同一の箱の位置・大きさ・文節 \v を出力
        ▼
   SceneDeck<"estimated">（format: "kumu-scene/1", 単位 pt, 論理 ID・SourceOrigin 保持）
        │
        ├─ [経路 A: CLI / Node]
        │    fetchFonts で TTF 取得 → resolveTextLayout(scene, faces): SceneDeck<"resolved">
        │    （※ 段落内 \v を強制改行として扱い、形状変更は表の行の高さのみ。全 TextNode / TableCell に確定済み lines を付与）
        │      ├─▶ SVG / Raster / HTML   確定済み lines をそのまま描く（再改行しない）
        │      ├─▶ Scene Lint            確定済み lines で溢れ・行数・重なりを点検
        │      └─▶ Google Slides Encoder 確定済み lines の切れ目をそのまま \v として送出（breaks.ts 不要）
        │
        └─ [経路 B: ブラウザー compileDeck → viewer]
             compileDeck は SceneDeck<"estimated"> を返す（DOM 非依存・軽量）
             → viewer: renderer.ready(scene) で Web フォント読込
             → resolveTextLayout(scene, domGlyphs): SceneDeck<"resolved">（@kumu/core のみ使用）
             → 確定済み lines をそのまま描く
             ※ サーバー・CLI `html` で既に SceneDeck<"resolved"> になった JSON を渡された場合、
               viewer は再改行せず確定済みの行をそのまま描く
```

### 3. 4 つの ID・キー概念の明確な分離と `compare` 構造照合

| 概念 | 形式・所在 | 役割 |
|---|---|---|
| **1. Scene 論理 ID** | `ScenePage.id`（`"p1"`）, `SceneNode.id`（`"p1_1"`） | デッキ内で決定的な安定 ID。Viewer キャッシュ・SVG `data-kumu-id`・テストの比較キー。Google 上の物理 ID にはそのまま使わない |
| **2. ページ同一性キー** | `pageKey`（ファイル名 stem の 8 桁ハッシュ） | ページの並び替えや `--only` 選択ビルド時に「前の同じページ」を追跡するキー |
| **3. ページ内容ハッシュ** | `contentHash`（16 桁ハッシュ） | **エンコード後のページ単位 `batchUpdate` 要求**を、ID・画像・リンクで正規化した `canonJson` から算出する（Encoder 修正時に正しく再構築させるため、Scene ではなくエンコード後要求から取る） |
| **4. Google 物理 ID** | `<run>_<seq>[k<pageKey>][h<contentHash>]`（画像は末尾 `i<12hex>`） | Google Slides API 上で一意なオブジェクト ID。`@kumu/slides-google` の Encoder / `buildPlan` のみが発行し、新ページ作成 → 旧ページ削除や `--force` 全再構築でも旧 ID と衝突しない |

- `@kumu/slides-google` が `Map<LogicalId, GoogleObjectId>` を保持し、ページ間リンク・矢印の図形接続・Google 層 Lint の要素対応付けに使う。
- **`compare` の構造照合（`structureDiff`）:** 手元の `SceneDeck<"resolved">` は論理 ID（`p1_1`）しか持たず、Google 保存済み JSON の連番 ID と直接照合できない。したがって `compare` の構造比較では、手元の `SceneDeck<"resolved">` を **オフラインで `encodeGoogleSlides` に通して物理 ID の連番付き要素列を生成**し、Google 保存済み JSON と従来どおり連番差で照合する。

### 4. 型付き Scene Graph IR（`SceneDeck`）と保存形式の版

アプリが `compileDeck` の結果を JSON 保存し、CDN（esm.sh 等）の最新 `viewer` で読む経路があるため、**`SceneDeck` には保存形式の版 `format: "kumu-scene/1"` を持たせる**。`viewer` / `createRenderer` は `format` を検証し、欠落または未知の版であれば「`compileDeck` と `viewer` の版を揃えて組み直す」旨を日本語 `KumuError`（または描画前診断）で明示して止める。

IR の座標単位は **`pt`** に統一する（Google Slides Encoder 境界でのみ `1 pt = 12,700 EMU` に変換する）。

```ts
export const SCENE_FORMAT = "kumu-scene/1" as const;

export type SourceOrigin = {
  readonly file?: string;
  readonly pointer: string; // RFC 6901 JSON Pointer（"" はルート）
  readonly expandedBy?: {
    readonly composer: string;
    readonly component: string;
    readonly origin: SourceOrigin;
  };
};

export type ResolvedColor = {
  readonly role?: RoleColor; // Google テーマスロットへ写像したい場合のみ保持
  readonly hex: string;      // 6 桁大文字（# なし）
  readonly alpha?: number;   // 0..1（既定 1）
};

export type RectPt = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
export type TextLayoutState = "resolved" | "estimated";

export type SceneDeck<L extends TextLayoutState = TextLayoutState> = {
  readonly format: typeof SCENE_FORMAT;
  readonly title: string;
  readonly pageSize: { readonly w: number; readonly h: number }; // 960 x 540 pt
  readonly theme: ResolvedTheme;
  readonly composer: string;
  readonly textLayout: L;
  readonly pages: readonly ScenePage<L>[];
  readonly diagnostics: readonly Diagnostic[];
};

export type ScenePage<L extends TextLayoutState = TextLayoutState> = {
  readonly id: string;            // Scene 論理 ID（例: "p1"）
  readonly pageName?: string;     // ファイル名 stem（pageKey 計算・リンク用）
  readonly pageLayout: string;
  readonly background: ResolvedColor;
  readonly notes: string;
  readonly origin?: SourceOrigin;
  readonly nodes: readonly SceneNode<L>[];
};

export type SceneNode<L extends TextLayoutState = TextLayoutState> =
  | ShapeNode      // kind: "shape"（rectangle / round-rectangle(+cornerRadius) / ellipse / chevron / can 等）
  | TextNode<L>    // kind: "text"（paragraphs（文節 \v 保持）+ L="resolved" なら確定済み lines: readonly TextLine[] 必須）
  | LineNode       // kind: "line"（直線・折れ線・矢印・論理 ID による接続端情報）
  | ImageNode      // kind: "image"（ref, fit, aspectRatio, crop, alt）
  | IconNode       // kind: "icon"（name: "tabler:cloud", color: ResolvedColor。wsrv.nl 化は Google Encoder のみ）
  | TableNode<L>   // kind: "table"（列幅 pt, 行高さ pt, セル結合・罫線・セルテキスト）
  | GroupNode<L>;  // kind: "group"（children: readonly SceneNode<L>[]）
```

### 5. 不変コンテキスト（`CompileContext`）と `VirtualFS`

```ts
export interface VirtualFS {
  resolve(...paths: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
  isAbsolute(path: string): boolean;
  exists(path: string): boolean;
  readText(path: string): string;
  readBytes(path: string): Uint8Array;
  identity?(path: string): { entry: string; target: string };
}

export type CompileContext = {
  readonly fs: VirtualFS;
  readonly theme: ResolvedTheme;
  readonly segmentJa: (text: string) => ReadonlySet<number>; // 同期 BudouX + コンテキスト内メモ化
  readonly composer: ResolvedComposer;
  readonly brand: { readonly copyright: string; readonly company: string };
  readonly resolveAsset: (relPath: string, fromDir: string) => string;
  readonly warn: (d: Diagnostic) => void;
};
```

- Layout 段階は既存の `core/text.ts` 見積もりを使うため、`CompileContext` に実フォント `Glyphs` は入れず、`resolveTextLayout(scene, glyphs)` の引数として分離する。
- Node は `nodeFs()`、ブラウザーは `memoryFs(files)`、`serve` の依存収集は `trackingFs(baseFs, attempted)` を注入する。
- `GoogleClient` クラスに認証トークン・`quotaProject`・429 の `HOLD`・待機計測（`Clock`）・`fetch` 差し替えをインスタンス化する。

### 6. 数値・文字仕様の仕分け（Python 互換コードとの切り分け）

| 対象 | 扱い | 理由 |
|---|---|---|
| `pyRound`（2 進値の half-even 丸め） | **仕様を維持し `roundHalfEven` に改名** | `Math.round` に変えると `0.5` / `2.5` / `-1.5` 等で数値仕様が変わる。half-even はバイアスを避ける妥当な仕様として維持する |
| `chars`（コードポイント分割） | **仕様を維持し `codePoints` に改名** | サロゲートペアを壊さないための必須仕様 |
| `spec/decimal.ts`（棒グラフ目盛り・10 進整形） | **仕様を維持し `chart-scale.ts` に改名・最小化** | グラフ軸ラベルに浮動小数誤差を出さないために必要 |
| `spec/py.ts`（CPython 3.11 `vectorNorm`・`splitlines`・`asciiDigits`・`PY_SPACE`・`fixed`） | **削除（標準演算 / 10 進整形へ統合）** | Python 実装とのビット一致のためだけに残っていた再現コード。距離計算は `Math.hypot` で十分 |
| `core/py.ts` の `fsum`（Shewchuk 和） | **Phase 3 で正規化 `requests.json` / `compare` 差分を確認のうえ削除または最小化** | 差が出なければ削除、出る箇所があれば該当計算のみ残す |
| `pyIn` / `pyMod` / `pyQuote` | **削除または意味のあるヘルパ名へ置換** | Python 標準ライブラリの直訳名を外す |
| `OLD_KEYS`, `MONO_ESTIMATE_EM` 旧互換, `raw`, `upgrade.ts` | **削除** | 後方互換不要の前提により撤廃 |

### 7. 命名規則の刷新（`agent-first.md` の徹底）

後で削除する旧実装（`deck.ts`・`spec/page.ts`）の内部改名は行わず、新層・共通層の構築に合わせて適用する（`@kumu/core` 境界の `KumuError` / `roundHalfEven` / `codePoints` の機械的 import 改名のみ例外）。

#### A. ブランド接頭辞の統一（すべて `kumu` 系へ一本化）

| 対象 | 現行 | 刷新後 |
|---|---|---|
| 例外クラス | `OdError` | `KumuError` |
| 要素のソース位置 | `odPath` / `odFile` | IR 上は `origin: SourceOrigin`、SVG は `data-kumu-path` / `data-kumu-file` |
| コンパイル実行 ID 既定値 | `run: "od"` | Scene 論理 ID と Google 物理 ID に分離し廃止 |
| Drive `appProperties` キー | `kumu_composer` | **`kumu_slide_composer`**（`kumu_slide_revision`, `kumu_doc_body`, `kumu_doc_fonts` と統一） |
| Google マスターのテーマ目印 | `ai-deck-factory theme=...` | **`kumu theme=...`**（旧目印の読み取り・互換ガードは置かない） |
| グラフ棒の代替テキスト目印 | `ai-deck-factory bar` | **`kumu bar`**（旧目印の読み取り・互換ガードは置かない） |

#### B. 公開 API・関数名・オプション型・内部型の統一

- **公開コンパイル入口:** `loadDeck` + `presentationOf` / `compileDeck` を **`compileDeck(input, CompileOptions)`** に統一（戻り値: `CompileResult`）。
- **オプション型:** `*Opts` をすべて **`*Options`** に統一。
- **動詞の固定（Slides / Docs 共通）:** `read*`（ファイル読込）、`parse*`（解析）、`resolve*`（名前解決・継承・テキスト行確定）、`compile*`（IR 生成）、`encode*`（外部 API 要求化）、`render*`（視覚出力）、`lint*`（点検）。Docs の `loadTheme`（合成）と Slides の `loadTheme`（名前検索）の同名異義を解消し、Docs の色ロール名も Slides の公開語彙（`HEADING`, `MUTED`, `ACCENT_TEXT`, `TABLE_HEADER`, `TABLE_HEADER_TEXT`）と整合させる。
- **同名異義の型衝突を禁止:** `Line` → `TextLine` / `RoutedArrow`、`Spot` → `SlotRect` / `SpotlightSpec`、`Theme` → `ResolvedTheme` / `NamedTheme` / `DocThemeSpec`。`Dict` / `Obj` と 1〜2 文字型（`Ty`, `Ch`, `Pt`, `R`, `M`）を廃止する。
- **スキーマ型名の一本化:** 1〜6 文字の略号（`"s"`, `"md"`, `"hn"`, `"bivals"` 等）を廃止し、自己説明的な型名（`"string"`, `"markup"`, `"nonNegativeInteger"`, `"color"` 等）に統一する。
- **ファイル名・パッケージ名:**
  - `packages/*/src/` 配下のライブラリ・CLI ソースは **kebab-case** に統一する。
  - `tools/` および `packages/slides/tools/` には `.sh`・`.py` が snake_case で混在しているため、**開発スクリプト群は既存の snake_case を維持し、無用な参照書き換えとディレクトリ内混在を避ける**。
  - ワークスペース内部パッケージ名は **`@kumu/*`** に統一する。

### 8. `.d.ts` 生成とパッケージング方式

`tools/build_npm.ts:30-39` の正規表現書き換えと未解決 import 検出の仕組みはそのまま活かし、**書き換え対象パターンを `kumu-core` から `@kumu/*` 全パッケージへ拡張する**だけで対応する（新規依存も Compiler API の独自コードも増やさず最小限で保つ）。

## 着工前に確定すべき設計判断（Phase 0）

| # | 論点 | 推奨案 | 代替案とトレードオフ |
|---|---|---|---|
| 1 | npm 公開パッケージの粒度 | **モノレポ内部は 7 パッケージ、npm 公開は引き続き `@mats16/kumu` の 1 パッケージ（`.`・`./compile`・`./viewer`）にバンドルする** | 個別公開はバージョン同期・利用者インストール・ライセンス集約が煩雑 |
| 2 | 共通 Schema Builder の実装方式 | **外部依存ゼロの軽量 TS Schema Builder を `@kumu/core/schema` に自作する** | Zod / Valibot 導入案もあるが、日本語エラー・`--brief` 生成・類義語ヒント（`nearKey` / `SYNONYMS`）・バンドル最小化の相性は小規模自作が優位 |
| 3 | `kumu/viewer` の入力型 | **`SceneDeck`（`format: "kumu-scene/1"`）のみを受け取る**。既存 Google デッキの描画（`compare` / `inspect`）用に `@kumu/slides-google` に `fromGooglePresentation(p): SceneDeck<"resolved">` を置く | `presentations.get` 互換を `viewer` に残すと Google 構造が抜けない |
| 4 | `raw` エスケープハッチ撤廃に伴う比較画像の撮り直し | **完全撤廃**し、比較用見本 7 ファイルの `raw: {"radius": …}` を削除したうえで、Phase 3 で実 Google にて該当ページを組み直して `fixtures/compare` の参照画像を更新する | 角丸半径はデッキ内一定（テーマの `cornerRadius`）の設計のため正規キーへの昇格は行わない |

## 段階的な改修プラン（単一 PR 内のチェックポイント）

各フェーズで変更した公開仕様・テスト・スキル・生成物（`viewer.gen.ts` 等）・配布設定は、後ろへ先送りせず同一フェーズ内で同期する。

### Phase 1: 同期 BudouX とグローバル状態の DI 化（要求不変）

**やること**
- `packages/core/src/budoux.ts` を同期関数化し、`engine.ts` の 2 パス組版（`prefetch` 用 `Deck`＋`phrasePrefetch`）と `core/text.ts` の `state.collect` / `state.phrases` を削除する。あわせて不要になる `fixtures/slides/{navy,blue,white}/phrases.json` および `packages/slides/test/replay.ts`・`spec.test.ts` の `setPhrases` を削除する。
- `CompileContext` と `VirtualFS`（`nodeFs`, `memoryFs`, `trackingFs`）を導入し、モジュールグローバル状態（`theme.ts` の `state`, `core/text.ts` の `state`, `read.ts` の `files`/`reads`, `spec/page.ts` の `env`, `spec/files.ts` の `OPENING`）をすべて引数渡しへ移す。
- `packages/slides/src/compile.ts`（直列ロック）と `host-browser.ts` の `AsyncLocalStorage` を削除する。
- `GoogleClient` を導入し、`google/request.ts` の `WAITED`, `HOLD`, `PACED`, `config`, `CLOCK` と `google/net.ts` のグローバル差し替えをインスタンス化する。`google/drive.ts` の `.desk/comments.json` 直読みを `ignoredCommentIds` 引数へ改める。

**チェックポイント条件**
- 複数テーマ・複数仮想ファイルの `loadDeck` / `compileDeck` を `Promise.all` で並列実行しても相互汚染しないテストが通ること。
- 削除する `phrases.json` を除き、`fixtures/slides/{navy,blue,white}/requests.json` および全 `fixtures/` が **1 バイトも変わらず**通ること。

### Phase 2: 5 パッケージへの境界再編と共通基盤の整備（要求・Docs 出力不変）

**やること**（※ ファイル移動コミットと編集コミットを分離する）
- ワークスペースをまず **5 パッケージ**（`@kumu/core`, `@kumu/google`, `@kumu/slides`, `@kumu/docs`, `@kumu/cli`）に再編する（Slides の 3 分割は Phase 6 で実施）。
- `@kumu/google` に `carry(paths, { rasterizeSvg })` を導入し、`google/drive.ts` → `raster.ts` 依存を断つ。
- `@kumu/cli` へ Slides / Docs ルーティングを移し、`slides/src/cli.ts:339` の `await import("../../docs/src/cli.ts")` を削除する。Slides / Docs 間の CLI サブコマンド・フラグ規約を整理する。
- `@kumu/core` から業務ルール（`brand.ts` の著作権検査等）を上位へ移す。また例外・文字・丸めの共通境界として `OdError` → `KumuError`、`pyRound` → `roundHalfEven`、`chars` → `codePoints` の機械的改名をここで完了させる（テスト・スキル・`smoke_node.mjs` も同時更新）。

**チェックポイント条件**
- 静的インポート解析でワークスペース境界越えの相対参照 0 件・許可依存違反 0 件。
- 正規化 `requests.json` および `fixtures/docs/expected/*.json` が不変のまま、`bun test`・`bunx tsc --noEmit -p .`・`bun run test:node` が通ること。

### Phase 3: 単一スキーマ基盤・`SourceOrigin`・`raw` 撤廃と参照画像更新

**やること**
- `@kumu/core/schema` に軽量な型推論付き Schema Builder を実装し、Slides（要素・ページ・デッキ・テーマ・レイアウト・Composer 部品）と Docs（テーマ）のスキーマを 1 ソース化する（型名は自己説明的な名前に統一）。
- JSON パース直後に AST へ `SourceOrigin` を付与し、Composer 展開で `expandedBy` チェーンとして引き継ぐ。`KumuError` と `Diagnostic` に `origin?: SourceOrigin` を持たせる（配置段の `origin` 付与は Phase 4〜5 の新要素モジュールで行う）。
- 旧実装（`deck.ts`・`spec/page.ts`）の内部色名や snake_case の全面書換は行わず、新パイプライン前半の整理に集中する：
  - `OLD_KEYS`・`MONO_ESTIMATE_EM` 旧互換・`spec/py.ts` の不要 Python 再現コード（`vectorNorm`, `splitlines`, `asciiDigits`, `PY_SPACE`, `fixed`）を削除（`fsum` は正規化 `requests.json` / `compare` に差がないことを確認して判断）。
  - Docs の色ロール名を Slides 公開語彙と整合させ、`loadTheme` の同名異義を `read*` / `resolve*` で解消する（テーマファイルのキーのみ変更、`fixtures/docs/expected/*.json` の出力は変えない）。
- **`raw` と `upgrade` の撤廃（専用コミット）:**
  - `raw`・`upgrade.ts`・`kumu upgrade` を削除し、該当する `skills/`・テストを同時更新する。
  - `raw: {"radius": …}` を使用している比較用見本 7 ファイル（`fixtures/parity/{markup,arch_lakehouse,shapes,arch_dark,arch_cloud}.json`、`fixtures/samples/{diagram,text}.json`）から `raw` を取り除く。
  - **必須:** 上記 7 ファイルに該当するページを実 Google で組み直し、`fixtures/compare` の対象ページ画像・`presentation.json`・`expected.json` および `fixtures/slides/*/requests.json`・`parity.json` を更新する。

**チェックポイント条件**
- 読み込み（Load/Parse）・スキーマ検証・Composer 展開のエラーおよび警告が、正規表現逆引きなしに正確な `origin`（`file`・JSON Pointer）で解決するテストが通ること。
- `fixtures/docs/expected/*.json` が不変、`skill.test.ts` および撮り直し後のフォントあり `compare.test.ts` が通ること。

### Phase 4: `SceneDeck` IR 最小縦切り（`page` + `text` + `box` で全バックエンド貫通）

**やること**
- `SceneDeck<L>`（`format: "kumu-scene/1"`, `L = "resolved" | "estimated"`）・4 つの ID 概念・`@kumu/core` の `resolveTextLayout(scene, glyphs)`（段落内 `\v` を強制改行として扱う）を実装する。
- 最小スライス（`page` 枠組み + `text` + `box`）について、最初から公開語彙（`RoleColor`・`divider`・camelCase）で新しいパイプラインを全バックエンドへ貫通させる：
  - Layout: `elements/text.ts` が既存 `core/text.ts` 見積もりと `phraseParts` で `SceneNode<"estimated">[]` を生成（要素 `origin` を直接付与）
  - Text Layout 確定: `resolveTextLayout(scene, faces | domGlyphs)` が行を確定
  - Render / Viewer: `SceneDeck` を受けて SVG 描画・WebView 表示（`format` 検証込み）
  - Lint: `SceneDeck` + `origin` を直接点検
  - Google Slides: `encodeGoogleSlides(scene, target)`（確定済み `lines` から直接 `\v` と UTF-16 レンジ生成・角丸合成・物理 ID 発行・エンコード後要求の正規化ハッシュ算出）、`fromGooglePresentation(p)`、および `compare` の構造照合用オフラインエンコード経路を実装
- 未移行要素のみ旧経路へ委譲する明確な一時ブリッジ（`legacy-bridge.ts`）を置き、既存テストを壊さない。

**チェックポイント条件**
- `text` + `box` のページが旧 `deck.ts` / `local.ts` / `breaks.ts` を通らずに SVG・Viewer・Lint・Google Encoder を通過し、`pagesOf` 相当の正規化比較テストで現行 `requests.json` と一致すること。
- 既存全テストが通ること。

### Phase 5: 残要素の縦切り移行と `SpecPage` 解体（要求不変）

`spec/page.ts`（1,797 行）を以下の 5 グループに分割し、最初から公開語彙・厳密型・`origin` 付きで 1 グループずつ `SceneDeck` 経路へ移行して一時ブリッジから外す。各グループ完了ごとに正規化要求比較テストとフォントあり `compare` を確認する。

1. `image-meta.ts` ＋ `elements/{tag,num,icon,list,image}.ts`（`IconNode` の `resolveIcon` 直接連携を導入）
2. `elements/{card,stat,code}.ts`
3. `elements/{table,gantt,bars}.ts`（`chart-scale.ts` 統合、`resolveTextLayout` による表の行高さ確定を検証）
4. `elements/{container,flow,arrow,spotlight}.ts`（`row`, `stack`, `grid`, `frame`, 自動段配置、障害物回避矢印、覆い分割）
5. ページ種別（`cover`, `divider`, `blank`, `areas`, `badges`, `kicker`, `takeaway`, `background`）

**チェックポイント条件**
- 全組み込み要素・Composer・`spotlight`・`areas` が一時ブリッジなしで `SceneDeck` を生成し、主要境界から `Dict` / `Obj`（`any`）が消えていること。
- 正規化要求比較テストが不変であり、ブラウザー `compileDeck` と Node の配置が完全一致すること。

### Phase 6: 旧経路撤去・Slides 3 分割・公開 API 統合・生成物同期

**やること**（※ ファイル移動コミットと編集コミットを分離する）
- 一時ブリッジと旧モジュールを一括削除する：
  - `deck.ts`, `local.ts`, `breaks.ts`, `spec/colors.ts`（二重変換）
  - `host.ts`, `host-browser.ts`（`#host` 条件分岐の廃止）
  - `renderer.ts` の `iconOf()` 正規表現逆パース
  - `compile-deck.ts` の `LOC` 正規表現・`warning++` 順序対応・`odPath` / `odFile`
  - `composer.ts` の `Origins.user()` 文字列書き換え
  - `spec/files.ts` の `specWhere()` 12 文字部分一致
- `@kumu/slides` を **`@kumu/slides-core`（`/compile`・`/lint` 分離）・`@kumu/slides-render`・`@kumu/slides-google`** の 3 パッケージへ分割する。
- 公開 API・識別子を最終形に確定する：
  - `loadDeck` / `presentationOf` / `compileDeck` を **`compileDeck(input, CompileOptions)`** に統合、`*Opts` → `*Options` 統一、`kumu_composer` → `kumu_slide_composer`
  - **専用コミット:** `THEME_MARK` → `kumu theme=...`、`BAR_MARK` → `kumu bar` へ切り替え、関連フィクスチャ（`fixtures/slides/*/{requests,masters}.json`, `fixtures/slides/parity.json`, `fixtures/template/*.json`, `fixtures/spec/cases.json`）を更新する（描画画素には影響しない）
- `gen_viewer.ts` を実行して `viewer.gen.ts` を再生成し、`tools/build_npm.ts` の `.d.ts` 書き換えパターンを `@kumu/*` へ拡張する。
- `skills/`、`docs/`（`rendering.md`, `new-element.md`, `lint.md`, `architecture/`）、`AGENTS.md`、`tools/smoke_node.mjs` を最終形に合わせて更新する。

**チェックポイント条件**
- `browser.test.ts` で `/compile`（`node:`・WASM・Google・Lint 混入ゼロ）と `/viewer`（`node:`・WASM・Google・コンパイラ混入ゼロ）のバンドル検査が通ること。
- 旧接頭辞（`OdError`, `odPath`, `odFile`, `ai-deck-factory`, `pyRound` 等）がソースコードに残っていないこと（凍結入力 `fixtures/python/` および保存済み比較データ `fixtures/compare/` は除外）。

### Phase 7: 最終検証ゲートと PR まとめ

**やること**
- 下表の必須検証ゲートをすべてスキップなしで実行し、結果を単一 PR の説明に記録する。
- PR 説明・リリースノートに破壊的変更とコミット構成を明記する。`AGENTS.md` の規則に沿い、リリースノートには **「v0.3.x で作成した Google Slides デッキは新テーマ目印（`kumu theme=`）を持たないため、`kumu new` で作り直す」** 旨を 1 行書く（互換コードは書かない）。あわせて `SceneDeck` 公開型・`format: "kumu-scene/1"`、`OdError` → `KumuError`、`loadDeck` → `compileDeck` 統合、`kumu_slide_composer`、`kumu bar`、`raw` / `upgrade` 廃止を列挙する。

## 必須検証ゲートと判定基準

`bun test` は環境不足（フォント・Chrome 未配置）で重要テストをスキップするため、PR 完了判定は次をすべて満たすこととする。

| ゲート | 実行対象 | スキップ可否 | 合格基準 |
|---|---|---|---|
| 型・単体・結合テスト | `bun test` / `bunx tsc --noEmit -p .` | 不可 | 全件 pass・エラー 0 |
| Google の状態の同値性（Slides） | 旧実装と新実装の要求を `localJson` に写した全 fixture デッキ（172 ページ）。`fixtures/slides/{navy,blue,white}/requests.json`・`parity.json` は新しい要求の期待値 | 不可 | 写した状態の差分 0。差のあるページは実 Google で撮り直し、画素が期待値以内（実施: 168 ページ一致、残り 4 ページは samples p6 を撮り直し） |
| Docs 出力の同値性 | `fixtures/docs/expected/{basic,themed}.json` | 不可 | Phase 1〜7 を通して差分 0 |
| バンドル境界・ブラウザー検証 | `browser.test.ts`（Chrome 必須）・`webfonts.test.ts` | **不可**（Chrome 必須） | `/compile`・`/viewer` の禁止モジュール混入 0、Node との配置同値、Web フォント読込・再描画テスト全件 pass |
| 描画一致（画素・構造） | `compare.test.ts`（`parity`, `samples`, `parity-white`, `parity-blue`, `parity-layouts`, `badges`） | **不可**（フォント必須） | フォント欠如による skip が 0 件。`pixels.gslides` が既存期待値 + `SLACK` 以内、`structure`（オフライン Encoder 経由照合）の想定外差分 0 |
| 改行一致（調整用＋ホールドアウト） | `compare.test.ts` の `fit` および `corpus`（`--text`） | **不可**（フォント必須） | `wrap`・`wrap?` が **0 件**。`corpus` は設計調整に使わず最終検証のみに使用（調整に使った場合は新 seed で再生成） |
| npm 配布・Node / CLI 検証 | `bun run test:node`（`build_npm.ts` + `smoke_node.mjs`）＋ `tools/smoke_bin.sh` | 不可 | tarball 構成・`.d.ts` strict 型検査・`npx` / `bunx`・単体バイナリ・ライセンス表記が全件 pass |
| スキル整合性 | `slides/test/skill.test.ts`・`docs/test/skill.test.ts` | 不可 | スキルの参照キー・JSON 例・ギャラリー画像・Composer 見本が全件 pass |
| 実 Google 撮り直し（`raw` 撤廃分） | `raw` を削除した見本 7 ファイルの該当ページ | **不可**（Phase 3 必須） | 実 Google で再生成し `fixtures/compare` の画像・`presentation.json`・`expected.json` を更新済みであること |
| 実 Google 結合検証 | `KUMU_TEST_DRIVE_FOLDER_ID=<Drive folder ID>` で `packages/cli/test/live.test.ts`・`packages/docs/test/live.test.ts` | opt-in | 実行した場合は pass を記録。未実行の場合は「実 Google 結合検証未完了」と PR に明記し、完了扱いにはしない |

- **フィクスチャ更新と品質承認の分離:** `KUMU_WRITE_FIXTURES=1` や `KUMU_UPDATE_COMPARE=1` による期待値更新は、意図した仕様変更専用コミットで行い、視覚劣化（画素差増・`wrap` 発生）を期待値書き換えで隠さない。

## 実装で変えた判断（2026-12-08）

計画どおりにしなかった点と、その理由・影響・確かめたこと。

- **契約 2 を「正規化要求の不変」から「Google の状態の同値」に替えた。** Encoder は同じ書式の範囲をまとめ、要らない書式を送らないので、正規化した要求とページのハッシュが変わる（今までに組んだデッキは次の build で全ページを 1 度組み直す。docs/release.md に記載）。代わりに、旧実装と新実装の要求を `localJson`（組んだあとの Google の状態の写し）に写して 172 ページで比べ、168 ページが完全に一致した。残る 4 ページは samples p6 のテーマ・composer 違いで、旧実装が浮動小数の誤差でピルの角の円を 1 つ余分に描いていた。このページは実 Google で組み直して撮り直し、画素の差は保存済みの期待値と一致した。
- **文字枠の大きさは、Layout で Google が持てる大きさに丸める（`layout/helpers.ts` の `googleSize`）。** Google は図形の大きさを 3,000,000 EMU の正方形の縮尺（小数 4 けた）で持ち、行はその幅で折り返す。丸めを Encoder だけに置くと、手元・ブラウザーの行が Google と違う幅で決まる。IR の値は pt のままで、EMU は Encoder の境界から出ない。IR が「どの出力でも同じ行になる大きさ」を持つという判断で、Google 以外の出力先を足すときはその出力先の丸めと比べ直す。
- **lint の規則は 1 つの実装（`lint.ts`、presentations.get の形を読む）に置き、手元の点検も Encoder が送る要求を `localJson` に写した形で読む。** Google のデッキの点検（画面で直した文字、保存先のテーマとの照合）は Google の形を読むしかない。規則を SceneDeck 用に二重に持つと、同じ規則の結果が手元と Google で食い違う。指摘の場所は図形の ID（`specLocs`）と警告が持つ場所で付け、SceneDeck の `origin` を重ねる（`html.ts` の `sceneDiagnostics`）。Phase 4 の部分実装 `lintScene` は本番から呼ばれていなかったので消した。
- **Node だけの部品は、まとめた `/node` の入口を作らず、ファイルごとの入口（`@kumu/core/font`・`@kumu/core/subset`・`@kumu/slides-render/raster`）のままにした。** どのパッケージも `"./*": "./src/*.ts"` で出しており、`/node` を足すと同じものを別の名前で出すだけになる。ブラウザーの束に Node の部品が入らないことは、`browser.test.ts` の束の検査で確かめる。slides-render から slides-core へは `import type` だけを許し、境界の検査（`boundaries.test.ts`）で止める。共有の Iconify・PNG の URL は `@kumu/core/icons` に置いた。
- **`compare` の画素は出荷する描画（SceneDeck → `scene-svg.ts`）で比べ、形の差は Google の状態の写し（`local.ts`）と比べる。** `local.ts` は、`lint` の Google 段と `compare` の形の差が「Google が持つ形」を読むために残した。presentations.get の描画は `google/decode.ts` の `fromGooglePresentation` → `resolveTextLayout` → `scene-svg.ts` に統一し、重複していた `svg.ts` と `slides-google/src/scene.ts` は廃止した。切り替えで、暗い地の見本の small の差が 0.3〜0.4% 増えた（角丸の破線の枠を、手元は角まで描き、Google には角のない 4 本の線で送る）。

## リスクと軽減策

| リスク | 影響 | 軽減策 |
|---|---|---|
| 意図しない Google 描画の変化 | 保存済み `fixtures/compare` 画像との比較基準が崩れる | 旧実装と新実装の要求を Google の状態（`localJson`）に写して全ページ比べ、差のあるページは実 Google で撮り直す。`raw` 撤廃（撮り直し込み）と `kumu theme=` / `kumu bar`（描画不変）は専用コミットに分ける |
| 保存済み `SceneDeck` JSON と最新 `viewer` の版ずれ | アプリが保存した旧形式 JSON を CDN の最新 viewer が壊れた形で描画する | `SceneDeck` に `format: "kumu-scene/1"` を持たせ、未知の版は直し方を示して停止する |
| 単一 PR の差分肥大化 | レビュー負荷が上がり、意図しない回帰が見落とされやすい | Phase 1〜7 を責務別のコミット列（ファイル移動コミットと編集コミットを分離）として積み上げ、各コミットでテスト通過を保つ |
