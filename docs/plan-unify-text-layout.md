# テキスト行確定エンジンの一本化と `toSvg` / `slides-google/scene.ts` の廃止（計画）

状態: 実装・検証完了（2026-12-08）。ユーザーの指示により、スキル追従と本改修を 1 本にまとめる。

## 目的

#120 の大規模改修では「行の決定は `@kumu/core/scene`、描画は `@kumu/slides-render`、Google の形の読み書きは `@kumu/slides-google`」と責務を分けたが、移行前の 2 モジュールが `@kumu/slides-google` に残っている。

- `packages/slides-google/src/scene.ts`（272 行）: `@kumu/core/scene` と重複する行決定エンジン（`TEXT_X`・`LINE`・`MARGIN`・`NO_START`・`NO_END`・`NO_BOLD`・`shapeTextFrame`・`Glyphs`・`Faces`・`wrap`・`layoutText`）。`lint.ts`、`svg.ts`、見本生成ツール（`gen_corpus.ts`・`gen_fit.ts`・`gen_kern_fit.ts`）、`scene.test.ts` が参照している。
- `packages/slides-google/src/svg.ts`（429 行）: 2 つ目の SVG 描画処理（`toSvg`）と色の解決処理（`Ctx.color`）。`toSvg` を呼んでいるのはテストだけで、本番コードからは呼ばれていない。presentations.get を描く本番の経路は既に `fromGooglePresentation` → `resolveTextLayout` → `renderScenePageToSvg` として存在し、`@mats16/kumu` の公開 API にもなっている。

現状の問題:
1. テキストの行決定を変えるたびに 2 か所を同時に直さないと、画像と lint の行が食い違う。
2. `packages/cli/test/scene.test.ts` の行決定ユニットテストが `slides-google/src/scene.ts` 側だけを見ており、`@kumu/core/scene` 側の退行を検知できない。
3. 描画と色変換が `slides-render` / `encode.ts` と `svg.ts` に二重化している。

本計画では **`@kumu/core/scene` には一切手を入れず**（公開形式 `kumu-scene/1` は変えない。背景画像の描画修正に伴い `viewer.gen.ts` は再生成する）、`slides-google/src/scene.ts` と `toSvg` を廃止して責務を 1 つにそろえる。`lint.ts` が presentations.get の形を読む設計（[docs/plan-zero-based-architecture.md](plan-zero-based-architecture.md)）自体は維持する。

## 先に決めること（着手順の判断項目）

### 1. 書体を省略したテキストの既定書体（`FONT` vs `deckFont(p)`）
- 現行の `lint.ts` は `slides-google/src/scene.ts` の `family()` を通じて `FONT`（`Noto Sans JP`）を既定にしている。
- 一方 `fromGooglePresentation`（`google/encode.ts`）は `deckFont(p)`（マスターのテーマから得たデッキの書体）を既定にしている。`lint.ts:329` でも既に `const font = deckFont(p)` を算出して `createTextMetrics(font, mono)` には渡している。
- 共通の `toTextParagraphs(text, { defaultFont })` にまとめるとき、`lint.ts` が `deckFont(p)` を渡すか `FONT` を渡すかで、テーマの書体が `Noto Sans JP` でないデッキの lint 結果が変わり得る。
- **方針案**: まず `lint.ts` から `deckFont(p)` を渡して `fixtures/lint/expected/` に差が出るか確かめる。差がなければ `deckFont(p)` に統一し、差が出た場合はどちらの振る舞いが正しいかを差分を見て決める（現行維持が妥当なら `lint.ts` は `defaultFont: FONT` を明示する）。

### 2. `toSvg` 削除前に `fromGooglePresentation` の不足を確認すること
`svg.ts` が扱っていて `fromGooglePresentation`（現 `google/encode.ts:677`）がまだ扱っていない点を確認し、必要なら `google/decode.ts` 側で補う（マスター・レイアウトの要素、背景の色、ノートは既に対応済み）。
- **背景画像（`stretchedPictureFill`）**: 現状の `fromGooglePresentation` は `pageBackgroundFill.solidFill` だけを読み、`stretchedPictureFill?.contentUrl` を無視している。`backgroundNodes` の先頭に全面の `image` ノードとして入れるか確認する。
- **位置を持たないプレースホルダー（`e.shape.placeholder && !e.transform`）**: `svg.ts:373` は描かないが、`fromGooglePresentation` は `mat(undefined)` が単位行列になり `(0, 0)` に出得る。`toNodes` でスキップする。
- **`video`・`sheetsChart`・`fontFamily` の危険文字**: `render.test.ts` の XSS テスト（`fontFamily: "x'\"/><script>"`）を含め、`fromGooglePresentation` → `renderScenePageToSvg` で安全に描画され、既存テストの検証内容が欠けないことを確認する。

## 変更内容

### 1. `packages/slides-google/src/google/decode.ts` の新設（Google の形を読む処理の集約）
`google/encode.ts` は外部 API への要求を作る処理（`encode*`）に専念させ、presentations.get JSON を読む処理を `google/decode.ts` へ切り出す。
- `google/encode.ts` から以下を移動:
  - `fromGooglePresentation`（公開 API 名は変えず、`packages/cli/src/index.ts` の import パスのみ `@kumu/slides-google/google/decode` に差し替える）
  - `schemeOf`・`resolveGoogleColor`・`ptOf`（`pt` に統一）
  - 段落変換 `toTextParagraphs(text, opts?)`（`fromGooglePresentation` 内のローカル `toParagraphs` を関数として切り出す。`fontFamily` の制御文字・引用符除去を含む）
- `Presentation` 型もここ（または `geometry.ts`）に置き、参照先をそろえる。
- `packages/core/src/scene.ts` は変更しない（`fallbackFrom` などの lint 専用フィールドを `SceneDeck` / `kumu-scene/1` に足さない）。

### 2. `packages/slides-google/src/lint.ts` の更新と `slides-google/src/scene.ts` の削除
- `lint.ts`:
  - `Faces`・`shapeTextFrame`・`layoutParagraphs`・`runWeight`・`CELL_X` を `@kumu/core/scene` から直接 import する。
  - `toTextParagraphs` を `./google/decode.ts`、`pt` を `./geometry.ts` から import する。
  - `tableCells` は `svg.ts` 廃止後は `lint.ts` しか使わないため、`lint.ts` 内のローカル関数に移す。
  - `Lines.of`: `layoutParagraphs(this.faces, toTextParagraphs(sh.text, { defaultFont }), avail)` を呼ぶ。
  - `Lines.unverified`:
    - 書体フォールバック・欠落字・未検証書体の判定は、**行を決める前の入力**（`toTextParagraphs` が返す `TextParagraph` の各 `TextRun` と `this.faces`）で字ごとに行う:
      - `const wt = runWeight(run);`、`const [actualFam, , actualWt] = this.faces.glyph(c, fam, wt);`
      - `actualFam !== fam` なら「ほかの書体で描く」理由を返す（現行と同じく連続する該当文字列を丸めて表示）。
      - `!this.faces.has(c, actualFam, actualWt)` なら「字幅を見積もっている」理由を返す。
      - `!VERIFIED.has(actualFam)` なら「Google で確かめていない」理由を返す。
    - 枠より広い 1 行の判定は `layoutParagraphs(this.faces, paras, avail, cell)` の `lines` から現行どおり `l.w > avail + 0.01` で行う。
- `packages/slides-google/src/scene.ts` を丸ごと削除する。

### 3. `packages/slides-google/src/svg.ts`（`toSvg`）の削除とテストの公開経路への切り替え
- `toSvg`・`pageBases`・`pageNotes`・`SvgOptions`（`breaks` を含む）を削除する。
- `src/` が `svg.ts` から参照していたものだけを適切な場所へ移し、`packages/slides-google/src/svg.ts` 自体を削除する:
  - `mat`・`mul`・`ap`・`M`: `packages/slides-google/src/geometry.ts` へ移す（ここしか使っていない）。
  - `pt`: `packages/slides-google/src/geometry.ts` にまとめる（`compare.ts`・`google/decode.ts`・`lint.ts` が参照）。
  - `TextFrame`・`ResolveImage`: 既に `@kumu/slides-render/scene-svg` に定義があるため、そちらを直接 import する（`compare.ts` は既に `SceneFrame` として import 済み）。
  - `Presentation`: `google/decode.ts` に置く（`slides.ts`・`compare.ts`・`compare_pages.ts`・テストが参照）。
- `toSvg` を呼んでいるテスト（7 ファイル・約 20 か所）を、公開経路 `fromGooglePresentation` → `resolveTextLayout` / `renderScenePageToSvg` に書き換える:
  - `packages/cli/test/breaks.test.ts`: `toSvg(q, i, { metrics })` を `renderScenePageToSvg(fromGooglePresentation(q), i, { metrics })` に置換。`breaks: again` の確認は、`resolveTextLayout(fromGooglePresentation(q), new Faces(metrics))` の全 `text` ノードおよび `table` セルで `lines.some((l) => l.soft)` が `false` であることを直接検証する。
  - `packages/cli/test/compare.test.ts`（約 12 か所）
  - `packages/cli/test/scene.test.ts`（3 か所）
  - `packages/cli/test/lint.test.ts`（1 か所）
  - `packages/slides-google/test/layouts.test.ts`（2 か所）
  - `packages/slides-google/test/role-colors.test.ts`（1 か所）
  - `packages/slides-google/test/render.test.ts`（2 か所）

### 4. 見本生成ツール（`packages/slides-google/tools/`）の更新
- `gen_corpus.ts`・`gen_fit.ts`・`gen_kern_fit.ts`: 再エクスポートを介さず、`Faces`・`TEXT_X`・`layoutParagraphs` を `@kumu/core/scene` から、`toTextParagraphs` を `../src/google/decode.ts` から直接 import する。

### 5. テストの配置整理
- `packages/core/test/scene.test.ts`（新設）: 現在 `packages/cli/test/scene.test.ts` にある行決定のユニットテスト（「行を決める（書体なし）」および `Faces`・`layoutParagraphs`・`runWeight` の禁則・折り返しテスト）を `@kumu/core/scene` を直接呼ぶ形で移す。
- `packages/slides-google/test/`: `google/decode.ts` の変換テスト（`toTextParagraphs` の `weightedFontFamily.weight >= 600`・末尾 `\n` 除去・`fromGooglePresentation` のプレースホルダー／背景画像）を追加する。
- `packages/cli/test/scene.test.ts`: CLI・HTML・書体ファイル結合テストを残す。

### 6. ドキュメント・スキルの更新
- `.agents/skills/tune-svg-google/SKILL.md`: engine 層の修正箇所を `packages/core/src/scene.ts` 1 か所とし、「2 か所に重複している」注意書きを削除する。
- `docs/rendering.md`: 冒頭および本文の `slides-google/src/scene.ts`・`svg.ts` への言及を `@kumu/core/scene`・`scene-svg.ts` の 1 経路にそろえる。
- `docs/plan-zero-based-architecture.md`: 390 行の「`svg.ts` は残した」旨の記述を廃止後の構成に合わせて更新する。
- `AGENTS.md`: `packages/slides-google` の構成一覧から `svg.ts`・`scene.ts` を外し、`google/decode.ts` を記載する。

## 実装時の判断

- ユーザーの指示（2026-12-08）により、スキル追従と本改修を現在のブランチ・1 本の PR にまとめる。
- 単位変換 `pt` と行列の `mat`・`mul`・`ap`・`M` は `geometry.ts` にまとめ、デコード・lint・compare が直接参照する。`geometry.ts` と `google/decode.ts` の循環依存を避け、デコードに残っていた行列計算も共用する。
- 書体省略時は、lint とデコードの両方を `deckFont(p)` に統一する。Noto Sans JP 以外の書体の省略を回帰テストで確かめる。
- 背景画像は、切り抜きが 0 の `image.crop` で全面に伸ばす。新しい `fit` の値は足さない。既存レンダラーは 0 の crop を縦横比保持で描いていたため、明示的な crop は 0 でも Google の枠に伸ばすよう判定を修正し、viewer を再生成する。
- `encodeGoogleSlides` はページ背景として再現できる最背面の全面伸長画像を、`updatePageProperties.pageBackgroundFill.stretchedPictureFill` で書き戻す。通常画像の明示的な `crop` は空・全辺 0 でも要求生成前に拒否する。Google の `createImage` は元画像の縦横比を保つため、受け入れるとローカル描画の引き伸ばしを失う。各レイヤー・入れ子も同じ事前検証を通し、制約と対処を利用者向けスキルに記載する。
- 行決定の回帰テストは core へ移し、禁則の字幅は小さい測定値の表で固定する。書体ファイルの取得に依存せず実行できる。

## 検証手順

`@kumu/core/scene` は変更しない。背景画像を全面に伸ばすため `scene-svg.ts` の crop 判定を修正したので、`gen_viewer.ts` と `gen_skill_gallery.ts` を再実行し、`viewer-gen.test.ts` を通す。

1. `bun test packages/core/test/scene.test.ts packages/cli/test/breaks.test.ts packages/cli/test/lint.test.ts packages/cli/test/compare.test.ts packages/cli/test/scene.test.ts packages/slides-google/test/render.test.ts packages/slides-render/test/viewer-gen.test.ts packages/cli/test/boundaries.test.ts`
2. `bun test`（全テスト通過、`fixtures/` に意図しない差分がないこと。`defaultFont` の決定に伴う差分があれば内容を精査する）
3. `bunx tsc --noEmit -p .`
4. `bun run test:node`（`packages/cli/src/index.ts` の `fromGooglePresentation` の import パス変更を含む公開バンドルの検証）

## 検証結果（2026-12-08）

- `bun test`: 1,042 pass、12 skip、0 fail（57 ファイル）。スキップは opt-in の実 Google テスト。Chrome・ローカルサーバーを使うため sandbox 外で実行した。
- `bunx tsc --noEmit -p .`: 成功。
- `NPM_CONFIG_CACHE=/tmp/kumu-unify-npm-cache bun run test:node`: 成功。tarball を空のフォルダに入れ、公開入口の `fromGooglePresentation`、描画、型、npx・bunx を確認した。npm の通常キャッシュに対する権限制約を避けるため、一時キャッシュを指定した。
- `gen_viewer.ts`・`gen_skill_gallery.ts`: 再生成済み。ギャラリー画像と `fixtures/` に差分なし。
- `skill-creator/scripts/quick_validate.py`: `skills/kumu-slides` と `.agents/skills/tune-svg-google` の両方が成功。
- 最後に追加した video・sheetsChart を含むエスケープ確認も、変換・描画・パッケージ境界の 37 テストで成功。
- `packages/core/src/scene.ts` と公開シーン形式は最終的に変更していない。
- 続けてユーザーの許可を受け、My Drive 直下の専用フォルダーで Slides の実 API テスト 11 件、Docs の実 API テスト 2 件が成功した。
- 5 見本・69 ページを Google で作り直し、large・medium・small の計 207 画像を取得した。ベースライン補正の 5 候補では現行の 2% が最小（large の画素差は平均 0.313%、最大 0.70%）だったため、補正値は維持した。比較方法・期待値・注記は変更していない。
- 背景画像の 2 ページを別途作り、共通変換・描画経路で Google と比較した。背景だけは画素差 0.00%、位置付きプレースホルダーへ文字を入れたページは 0.08%。位置のないプレースホルダーは実見本では返らなかったため、単体テストで確認した。
- `fromGooglePresentation` の経路も実データ全 69 ページで比較した。親のプレースホルダーの文字書式の継承には従来からの限りが残る。詳細と測定値は [compare.md](compare.md)・[rendering.md](rendering.md)・[live-check.md](live-check.md) に記録した。

- 実 Google での確認と校正のあと、最終状態で `bun test` を再実行し、1,042 pass・12 skip・0 fail（57 ファイル）を確認した。控えの corpus seed 1〜6 と fit の行比較も元の期待値で通過した。`bunx tsc --noEmit -p .` と `git diff --check` も成功し、`fixtures/` と core のソースに差分はない。全体テストの 12 skip は、別コマンドですべて実行済みの opt-in Google テスト。

- 独立レビューで、空・全辺 0 の crop を Google に書き戻すと縦横比保持に変わる経路を検知した。明示的な crop を共通の事前検証で拒否し、背景・前景・入れ子・origin の回帰を追加した。修正後の全 1,042 テスト、型、Node パッケージ確認は成功した。描画は変更していないため校正値は維持される。

- PR レビューでは、Google のネイティブ背景は直接書き戻せる点を修正した。ページ背景として意味が等しい最背面の全面伸長画像を `stretchedPictureFill` へ変換し、それ以外の crop は引き続き拒否する。実 Google で背景を書き戻す前後の 1600×900 の全画素が一致した。修正後は全 1,044 pass・12 skip・0 fail、型、Node パッケージ確認が成功した。
