# 計画: アーキテクチャレビュー（旧実装の引きずり整理）と README 更新方針

状態: v5 に基づく実装・ローカル検証完了（2026-12-09）。Step 1〜6 を実装し、D1〜D5 は範囲外のまま維持する。PR 化は §5 に従う。

## 1. 全体評価

#120〜#125 により、Slides・Docs ともに「環境非依存 IR（`SceneDeck` / `DocumentIR`）→ 単一テキスト行確定（`@kumu/core/scene`）→ 描画（`@kumu/slides-render`）・Google エンコード（`@kumu/slides-google` / `@kumu/docs-google`）」という骨格は整った。

一方で、**モジュールグローバル可変状態・旧 `Deck` クラス継承構造・旧 2 パッケージ構成（`kumu` / `kumu-core`）・Python 実装（`ai-desktools` の `build_slides.py`）移植期の名残**が、状態管理・継承境界・ユーティリティ重複・ドキュメントに複数残っている。

### 意図された現行設計として維持するもの（変更対象外）

- **`core/text.ts` 見積もり＋`resolveTextLayout` の 2 段構成**（[plan-zero-based-architecture.md](plan-zero-based-architecture.md) 契約 1）: Browser `compileDeck` と Node の配置を 100% 一致させるため維持する。
- **`layout/helpers.ts` の `googleSize` 丸め**: Google が 3,000,000 EMU 正方形の縮尺を小数 4 桁で保持する仕様に合わせて手元・ブラウザー・Google の改行を一致させる意図的判断。ただし Google 以外の出力先を追加する際の制約であることは設計注記として残す。
- **`lint.ts` が `presentations.get` 形式で 1 実装に統一されている構造**: ローカル点検と Google 保存済みデッキ点検の規則乖離を防ぐため維持する。
- **`htmlSlides` が lint 結果を埋め込む仕様**（`skills/kumu-slides/references/frontend.md:25`・`tools/smoke_node.mjs`）: 公開 API の仕様として維持し、矛盾している `packages/cli/src/index.ts:2` のコメント側を実態に合わせる。
- **`fixtures/python/` の凍結入力**: `AGENTS.md` の規約どおり変更しない。
- **v0.x の互換方針**: 旧キー・旧目印を読む移行コードや互換ガードは追加しない。

---

## 2. 過去の実装を引きずっている部分（レビュー結果一覧）

| 優先度 | # | 項目 | 主な該当箇所 | 引きずっている旧設計と構造的弊害 |
|---|---|---|---|---|
| **高** | A1 | モジュールグローバル可変状態の残存 | `packages/google/src/request.ts` (`defaultGoogleClient`), `packages/slides-core/src/layout/helpers.ts` (`lastRun`), `packages/slides-google/src/google/build.ts` (`iconsOk`) | `AGENTS.md` の「No module-global mutable state」に反する。`defaultGoogleClient` が `Clock`・トークンを共有し、`lastRun`・`iconsOk` がプロセス横断で書き換わる |
| **高** | A2 | `Deck extends SceneBuilder` 継承による破壊的 ID 書き換えと `as never` 5 箇所 | `packages/slides-google/src/google/deck.ts` (`Deck`, `makeDeck`), `engine.ts`, `google/tools.ts`, `google/build.ts`, `create.ts:400`, `packages/cli/src/slides.ts` | 旧 `Deck` クラス中心設計の残存。`finish()` が親クラスの配列・辞書を論理 ID→物理 ID へ破壊的書き換えし、`compileToSceneDetailed` に `makeBuilder` コールバックと `as never` 5 箇所を強制 |
| **中** | A3 | `slides-core/theme.ts` のデッドコードと Google Slides 専用処理の混在（凝集度） | `packages/slides-core/src/theme.ts`, `layout/compile-scene.ts` | 旧 2 パッケージ時代の残骸。未使用 4 関数と `slides-core` 未使用の Google 要求組み立て群が同居（純関数のため `browser.test.ts` の束検査には引っかからないが凝集度が低い）。`themeFromDeck` は公開 API の一部であり本 PR の範囲外で別途判断 |
| **中** | A4 | `htmlLoaded` の `resolveTextLayout` 3 重実行と `rebuild.ts` 配置ミス、`index.ts` コメント不整合 | `packages/slides-google/src/html-deck.ts`, `packages/slides-google/src/rebuild.ts`, `packages/cli/src/index.ts:2` | `htmlLoaded` 経由で `resolveTextLayout` が 3 回・`encodeGoogleSlides` が 2 回走る。汎用 `serializedRebuild` が `slides-google` に置かれ、`index.ts` のコメントが `htmlSlides` の実態と食い違う |
| **中** | A5 | 画像メタ解析・`wsrv.nl` `png()` の重複とパッケージ境界検査の抜け | `packages/slides-core/src/spec/image-meta.ts`, `packages/docs-core/src/images.ts`, `packages/docs-core/src/doc.ts`, `packages/cli/test/boundaries.test.ts` | 画像ヘッダ解析が 3 箇所、`wsrv.nl` `png()` が 2 箇所に重複。`boundaries.test.ts` の `node:` 検査が `docs-core` のみで `slides-core` 等が対象外 |
| **中** | A6 | Python 移植期・旧世代の残骸（期待値変更や要確認を含む） | `packages/slides-google/src/lint.ts`, `google/build.ts`, `google/notes.ts`, `packages/slides-core/src/consts.ts`, `compile-deck.ts`, `composer.ts`, `packages/core/src/py.ts`, `tools/build_npm.ts` | 廃止済み `e.odPath` 参照、`wsrv.nl` 正規表現抽出、`pyQuote`、`deckShape`（`snake_case` 変換）、旧コメント（`kumu_composer`・`#host`）が残存。`legacyFooter`・`compile-deck.ts:51` はテスト意図・期待値影響の確認が必要 |
| **範囲外** | A7 | `ai-desktools` とのファイル共有約束（`placedPath`・`iconsOk` 配置） | `packages/slides-google/src/google/build.ts:107,293`, `packages/google/src/request.ts:104` | `placedPath` の `/tmp` 固定と `iconsOk` のファイル名は `ai-desktools`（`check_slides.py`・`build_slides.py`）との共有前提。kumu 単体で変えると連携が壊れるため本 PR 範囲外（§6 参照） |
| **範囲外** | A8 | Slides / Docs 間の CLI・テーマ指定の非対称性、`@kumu/slides-render` 改名 | `packages/cli/src/cli.ts`, `slides.ts`, `docs.ts`, `packages/slides-render/` | Docs の `--theme-file` → `--theme-dir` 統一は CLI 破壊的変更、`@kumu/slides-render` 改名は全パッケージ波及のため本 PR 範囲外（§6 参照） |

---

## 3. 各項目の詳細とリファクタリング方針

### A1. モジュールグローバル可変状態の解消

**現状の証拠**
- `packages/google/src/request.ts:282-291` の `defaultGoogleClient` とトップレベル転送関数 4 つ（`request`・`batch`・`pace`・`thumbnail`）:
  - `defaultGoogleClient` は認証トークン・`Clock`（計測履歴・待機ログ）を保持する可変インスタンス。並行実行や複数回実行で `Clock` 計測・トークン状態が共有される。
  - 転送関数のうち `batch`・`pace`・`thumbnail` はリポジトリ全体で呼び出しゼロ。`request` は `packages/cli/test/live.test.ts` と `tools/live_compare.ts` の 2 ファイルのみが使用。
  - `defaultGoogleClient` を既定引数で参照しているのは `packages/google/src/drive.ts`、`packages/slides-google/src/{create,compare}.ts`、`packages/slides-google/src/google/{build,notes,pages,thumbs}.ts`、`packages/docs-google/src/google.ts`（計 8 ファイル）と、`packages/docs-google/test/live.test.ts`（`trash` の `client` 省略）。
- `packages/slides-core/src/layout/helpers.ts:41-46` の `let lastRun = 0`（`newRun()`）: プロセス内で共有される可変カウンタ。しかも Google 物理 ID 用で `slides-google`（`deck.ts`・`encode.ts`）からしか呼ばれない。
- `packages/slides-google/src/google/build.ts:293` の `export const iconsOk = { file: ... }`: モジュールグローバル可変オブジェクトであり、`packages/cli/test/compat.test.ts` が `iconsOk.file = ...` で書き換えている。

**方針**
1. `packages/cli/test/live.test.ts` と `tools/live_compare.ts` を `new GoogleClient()` の `client.request(...)`（および `slideIds(pid, client)`）に書き換えたうえで、**トップレベル転送関数 4 つ（`request`・`batch`・`pace`・`thumbnail`）と `defaultGoogleClient` をすべて削除**する。残る 8 ソースファイルと `packages/docs-google/test/live.test.ts` は `client: GoogleClient` を必須引数（または必須オプション）で明示注入する（CLI 入口でのみ `new GoogleClient()` を生成）。なお `client` を必須にすれば、既定値に頼っていたテストの渡し漏れは事前に全件洗い出さなくてもコミット単位の検証ゲート（`bunx tsc --noEmit -p .`）で確実に拾える。
2. `newRun()` は `packages/slides-google/src/google/encode.ts` 側へ移す。`build` の `google/added-element` 判定（`${run}_` で始まるか、`lint.ts:653-657`）と `pagesOf` の正規化（`^${run}_\d+`、`build.ts:78`）が形式に依存しているため、**今の形（英数字で始まり、`_` で区切る先頭文字列）を保つ**。最小案として、今の `Date.now()` ベースのまま `lastRun` をモジュール変数ではなく呼び出し元（encode を呼ぶ側）に持たせるだけでもグローバル可変状態違反は解消する。
3. `iconsOk` のモジュールグローバル書き換えを廃止し、`checkIcons` / `PlanOptions` / `BuildOptions` へ `iconsCacheFile?: string` を引数注入する（既定パス自体を `ai-desktools` から切り離すかは本 PR 範囲外の §6 で判断する）。

### A2. `Deck extends SceneBuilder` 継承の解体と `google/tools.ts`・`as never`（5 箇所）の廃止

**現状の証拠**
- `packages/slides-google/src/google/deck.ts:14` が `export class Deck extends SceneBuilder` を維持し、`finish()` (L45-75) で親クラスのフィールド（`slides`, `pageNames`, `pageFiles`, `pageBases`, `pageLayouts`, `pageBackgrounds`, `textBounds`, `specSources`, `codeIds`）を論理 ID から Google 物理 ID へ **in-place で破壊的書き換え**している。同ファイルの `makeDeck` (L79) も `Deck` インスタンス前提。
- `packages/slides-core/src/layout/compile-scene.ts:45-50` が `Deck` を差し込むためだけにジェネリックな `makeBuilder` 引数を保持している。
- `packages/slides-google/src/google/build.ts:29-39` の `DeckTheme` インターフェースは旧モジュール分離時代の遺物（大半が optional + `any`）で、`google/tools.ts:7` が `deck as unknown as { reqs: ... }` でキャストしている。
- `as never` が **5 箇所** に残存している:
  - `packages/cli/src/slides.ts:239, 240, 438, 439`（4 箇所）
  - `packages/slides-google/src/create.ts:400`（1 箇所）
- **`makeDeck` および `new Deck(` の参照箇所（計 8 ファイル）**:
  - `src/`（3 ファイル）: `packages/slides-google/src/create.ts`、`packages/slides-google/src/engine.ts`、`packages/slides-google/src/google/deck.ts`
  - テスト（5 ファイル）: `packages/slides-google/test/corner-radius.test.ts`、`packages/slides-google/test/replay.ts`、`packages/slides-google/test/group.test.ts`、`packages/cli/test/lint.test.ts`、`packages/cli/test/compare.test.ts`

**方針**
1. `compileToSceneDetailed` から `makeBuilder` コールバックを削除し、不変のコンパイル結果 `{ scene, meta, theme, themeCtx }` を返すようにする（`meta` に `pageFiles`, `pageBases`, `pageLayouts`, `nodeLocs`, `codeIds`, `layoutDefs`, `warningSources`, `fs` をまとめる）。
2. `Deck extends SceneBuilder` の継承を廃止し、**コンポジション**へ切り替える：`slides-google` 側で `encodeGoogleSlides(resolvedScene, ...)` の戻り値（`EncodedDeck`）と `meta` から不変の `BuiltDeck`（物理 ID マップ済みの `BuildDeck` 互換オブジェクト）を純粋関数で組み立てる。この際、`SceneBuilder.build` を 2 回呼ぶと spotlight の覆いが 2 重に足される（`packages/slides-google/src/google/deck.ts:47`）ため、**`compileToSceneDetailed` が組んだ `SceneDeck` をそのまま使い回し、`build` を呼び直さない**（取り違えは `fixtures/slides/parity.json` のページハッシュ差分で検知できる）。上記 8 ファイルのテスト書き換えを最小限に抑えるため、**`makeDeck(make, name, o)` の引数シグネチャを保ったまま**内部を `SceneBuilder` → `encodeGoogleSlides` の合成へ置き換える。
3. `packages/slides-google/src/google/tools.ts`（`deckThemeTools`）と `DeckTheme` インターフェースを廃止し、`google/build.ts` が **`google/theme.ts`（2b で移したもの）と `@kumu/slides-core/theme`（`deckFont`・`themePages` など D1 まで残るもの）から直接呼ぶ**。
4. `BuildDeck` の型定義を厳密化し、`packages/cli/src/slides.ts`（4 箇所）と `packages/slides-google/src/create.ts:400`（1 箇所）の `as never` 計 5 箇所、および `tools.ts` の `as unknown as` を完全撤去する。

### A3. `@kumu/slides-core/theme.ts` の段階的整理（本 PR は 2a・2b まで）

**現状の証拠と制約**
- **完全なデッドコード（リポジトリ全体で呼び出しゼロ）**:
  - `packages/slides-core/src/theme.ts:150` `place()`
  - `packages/slides-core/src/theme.ts:155` `runStyle()`
  - `packages/slides-core/src/theme.ts:166` `monoReqs()`
  - `packages/slides-core/src/theme.ts:454` `pyIn()`
- **`slides-core` 自身は使っていない Google 要求組み立て・比較群**:
  - `themeReqs` (L465), `numberReqs` (L403), `numberStyle` (L143), `numberTransform` (L395), `refont` (L437), `resolved` (L444), `themeDiff` (L479), `deckParts` (L457)、およびそれらだけが使う `emu` (L101)・`pt` (L102)・`paint` (L118)。
- **`slides-core` 自身がコンパイル時に使用している関数群（本 PR では動かさない）**:
  - `deckContext` (`theme.ts:431`) は `themeFromDeck` 未指定時に `themePages(name, t)` で `masters`・`layouts` を作り、`createThemeContext` (`theme.ts:84-85`) がそこから `scheme(o.pages)` で配色を、`deckFont(o.pages)` で書体を取得している。
  - さらに `LoadOptions.themeFromDeck` は `CompileOptions = Omit<LoadOptions, "run">` 経由で `@mats16/kumu/compile` の公開 API の一部になっており、テスト 7 か所以上（`layouts.test.ts:169, 209, 550, 552`, `engine.test.ts:116`, `corner-radius.test.ts:50`, `authoring-names.test.ts:51`）で使われている。`o.theme` 置換は `themeName` が `"inline"` になり `checkInlineTheme` に弾かれる恐れもあるため、残部移設は本 PR の範囲外（§6）とする。

**方針（本 PR の範囲）**
- **Step 2a（削除のみ）**: 未使用 4 関数（`place`・`runStyle`・`monoReqs`・`pyIn`）を削除する。
- **Step 2b（移設のみ・出力不変）**: `slides-core` 未使用の Google 要求組み立て群（`themeReqs`・`numberReqs`・`numberStyle`・`numberTransform`・`refont`・`resolved`・`themeDiff`・`deckParts`・`emu`・`pt`・`paint`）を `packages/slides-google/src/google/theme.ts`（新設）へ移設する。移設に伴い、これらを `@kumu/slides-core/theme` から読んでいる次のテスト 5 ファイルの import 先も合わせて更新する:
  - `packages/slides-google/test/create.test.ts:18`（`themeReqs`・`themeDiff`・`deckParts`）
  - `packages/cli/test/compat.test.ts:13`（`themeDiff`）
  - `packages/slides-google/test/layouts.test.ts:18`（`numberReqs`）
  - `packages/cli/test/lint.test.ts:15`（`resolved`）
  - `packages/slides-google/test/replay.ts:8`（`resolved`）

### A4. `htmlLoaded` の多重実行解消・`rebuild.ts` 移設・`index.ts` コメント修正

**現状の証拠**
- `skills/kumu-slides/references/frontend.md:25` に `htmlSlides` は「fonts, images and lint results embedded … the same as `kumu html`」と仕様が明記され、`tools/smoke_node.mjs` でも検証されている。食い違っているのは `packages/cli/src/index.ts:2` のコメント（「Google の操作と点検（lint）は CLI だけ」）の方。
- 一方、`packages/slides-google/src/html-deck.ts:50-56` の `htmlLoaded()` は、
  1. `loadDeck()` 内の `deck.finish()`（`resolveTextLayout` 1 回目 + `encodeGoogleSlides` 1 回目）
  2. `fixLines()` 内の `breakLines()` → `deck.finish(metrics)`（`resolveTextLayout` 2 回目 + `encodeGoogleSlides` 2 回目）
  3. `htmlLoaded()` 本体の `resolveTextLayout(l.deck.scene!, new Faces(metrics))`（`resolveTextLayout` 3 回目）
  と、同一デッキに対して `resolveTextLayout` が 3 回走っている。
- **依存関係と呼び出し元に関する制約**:
  - `sceneDiagnostics`（`packages/slides-google/src/html-deck.ts`）は `Deck` の `specLocs`・`codeIds`・`pageLayouts`・`encoded.idMap` に依存しているため、**`Deck` の継承を解体する Step 4 の後でないと 1 パス化できない**。
  - `compare`（`packages/cli/src/slides.ts:450-451`）は書体のファイルで行を決める処理（`fixLines`）を通さずに `presentationOf(l)` を取っているため、`compare` や `local()`（`packages/cli/src/slides.ts:253`）まで書体確定済みの 1 パスへ寄せると手元の形に `\v` が入り、`compare` の形比較や `fixtures/compare/expected.json` が動くおそれがある。
- `packages/slides-google/src/rebuild.ts`（18 行の汎用 `serializedRebuild`）は Google とも Slides とも無関係で、`packages/cli/src/serve.ts` でしか使われていない。

**方針（公開 API の振る舞いは変えない）**
1. `packages/cli/src/index.ts:2` のコメントを実態（`htmlSlides` は lint 結果を埋め込む）に合わせて修正する。
2. Step 5 の 1 パス化は **`htmlLoaded`（および `htmlSlides` / `serve` の HTML 生成経路）の 3 重実行解消に絞る**（「`compileToSceneDetailed` で `SceneDeck<"estimated">` を作成 → `deckFonts` で書体取得 → `resolveTextLayout` を 1 回だけ実行 → その確定済み `SceneDeck<"resolved">` を `toHtml` と `sceneDiagnostics`（`encodeGoogleSlides` 1 回）で共有」）。**`compare` と `local()` は `Deck` をほどいた後も同じ要求（`fixLines` の有無を含め現行どおり）を受け取れるよう呼び出し元を確かめるだけで、振る舞いは変えない**。
3. `packages/slides-google/src/rebuild.ts` を `packages/cli/src/`（`serve.ts` の隣またはインライン）へ移動する（ファイル移動コミットを分離）。

### A5. 重複ユーティリティの統合と `boundaries.test.ts` の強化

**現状の証拠**
- **画像ヘッダ寸法読取の 3 重実装**:
  - `packages/slides-core/src/spec/image-meta.ts`（PNG / GIF / JPEG / SVG）
  - `packages/docs-core/src/images.ts`（PNG / GIF / JPEG / WebP）
  - `packages/docs-core/src/doc.ts:72` `imagePx`（PNG 幅のみ）
- **`wsrv.nl` `png()` の重複**:
  - `packages/core/src/icons.ts:5-14` と `packages/docs-core/src/doc.ts:68-70` に同じ `quotePlus` + `png` が重複している。
- **静的境界テストの抜け**:
  - `packages/cli/test/boundaries.test.ts:41`: `node:` import 禁止チェックが `pkg === "docs-core"` のみ（`slides-core` や `core` のブラウザー層、`slides-render` のブラウザー向けファイルが対象外）。
  - `packages/cli/test/boundaries.test.ts:21`: `TYPE_ONLY` が `{}` のまま空で、コメント・テスト名と不整合。

**方針**
1. ヘッダ解析ロジック（PNG / JPEG / WebP / GIF / SVG）を `@kumu/core/image.ts`（新設）に 1 本化する。ただし **受け付ける形式の制限は呼び出し側ごとに残す**（例: `imageSize(bytes, { allow: ["png", "jpeg", "webp", "gif"] })` のように明示し、Docs で SVG を通して Google Docs の画像挿入が失敗する事故を防ぐ）。
2. `docs-core/src/doc.ts` の重複 `quotePlus` / `png` を削除し、`@kumu/core/icons` を参照する（SVG URL の `wsrv.nl` 変換自体を `docs-google` 境界へ移すかは `fixtures/docs/expected/` 変更を伴うため別判断とする）。
3. `packages/cli/test/boundaries.test.ts` を更新し、`slides-core` 全域・`docs-core` 全域・`slides-render` のブラウザー入口（`viewer.ts`, `renderer.ts`, `scene-svg.ts`, `webfonts.ts`）・`core` のブラウザー層（**`fs-node.ts` と `subset.ts` のみ除外**。`font.ts` は `node:` を読まないため除外しない）での `node:` import を静的禁止する。空の `TYPE_ONLY` は実態に合わせて整理する。

### A6. Python 移植期・旧世代残骸の掃除

**現状の証拠と対処**
1. **廃止済みの旧プロパティ・旧コメント（期待値への影響なし）**:
   - `packages/slides-google/src/lint.ts:443`: 廃止済みの `e.odPath` 参照（`|| /\/badges\/\d+$/.test(e.odPath ?? "")`）を削除する（`e.odPath` を設定する箇所は既に存在しない）。
   - `packages/slides-google/src/google/build.ts:286`: `wsrv.nl` URL をリクエスト JSON 文字列から正規表現抽出（`body.matchAll(...)`）する処理を見直し、**アイコン（`EncodedDeck.icons`）と URL の画像（`packages/slides-core/src/spec/elements/image.ts:13` が `png()` で変換した `EncodedDeck.images` または `ImageNode.ref` のうち `wsrv.nl` のもの）の両方**から構造的に取得して先読み対象が抜けないようにする。
   - `packages/slides-google/src/google/notes.ts:12`: `pyQuote` を意図を表す名前（`encodeQueryValue` 等）に改名する。
   - `packages/slides-core/src/composer.ts:73` と `packages/slides-google/src/google/build.ts:24` の旧キー名コメント（`kumu_composer` → `kumu_slide_composer`）、`tools/build_npm.ts:50` の旧 `#host` コメントを修正する。
   - `packages/core/src/py.ts`: 中身（`roundHalfEven`, `codePoints`, `strip`, `rstrip`, `isSpace`, `isDigit`, `sum`, `fsum`）はすべて実使されているため振る舞いは変えず、`PY_SPACE` 正規表現の毎回生成をモジュール定数化する（ファイル改名は影響が広いため本 PR では行わない）。
2. **`deckShape`（`snake_case` 変換）の廃止（期待値への影響あり）**:
   - `packages/slides-core/src/consts.ts:105-106` の `deckShape` を廃止し、`SceneBuilder` のメソッド引数を JSON と同じ `kebab-case`（`"round-rectangle"`）へ統一すると、**`fixtures/slides/{navy,white,blue}/resolved.json`、`fixtures/spec/cases.json`、`fixtures/parity/marks.json` に記録されている `"round_rectangle"` が `"round-rectangle"` に変わる**。
   - したがって Step 6 の専用コミットで `KUMU_WRITE_FIXTURES=1 bun test` により解いた形の期待値を更新し、PR 本文に理由（JSON 語彙への統一・描画と Google 要求は不変）を明記する。
3. **`compile-deck.ts:51` の shortcut と `legacyFooter`（要確認・本 PR 範囲外）**:
   - `packages/slides-core/src/compile-deck.ts:51` の shortcut が求めているのは人が読む場所文字列 `where`（`spec[0].body[1]` の形）であり、JSON Pointer の `origin` ではない。`origin` から作り直すと `where` 表記と `fixtures/lint/expected/` が変わり得るため、本 PR では触らず §6 の判断事項に含める。
   - `packages/slides-google/src/lint.ts:371, 449` の `legacyFooter` は古いデッキ互換ではなく、CLI は常に `layoutDefs` を渡すため CLI 経路では通らない。通るのは `lint(p)` をオプションなしで直接呼ぶテスト（`packages/slides-google/test/layouts.test.ts:143, 388`）のみ。消す前にテストの意図を確認する必要があるため、本 PR では削除せず §6 で確認する。

---

## 4. README および周辺ドキュメントのレビューと更新方針

### 結論

**`README.md` と `README.ja.md` は更新すべきである。** 現在の README は #120〜#125 以前（旧 2 パッケージ構成・Docs ローカル描画追加前）のまま止まっており、実態および `AGENTS.md` と乖離している。

一方で **`tools/build_npm.ts:46` が `README.md` / `README.ja.md` をそのまま npm の tarball に同梱する** ため、npm で読む利用者に不要な非公開パッケージの詳細や、スキルと重複する使い方を書きすぎない方針にする。

### 具体的な更新内容（`README.md` / `README.ja.md` 共通）

1. **公開入口の表へ差し替え、非公開 8 パッケージ構成は GitHub 絶対 URL で `AGENTS.md` へリンク（L9-12）**:
   - 旧の `kumu` / `kumu-core` 2 行表を削除し、npm 利用者が実際に使う **公開入口だけ**（`@mats16/kumu`（Node）、`@mats16/kumu/compile`、`@mats16/kumu/viewer`、CLI の `kumu` / `kumu-docs`）を簡潔に示す。
   - モノレポ内部の 8 パッケージ構成と境界ルールは `AGENTS.md` に委ねる。**`AGENTS.md` は npm の tarball に入らず相対リンクが npm ページ上で切れる**ため、GitHub の絶対 URL（`https://github.com/mats16/kumu/blob/main/AGENTS.md`）でリンクする。
   - あわせて L70 の `bun run build:npm` コメントに残る旧名 `kumu-core` を `@kumu/*` に直す。
2. **冒頭の位置づけを Slides / Docs 統一パイプラインへ更新（L5-18）**:
   - L7 の Slides だけの説明と `ai-desktools` への言及を整理し、「宣言的な入力（Slides: `slides/v1` JSON、Docs: `docs/v1` `doc.json` + Markdown）→ 型付き IR（`SceneDeck` / `DocumentIR`）→ ローカル描画（SVG・WebP・単一 HTML Viewer）および Google Slides / Google Docs」の流れを冒頭で簡潔に説明する。
   - `ai-desktools` や Python 版からの出自は `## Status` / 補足へ整理する。
3. **`## Usage` / `## 使い方` はスキルへの案内を主とし、CLI 例は最小限に保つ（L39-56）**:
   - `AGENTS.md` の「使い方は `skills/` に書き、README と `docs/` で繰り返さない」原則に従い、コマンド例を増やしすぎない。
   - スキル表の `skills/kumu-docs` 説明（L47）を #122 のローカルプレビュー（`lint`・`render`・`html`・`serve`）に追従させ、CLI の最小例にも Docs の 1 例（例: `kumu lint doc.json`）だけ揃えて「1 つの CLI で Slides と Docs を扱える」ことが伝わる程度にとどめる。
4. **`## Status` と日英差分の整理（L20-26）**:
   - `README.md:12` と `README.ja.md:12` にあった記述差（共通テキスト lint の有無等）を解消し、日英の構成と情報量を完全に一致させる。

### 周辺ドキュメントの同時点検箇所

Step 1 で合わせて直す旧表記：
- `docs/rendering.md` (L24, L101, L205, L206, L236), `docs/lint.md` (L36), `docs/slides-layouts.md` (L330, L372), `docs/release.md` (L61): 旧パッケージ名 `kumu-core` を `@kumu/core` に統一。
- `docs/live-check.md` (L10): 旧パス `packages/docs/test/live.test.ts` を `packages/docs-google/test/live.test.ts` に修正。
- `packages/*/README.md`: 現状の `docs-core`・`docs-google` に加え残り 6 パッケージへ薄い README を増やす必要はなく、全体構成は `AGENTS.md` に集約する。

---

## 5. 実行ロードマップ（段階的コミット列 → 単一 PR）

ユーザーの指示（段階を踏んだうえで 1 つの PR で出す）および `AGENTS.md` の「1 issue に 1 PR」に従い、**issue #12 から本整理用の 1 つの issue を立て、Step 1〜6 を責務別のコミット列として積み上げて 1 本の PR にまとめる**（[plan-zero-based-architecture.md](plan-zero-based-architecture.md) と同じ進め方）。

- **コミット規律:**
  - 各 Step 末（各コミット）で `bun test` と `bunx tsc --noEmit -p .` が必ず通る状態を保つ。
  - ファイルを移動するだけのコミット（例: `rebuild.ts` 移動など）と、中身を書き換えるコミットを分離し、Git の改名検出とレビュー性を保つ。
  - `fixtures/` の期待値を書き換える変更（Step 6 の `deckShape` 廃止）は専用コミットに分離する。

| Step | コミットのスコープ（この単一 PR に含めるもの） | 対象項目 | 期待値（`fixtures/`）・公開 API への影響 |
|---|---|---|---|
| **Step 1** | **README (`README.md`, `README.ja.md`) と周辺ドキュメントの現状同期** | §4 全般 | なし（ドキュメントのみ） |
| **Step 2a** | **`slides-core/theme.ts` の未使用 4 関数削除** | A3 (2a) | なし |
| **Step 2b** | **`slides-core/theme.ts` の Google 要求組み立て群の移設（対象テスト 5 ファイルの import 更新含む）+ `boundaries.test.ts` 強化** | A3 (2b) + A5 (境界検査) | なし（出力・ハッシュ不変） |
| **Step 3** | **モジュールグローバル可変状態の解消（トップレベル転送関数 4 つ・`defaultGoogleClient` 全削除、`lastRun` 移動、`iconsOk` 引数注入化）** | A1 | なし（`newRun` の ID 形式と `iconsOk` の既定パスは維持） |
| **Step 4** | **`Deck extends SceneBuilder` 解体・`makeDeck` 合成化（引数シグネチャ維持、対象 8 ファイル更新）・`google/tools.ts` 廃止・`as never` 5 箇所一掃** | A2 | なし（出力・ハッシュ不変） |
| **Step 5** | **`htmlLoaded` の `resolveTextLayout` 3 重実行解消（`compare`/`local()` は呼び出し確認のみで振る舞い不変）・`rebuild.ts` 移設・`index.ts` コメント修正** ※Step 4 に依存 | A4 | なし（公開 API および `compare` の振る舞い不変） |
| **Step 6** | **画像メタ（形式制限は呼び出し側維持）・`png()` 統合 + 旧残骸掃除（`e.odPath`・`pyQuote`・`wsrv.nl` のアイコン＋URL 画像からの構造取得・`deckShape` 等）** | A5 残り + A6 | **影響あり（専用コミット分離）**: `deckShape` 廃止で `fixtures/slides/{navy,white,blue}/resolved.json`・`fixtures/spec/cases.json`・`fixtures/parity/marks.json` の `round_rectangle` が変わるため `KUMU_WRITE_FIXTURES=1 bun test` で更新し理由を PR 本文に記載 |

---

## 6. 本 PR の範囲外（着手前にユーザーに聞く判断事項）

以下は破壊的変更・他ツールとの共有約束・テスト仕様の再確認を伴うため **本 PR には含めない**。実施する場合は、着手前にユーザーへ方針を確認したうえで別 issue / 別 PR として進める。

| # | 判断事項 | 対象箇所 | 確認すべきポイント |
|---|---|---|---|
| **D1** | **`themeFromDeck` の公開 API 扱いと `slides-core/theme.ts` 残部（`themePages`・`scheme`・`deckFont` 等）の移設**（旧 Step 2c） | `packages/slides-core/src/theme.ts`, `layout/compile-scene.ts` | `@mats16/kumu/compile` の `CompileOptions` から `themeFromDeck` を外してよいか。`createThemeContext` を `themeSlots(t)` 直接参照へ作り直し、`themeName` と検証規則（`checkInlineTheme` との兼ね合い）をどう保つべきか |
| **D2（#137 で実装済み）** | **`ai-desktools` と共有するキャッシュ・配置パスの廃止**（A7） | `packages/slides-google/src/google/build.ts:107,293` (`placedPath`, `iconsOk`) | `ai-desktools` の `check_slides.py`・`build_slides.py` とのファイル共有（`/tmp/slides_*`・`slides_iconify_ok_*`）を終了し、`KUMU_HOME` 配下へ集約し、`changed.json`・`shots.json` と `tempDir()`・`user()` を廃止（[設計](plan-kumu-home.md)） |
| **D3** | **Docs の `--theme-file` → `--theme-dir` 統一と CLI パーサー整理**（A8） | `packages/cli/src/docs.ts`, `slides.ts:151`, `cli.ts`, `skills/kumu-docs/` | Slides（#123）に合わせて Docs の CLI オプションと `doc.json` テーマ指定を破壊的に統一するか |
| **D4** | **`@kumu/slides-render` の改名**（A8） | `packages/slides-render/` および全ワークスペースの import | Slides / Docs 共通レンダラの実態に合わせて `@kumu/render`（または `@kumu/scene-render`）へ改名するか |
| **D5** | **`legacyFooter` 分岐と `compile-deck.ts:51` shortcut の扱い**（A6） | `packages/slides-google/src/lint.ts:371,449`, `packages/slides-core/src/compile-deck.ts:51` | `layouts.test.ts:143, 388` が `layoutDefs` なしで `lint(p)` を呼ぶ意図を残すべきか。`compile-deck.ts:51` の `where` 表記変更（`fixtures/lint/expected/` の差分）を許容するか |

---

## 7. 検証ゲート（コミット単位・PR 単位）

### コミット単位（Step 1〜6 の各コミット末で必須）

1. `bun test`（全件 pass。Step 6 の `deckShape` 専用コミット以外では `fixtures/` に一切差分が出ないこと。Step 6 の専用コミットは `KUMU_WRITE_FIXTURES=1 bun test` の後に再実行し、差分が `round_rectangle` → `round-rectangle` のみであることを確認）
2. `bunx tsc --noEmit -p .`（型エラー 0）

### PR 全体（最終仕上げ・PR 作成前にすべて必須）

1. `bun test`（全件 pass、`fixtures/slides/parity.json` と `fixtures/docs/expected/` に意図しない差分がないこと）
2. `bunx tsc --noEmit -p .`（型エラー 0）
3. `bun test packages/cli/test/boundaries.test.ts`（強化後の静的境界検査 pass）
4. `bun test packages/cli/test/browser.test.ts`（Chrome 実行込みで `/compile`・`/viewer` バンドルに `node:`・Google・WASM・`lint` が混入しないこと）
5. `bun run test:node`（`dist/npm` ビルド・tarball 展開・Node / `npx` / `bunx` / `.d.ts` strict 検査・`tools/smoke_node.mjs`・同梱 README のリンク確認）
6. `bun test packages/cli/test/compare.test.ts`（フォントありの描画・改行比較に退行がないこと）

### 実装時の補足（2026-12-09）

- `compileToSceneDetailed` は `{ scene, meta, pages, theme, themeCtx }` を返し、`builtDeck` が物理 ID のメタ情報を別に作る。再エンコードしても論理 ID と `codeIds` は書き換えない。`makeDeck(make, name, o)` の引数の並びは維持した。
- HTML は `prepareDeck` で要求生成前の結果を取得し、書体取得後の `resolveTextLayout`・`encodeGoogleSlides` をそれぞれ 1 回にした。既存の `Loaded` を受け取る `htmlLoaded` も残し、入力の `deck`・`requests` は変更しない。`loadDeck` 自体が行う初回のエンコードは、既存の呼び出し元のため維持している。
- 書体収集の `deckFonts` も SVG 描画をやめ、`fontNeeds` で必要な書体を走査する。選択ページ・空の run・箇条書き・空白だけの番号付きブロックと混在する本文・確定済みの代替書体を回帰試験し、通常の 1 ページ・2 ページの HTML とも `resolveTextLayout` が 1 回だけ呼ばれることを計測した。
- `newRun` は Google エンコーダー内で 64 bit の乱数を使う。モジュールのカウンターは持たず、先頭は英数字、要素番号との区切りは `_` のまま。ファイル名キー・ハッシュ付きページ ID が 50 文字以内に収まることも試験した。
- A6 の先読み元には、`EncodedDeck.icons` の名前集合では色違いを区別できず、`EncodedDeck.images` は手元のパスしか持たないため、エンコード済みの要求の `createImage.url`・`replaceImage.url`・背景の `contentUrl` を使った。変更ページだけを先読みし、アイコン・SVG の URL 画像・背景を網羅する。文字本文に書かれた URL は取得しない。
- 画像寸法の共通化に伴い、試験用 PNG にも完全なシグネチャと高さを持たせた。Slides は PNG・GIF・JPEG・SVG、Docs は PNG・GIF・JPEG・WebP、Mermaid の幅読取は PNG だけという制限を維持した。
- 期待値は `KUMU_WRITE_FIXTURES=1 bun test` で更新し、差分は `fixtures/slides/{navy,white,blue}/resolved.json` と `fixtures/spec/cases.json` の計 17 箇所の `round_rectangle` → `round-rectangle` だけであることを機械的に照合した。想定していた `fixtures/parity/marks.json` の差分は生じず、ページハッシュ・Google 要求・Docs 期待値・凍結した Python 入力も不変だった。
- 最終検証は `bun test` が **1,133 pass・12 skip・0 fail**（71 ファイル、1,145 件）。強化した境界検査・Chrome 実行込みのブラウザーテスト・保存済み Google 画像との比較も通過した。`bunx tsc --noEmit -p .`、`bun run test:node`（Node・strict 型検査・npx・bunx・同梱 README のリンク確認）、`git diff --check` も成功した。viewer とスキル見本画像も再生成し、見本画像に差分はなかった。実 Google の 12 件は opt-in のため未実行。
