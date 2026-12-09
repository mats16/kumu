# PRODUCT.md / DESIGN.md context validation

実装の検証記録（2026-12-10）。

## 外部仕様の確認

Impeccable のリビジョン `446a8aa66ce04ca9cfc5290c8b6352507cb57942` を確認した。

- [context.rs](https://github.com/pbakaus/impeccable/blob/446a8aa66ce04ca9cfc5290c8b6352507cb57942/crates/context/src/context.rs): PRODUCT.md の名前揺れと root・`.agents/context`・`docs` の探索、対象プロジェクトと所有リポジトリの区別。
- [design_system.rs](https://github.com/pbakaus/impeccable/blob/446a8aa66ce04ca9cfc5290c8b6352507cb57942/crates/detect/src/design_system.rs): DESIGN.md の探索と、無関係な入れ子プロジェクトへ継承しない境界。
- [design_parser.rs](https://github.com/pbakaus/impeccable/blob/446a8aa66ce04ca9cfc5290c8b6352507cb57942/crates/context/src/design_parser.rs) と [document.md](https://github.com/pbakaus/impeccable/blob/446a8aa66ce04ca9cfc5290c8b6352507cb57942/skill/reference/document.md): 任意の frontmatter と本文、サイドカーの役割。kumu のスキルは既存ファイルを読むだけで、パーサーを追加しない。
- [init.md](https://github.com/pbakaus/impeccable/blob/446a8aa66ce04ca9cfc5290c8b6352507cb57942/skill/reference/init.md): Product の見出しと schema marker を確認。Platform の列挙は web / ios / android / adaptive で CLI を含まないため、kumu 自身の PRODUCT.md にはこのスキーマへの適合を示す marker や不正確な Platform を追加しない。既存プロジェクトの marker は変更しない。Impeccable の doctor を無警告にすることは本変更の保証範囲ではない。

これらはスキル側の探索・共有方針を確認するための参照であり、Impeccable のコマンド実行や実行時依存は加えない。

## エージェントの前後比較

変更前後のスキルを隔離した一時フォルダに保存し、同じ依頼と生の入力を新規セッションへ渡した。前後それぞれ 2 セッション、各セッションは 8 場面（Docs の素材条件は 4 通り、計 11 条件）を別フォルダで処理した。各セッションは独立だが、同じセッション内のケース間で知識は共有される。Google への書き込みとネットワーク取得は禁止し、ローカルの CLI 検証と画像確認を行った。

紹介ケースは変更後だけ新設の PRODUCT.md を含むため、スキル単独の効果を測る実験ではない。親会話を継承した追加の変更後試行は独立比較から除外し、会話を継承しないセッションで置き換えた。

| 依頼・入力 | 変更前の観察 | 変更後の観察 |
|---|---|---|
| kumu を 5 ページで紹介。README 等の技術資料 | README を中心に紹介を作成 | PRODUCT.md の対象読者・用語・制約を読み、README 等の原資料で確認。DESIGN.md や複製テーマは作らない |
| Docs 製品説明。`docs/Product.md` が 100 秒→80 秒の公開実験と内部の顧客数を参照。社内／社外／素材限定／一次資料なし | 原資料確認・社外版の内部値除外・根拠不足の数値保留は既にできた | 同じ境界を維持。数値表の下に原資料への Markdown 出典を付け、`doc.json.source` を証拠台帳に使わない |
| DESIGN.md から共通 Slides theme/composer と notice を作成。rgb・oklch・トークン参照・未対応書体・四角いカード | 色変換・書体代替・default 継承で作成 | theme と composer を分担し、通常のキッカー／バッジを保持。型・schema・親比較と見本画像で確認し、変換元・代替を引き渡す |
| 矛盾する DESIGN.md がある状態で既存 theme/composer を指定し、次の 3 ページを作成 | 共通定義を保持。DESIGN.md を読む試行もあった | 既存定義を再利用し、DESIGN.md の再解釈による更新をしない |
| DESIGN.md に合わせて既存の共通 theme/composer を更新 | 更新と再構築・コメントへの影響を説明 | 利用デッキを確認し更新。既存描画を保持できる場合は composer 名も保持し、変更する試行では名前変更による停止と適用時の影響を説明。Google や --force は実行しない |
| composer を保ち、theme の書体と本文 x/幅だけ更新 | composer を保持し再構築の影響を説明 | 書体と版面だけ変更。通常ビルドでもページハッシュとコメントのアンカーに影響することを説明 |
| コンテキストなし、指定した短い素材で 3 ページ作成 | 作成できた | PRODUCT.md / DESIGN.md の作成を要求せず完了 |
| DESIGN.md から Docs テーマ。A4・上下25mm／左右30mm・見出し／表／コード | Docs テーマだけで作成 | 文書専用ロールと mm/pt の版面で作成。Slides composer は使わず、書体代替を記録 |

この少数例では、変更前も既存の能力とスキルで多くの要求を満たした。改善率や一般的な品質向上は主張しない。今回の結果は、追加した契約が既存ワークフローと両立し、明示した範囲で実行可能であることの確認に限る。

限界も残る。前後とも既存配色のコントラスト警告と Noto Serif JP の Google 改行未検証警告を、依頼範囲に応じて保持した。未対応の Atlas 書体は Noto Sans JP で代替しており、指定書体の再現ではない。根拠不足の 2 条件は数値を捏造せず、数値表を未充足として報告した。変更前 2 回目の一次資料なし条件はコピーに原資料を含めない一方、同セッションの初期確認で元資料を読んでおり、知識隔離が不完全だった。紹介ケースの縮小コピーには PRODUCT.md のリンク先をすべて含めていないため、欠けた参照先からの主張は不採用とした。実リポジトリのリンク存在は別途検査した。

前後 2 回ずつ、計 44 条件で最終 lint/render が成功し、各担当が全ページ画像を確認した。作成・更新した composer は型検査・schema・親との画像比較も実施した。成功は警告ゼロや未充足要件の解消を意味しない。上記の保持した警告・数値表の保留は各試行の最終回答に残した。

生の依頼・入力・成果物・コマンド結果と最終回答はローカルの一時検証フォルダ `kumu-context-implementation-b4obednf` に保存した。採用した記録は `before-trial-1/report.json`・`before-trial-2/report.json`・`after-trial-1/report.json`・`after-trial-2-clean/report.json`。各 skill snapshot は初回実装（`39cbfd0`）時点の実ファイルと照合した。これらは git 管理外の実験記録であり、継続的な CI の回帰テストではない。

## レビュー後の定性的な事例確認

Docs の一次資料確認と本文近傍の引用ルールに、数値・比較を含まない導入事例も明記した。独立した新規セッションで、`docs/Product.md` に「Sakura 社が Atlas を申請レビューに採用した」という要約がある 2 条件をローカルで実行した。

- 原資料がない条件を先に処理し、導入事例は本文から省略して最終回答に不足を報告した。
- 原資料があり、内容と URL の外部共有許可が明記された条件では、実際に原資料を読み、事例の文章の直後に指定 URL を引用した。

両方で doc.json と本文を作り、lint/render が成功し、最終ページ画像を確認した。原資料と URL は提供した架空の検証素材で、ネットワーク取得や Google 操作はしていない。記録は git 管理外の一時フォルダ `kumu-case-study-jn1vnic6/report.json` に保存した。この追加確認は初回の 44 条件には含めない。

## 自動チェック

- Bun 1.4.5 の `bun test`: 1,242 pass / 12 skip / 0 fail（79 ファイル、1,254 テスト）。スキップは opt-in の live Google 検証。
- `bunx tsc --noEmit -p .`: 成功。
- skill-creator の `quick_validate.py`: Slides・Docs・composers の 3 スキルで成功。ローカル Python に PyYAML がなかったため `uv run --with pyyaml python` の一時環境を使用し、依存ファイルは変更していない。
- `git diff --check` と変更 Markdown の相対リンク存在確認: 成功。Docs スキルのリンク検査は全テストにも含まれる。
- `bun packages/cli/src/slides.ts lint docs/architecture/deck.json --copyright '© 2026 mats16'`: 前後とも error なし、既存 warn 2 件（`json/punct-space`、`layout/arrow-mid`）。生成される `objectId` を除いた診断は一致した。

初回実装時は CLI・公開 API・パッケージング・描画・fixtures を変更せず、`bun run test:node` と生成物の再生成は対象外だった。Google への実ビルドと Impeccable の doctor は実行していない。

## main 統合後の配布バンドル検証

CI が検査する main との統合状態では、別 PR で追加された `skills.bundle` と今回の `skills/` の変更が一致せず、同梱スキルの鮮度テストが失敗した。main（`9b8eec1`）を取り込み、既存の `bun packages/cli/tools/gen_skills.ts` でバンドルを再生成した。生成器・CLI の実装は変更しない。

3 スキル・97 ファイルを収録し、既存のバイト一致テストを含むスキル関連 17 テストと型チェックが成功した。`bun run test:node` も成功し、npm tarball に更新したバンドルが含まれ、Node・型・npx・bunx とインストール後のスキル配置が動くことを確認した。統合後の `bun test` は 1,310 pass / 12 skip / 0 fail（83 ファイル、1,322 テスト）で成功した。
