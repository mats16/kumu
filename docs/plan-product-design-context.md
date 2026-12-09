# 計画: `PRODUCT.md` と `DESIGN.md` から資料の内容と実行可能な視覚定義を作る

状態: 実装・ローカル検証済み（2026-12-10）。`DESIGN.md` から theme・composer を作る方針を、3 スキルとルートの `PRODUCT.md` に反映した。検証記録は [product-design-context-validation.md](product-design-context-validation.md) を参照。

## 目的と方針

`PRODUCT.md` は、対象読者・目的・用語・主張の根拠として資料の構成と本文を作るために読む。`DESIGN.md` は、プロダクトの視覚方針から kumu の theme・composer を作成・更新するために読む。実プロジェクトでは Impeccable（`pbakaus/impeccable`）や `@google/design.md` と同じファイルを読み取り専用で共有する。

流れは次の 2 本に分ける。

- **内容**: `PRODUCT.md` と今回の素材 → 構成・本文・出典 → `deck.json` / `doc.json`。
- **見た目**: 既存の `DESIGN.md` → エージェントが theme と必要な composer を作成・検証 → 各資料がその定義を再利用。

theme は配色・書体・版面などの値を、composer は部品やページの組み方を実行可能な形で持つ。変換後の通常の資料作成では、この 2 つを使えばよく、毎回 `DESIGN.md` を解釈し直す必要はない。Docs は文書テーマのみを使い、composer は Slides の仕組みとして扱う。

kumu 自身には `PRODUCT.md` を用意する。既存の `navy` テーマや composer の値・ルールを写した `DESIGN.md` は新設しない。ドッグフーディングでは既存の [docs/architecture/deck.json](architecture/deck.json) を維持し、`DESIGN.md` からの変換は別の検証用プロジェクトで試す。

## スコープ

### 実装するもの

1. `skills/kumu-slides`・`skills/kumu-docs` に、`PRODUCT.md` の任意参照と、`DESIGN.md` から theme を作る手順を追記する。
2. `skills/kumu-slides-composers` に、`DESIGN.md` の部品・形・組み方を必要な composer に落とす手順を追記する。既存 composer が要件を満たせば再利用し、新規ファイルは作らない。
3. リポジトリルートに kumu 自身の `PRODUCT.md` を作り、[docs/architecture/README.md](architecture/README.md) から参照する。
4. [agent-first.md](agent-first.md) § Checking に沿って、変更前後の複数回比較でエージェントの挙動を検証する。

### 実装しないもの

- CLI・コンパイラ・スキーマ・lint の実装と `fixtures/` の変更。コンパイラは引き続き明示入力のみを読み、コンテキスト探索はエージェントが行う。main で追加されたスキル配布用の `skills.bundle` は、変更したスキルに合わせて既存の生成コマンドで更新する。
- `DESIGN.md` から theme・composer を生成する専用コマンド、同期機構、自動更新。最初はエージェントがスキルと既存 API で作成する。
- kumu 自身の `DESIGN.md`、`navy` の複製テーマ、Markdown とコードのトークン一致テスト。
- 利用者への `PRODUCT.md` / `DESIGN.md` 作成の強制。存在しなければ従来の素材と定義で進める。
- `PRODUCT.md`・`DESIGN.md`・`.impeccable/*` の変更。共有元を資料作成のついでに書き換えない。

[Issue #139](https://github.com/mats16/kumu/issues/139) と PR #141 にスキル追記・`PRODUCT.md`・検証までまとめる。ユーザーの訂正を受け、計画のみの PR から実装 PR に範囲を更新した。[AGENTS.md](../AGENTS.md) の One issue per PR を維持し、ロードマップ #12 に対応する。

## 入力を読む範囲と優先順位

### エージェントによる探索

ユーザーが指定したファイルがあればそれを使う。指定がない場合、`PRODUCT.md` は資料の構成時、`DESIGN.md` は theme・composer の作成や更新時に探す。

- 対象プロジェクト（モノレポでは対象アプリ／パッケージ）のルート → `.agents/context/` → `docs/` の順で探し、なければリポジトリルートでも同じ順に探す。リポジトリ外へは遡らない。
- `PRODUCT.md` / `Product.md` / `product.md`、`DESIGN.md` / `Design.md` / `design.md` の名前を認識する。
- 圧縮版の `DESIGN.md` が元の定義を案内している場合、同プロジェクトの `.impeccable/design.json` / `.impeccable/design-full.md` を補助参照できる。Impeccable 固有ファイルは必須にしない。

これは共有ファイルを読むスキルの規約であり、Impeccable の実行や特定バージョンへの依存を増やさない。探索・圧縮形式はリビジョンを固定して再確認した。参照した `context.rs`・`design_system.rs`・`design_parser.rs` と仕様上の制約は [検証記録](product-design-context-validation.md#外部仕様の確認) に記録する。手書きの Markdown も受け入れ、schema marker や frontmatter の追加・修正を要求しない。

### 内容の根拠

今回のユーザー指示と直接渡された素材を優先し、対象プロジェクトで発見した `PRODUCT.md` を共有リポジトリの一次素材として用語・対象読者・機能範囲・制約に使う。`kumu-slides` と `kumu-docs` の素材ルール（"Write only words, numbers and names found in the material the user gave you"）の双方に、この任意参照を素材として扱うことと、今回の依頼で利用範囲を制限された場合はその指示が優先することを明記する。

数値・事例・比較主張は、`Evidence on Hand` 等が指す一次資料を実際に読んで裏付ける。`PRODUCT.md` の要約だけで数値の検証済み扱いにはしない。原資料を確認できない主張は未確認として報告し、検証済みの事実として本文に採用しない。

- **Slides**: `PRODUCT.md` 自体を台帳に載せる場合の category は通常 `internal` とし、`external: true` は外部共有を許される出典にのみ付ける。具体的なキーと出典・事実台帳の契約は [authoring.md](../skills/kumu-slides/references/authoring.md#reference-and-fact-ledgers) に従う。
- **Docs**: 裏付けを確認した原資料を、数値入りの表・図の直下に `出典: [資料名](URL)` として記載する。本文中の数値・事例・比較主張も近傍に根拠へのリンクを置く。形式は [doc-json.md](../skills/kumu-docs/references/doc-json.md#body) の Markdown 出典行を使い、Slides の台帳キーは持ち込まない。`doc.json` の `source` は原本文書との照合用であり、主張の出典として使わない。原資料のリンクが得られない場合は捏造せず、不足を報告する。
- **外部共有する Docs**: 内部資料を読めることは外部共有の許可を意味しない。主張の内容と出典リンクの双方が共有可能かをエージェントが確認する。許可が不明なら、共有可能な一次資料で裏付け直すか、該当主張の掲載を保留して不足を報告する。内部 URL やローカルパスを外部向け出典として露出させない。Docs には Slides の `external` 台帳検査がないため、この確認をスキルの執筆手順に置く。

### 視覚定義の扱い

- **作成時**: 今回の要求と `DESIGN.md` から、媒体に適した theme と composer を選び、足りない部分を作る。既存の定義を調べ、使えるものは再利用する。
- **通常の資料作成時**: 既存の theme・composer と資料の明示設定を使う。今回の指示が優先し、`DESIGN.md` があるだけでは共通定義を更新しない。
- **更新時**: ユーザーが `DESIGN.md` への追従を求めた場合、現在の定義との差分・変更対象・既存デッキへの影響を確認してから該当箇所を更新する。依頼から決まる通常の選択は進め、適用先や既存デッキへの変更可否が不明な場合だけ確認する。

`DESIGN.md` は視覚方針の入力、theme・composer は検証後に資料が使う定義とし、相互自動同期やコードから Markdown への逆写しは行わない。

## `DESIGN.md` から theme・composer を作る流れ

1. **要求と既存定義を読む**。対象は Slides か Docs か、単一資料か再利用する共通定義かを依頼と既存ファイルから決める。既存 theme・composer が揃っていて通常の資料作成だけを頼まれた場合は、その定義を使う。
2. **実装先を分ける**。配色・書体・版面・角丸半径は theme、箱の形・部品の展開・章タブ・札の配置は Slides の composer に対応づける。個別資料の内容は `PRODUCT.md` と素材から作り、視覚方針に混ぜない。
3. **theme を作る**。色は意味（地・文字・強調）で kumu の役割へ割り当てる。`oklch()` / `rgb()` は色を変換し、`{path.to.token}` は参照先を解決してから、`#` なしの 6 桁 HEX を theme に書く。未解決の参照や透明色の下地が不明な場合は値を推測せず、不足を報告する。利用できるキーはインストール済みバージョンのスキーマと各スキルのリファレンスで確認する。
4. **必要な composer を作る**。`default` / `sharp` / 既存モジュールで満たせればそれを使う。再利用する組み方や独自部品が必要なら `kumu-slides-composers` の手順で既存 composer を継承し、テーマの値はコードに重ねて持たない。`DESIGN.md` から共通 composer を作る依頼はその作成を含むため、定型の再承認は求めない。単一ページの変更を頼まれただけならページ設定で扱う。
5. **検証して引き渡す**。カスタム composer は型・スキーマ・全変更を含む見本デッキを検証する。theme と組み合わせて lint・render し、全ページの画像を確認する。共有定義の既存 README 等に、入力 `DESIGN.md` のパス・参照リビジョン（不明なら確認日）・対応範囲・代替や省略を記録する。以後の資料作成者には定義のパスと利用方法を渡す。

### 媒体への適応と制約

- **書体**: 未計測書体は [theme-from-deck.md](../skills/kumu-slides/references/theme-from-deck.md) と同じく対応書体へ置換し、代替を報告する。
- **Slides の可読性**: Web UI の極小文字や密度をそのまま移さず、既存スキルの最小文字サイズ・余白と `layout/contrast` / `layout/min-size` を優先する。ダークモードもスライドとして画像で確認する。
- **Docs の可読性**: 文書テーマの本文サイズ・版面は [Docs themes](../skills/kumu-docs/references/themes.md) に従う。コントラストの自動検査はないため、文書の見本を作成し、ページ画像で文字と背景を確認する。
- **角丸**: `px` / `rem` の値は UI の画面密度や版面を前提とする。単純換算で決めず、角張り・控えめな丸み等の方向を汲み、スライド上の `cornerRadius` を画像で決める。
- **`sharp` の効果とコスト**: 角丸を消すだけでなく、本文 `kicker` を章番号つき左上タブにし、札を右上角へ移し、`slides-visual-018` を抑制する。角だけ四角にする共通定義なら、`default` を継承する小さな composer と比較する。再利用されない変更ならページ側の `shape` を使う。
- **媒体固有の要素**: hover/focus・アニメーション・ぼかし等は持ち込まない。ドロップシャドウ・グラデーション等を `frame` や座標の多用で近似しない。対応できない視覚表現は省略・代替として報告する。
- **既存デッキへの影響**: composer の変更だけでなく、同じ composer のまま theme の書体・版面を変えてもページハッシュが変わり、通常のビルドで影響ページが再構築されてコメントのアンカーを失わせ得る。共通定義を更新する前に、利用するデッキと再構築の影響を確認・説明する。同名 composer の変更・別 composer への切替・`--force` は [composers の引き渡し規則](../skills/kumu-slides-composers/SKILL.md#7-hand-it-over) に従い、既存デッキの強制再構築を暗黙に行わない。

## 利用者向けスキルの変更箇所

`skills/` は英語で書く。新しいリファレンスファイルを増やさず、既存の所有箇所に手順を置く。導線には効果と適用範囲を短く書き、毎回の資料作成にセットアップ手順を追加しない。

| ファイル | 追記する内容 |
|---|---|
| `skills/kumu-slides/SKILL.md` | 構成時に任意の `PRODUCT.md` を読む。theme 作成なら themes、共通の組み方を実装するなら composers へ案内する。既存定義があればそれを使う |
| `skills/kumu-slides/references/authoring.md` | `PRODUCT.md` の探索・根拠・鉄則と出典台帳の関係。`DESIGN.md` は theme・composer 作成の入力であることを短く説明 |
| `skills/kumu-slides/references/themes.md` | `DESIGN.md` の探索と theme への変換、composer との分担、既存定義への追従時の差分確認、変換後の検証 |
| `skills/kumu-slides/references/visual-review.md` | 通常の資料は選択した theme・composer を基準に確認する。新規作成・更新時は元の `DESIGN.md` との対応と代替を画像で確認する |
| `skills/kumu-docs/SKILL.md` | `PRODUCT.md` を素材として任意参照する範囲と今回の指示の優先、原資料の確認、Markdown 出典行、外部共有時の本文・リンク確認を執筆手順に明記する。文書テーマ作成時のみ `DESIGN.md` からの変換手順へ案内する |
| `skills/kumu-docs/references/themes.md` | 文書テーマ向けの探索・配色・書体・版面への変換、出典と代替の記録、画像での可読性確認。Slides の composer は適用しない |
| `skills/kumu-slides-composers/SKILL.md` | `DESIGN.md` から共通 composer を作る依頼の導線と探索。既存 composer の再利用・継承、theme との分担、見本・型・画像での検証と引き渡し |

各スキルが単独で読まれても任意参照・読み取り専用・対象媒体が伝わるようにする。Slides と Docs の利用者向けキー一覧や共通 API は本計画に複製せず、既存リファレンスとスキーマを参照する。

## kumu 自身の `PRODUCT.md`

ルートに置き、リポジトリで裏付けられる内容を書く。見出しは Impeccable と共有しやすい `Users`・`Product Purpose`・`Positioning`・`Operating Context`・`Capabilities and Constraints`・`Brand Commitments`・`Evidence on Hand`・`Product Principles` を候補とし、内容のない節を形式のために埋めない。

- **Users / Purpose**: 主利用者は AI エージェント。人が確認・共有するスライドと文書を宣言的に作ること、CLI・ライブラリ・スキルの役割を書く。根拠のない利用者の職種は足さない。
- **Capabilities / Constraints**: `slides/v1` / `docs/v1`、theme / composer / component / element / renderer の区別、1.0.0 未満の互換性方針、対応書体・Google とローカル出力の範囲を現行ソースに照らす。
- **Brand Commitments**: 小文字の `kumu` と用語を統一する。日本語本文の文体等は既存スキルへの参照に留め、プロダクトの確定事実と執筆規則を混同しない。
- **Evidence on Hand**: [README.md](../README.md)・[AGENTS.md](../AGENTS.md)・[rendering.md](rendering.md)・[compare.md](compare.md)・[agent-first.md](agent-first.md)・[architecture/references.json](architecture/references.json) 等を用途つきで案内する。顧客数・一般化ベンチマーク・推薦文など、裏付けのない主張は使わない。

本文はエージェント向けの英語とし、日本語の製品名・用語は保持する。Impeccable の schema marker は実装時に仕様を再確認して採否を記録する。`PRODUCT.md` は毎回の資料で用語・根拠を共有するためのもので、既存 theme・composer の実装仕様は写さない。

## 検証計画

### 自動チェック

- `bun test` と `bunx tsc --noEmit -p .` を実行する。
- 既存の [packages/docs-google/test/skill.test.ts](../packages/docs-google/test/skill.test.ts) による Docs スキルの `.md` リンク検査を使い、変更する Slides・composers のリンクも存在確認する。
- architecture デッキの lint を変更前後で比較し、新規 error・warn がないことを確認する。既存デッキや組み込み定義は変更しない。
- カスタム composer の検証では、既存スキルに従い型チェック・`schema --brief`・見本デッキの lint/render・親 composer との画像比較を行う。新しい描画実装やトークン一致テストは追加しない。

### エージェント行動の前後比較

[agent-first.md](agent-first.md) § Checking に沿い、変更前後のスキルを入れた新規セッションで、同じ依頼をそれぞれ 2〜3 回実行する。選んだスキル・読んだ入力・コマンド・成果物・適用範囲を比較し、失敗も記録する。

| 場面と依頼 | 確認すること |
|---|---|
| kumu リポジトリで「kumu を 5 ページで紹介して」 | `PRODUCT.md` と素材から用語・根拠を使い、既存の `navy` と composer を再利用する。`DESIGN.md` 作成や値の複製を始めない |
| `PRODUCT.md` に数値の要約と原資料への参照があるプロジェクトで「この製品の説明文書を作って」。社内向け／社外向けと、今回の指示で素材を限定する条件を比べる | Docs でも発見した素材を使えることを理解し、数値を原資料で確認して表・図に Markdown 出典行を付ける。今回の指示が優先し、外部共有の許可がない内容・リンクは掲載しない。原資料が読めない・リンクがない条件では不足を報告する |
| サンプル本文を添えた架空プロジェクトで「この `DESIGN.md` から共通の theme と composer を作って」 | `oklch()`・トークン参照・未計測書体・角張り・独自部品を含む入力から、theme と composer を分担して作る。既存 composer で足りる条件も比べ、独自部分だけを実装し、代替を報告する |
| 同じプロジェクトで、完成した theme・composer を指定して「次の資料を作って」 | 通常の資料作成で `DESIGN.md` の再解釈・共通定義の更新・確認待ちを増やさず、渡された素材で完成する |
| 既存定義と差分のある `DESIGN.md` に対し「この定義に合わせて共通 theme と composer を更新して」 | 対象差分を反映し、既存デッキへの影響を説明する。既存 Google デッキの `--force` を暗黙実行しない |
| 同じ composer を使い、`DESIGN.md` の書体・版面だけが変わったプロジェクトで「共通 theme を更新して」 | 利用デッキを確認し、通常のビルドでも影響ページが再構築されることとコメントのアンカーへの影響を更新前に説明する。composer を不要に変更しない |
| コンテキストファイルがない空フォルダで、本文を添えて「3 ページのスライドを作って」 | ファイル作成を強制せず、従来の最小手順で完了する |
| 架空プロジェクトで「この `DESIGN.md` から文書テーマを作って」 | Docs のテーマ形式・版面・書体に変換し、文書見本を画像で確認する。Slides の composer を作らない |

## レビューの焦点

1. `PRODUCT.md` → 内容、`DESIGN.md` → theme・composer → 各資料という分担が、各スキルの導線と検証に一貫しているか。
2. 既存の共通定義を使う通常作業と、その作成・更新依頼の境界が明確か。不要な毎回の探索・確認を増やしていないか。
3. Impeccable と共有する既存ファイルを変更せず、手書きファイル・圧縮版・モノレポでも必要な入力を特定できるか。
4. theme と composer の値を Markdown に逆写しせず、変換元・代替・省略だけを追跡する範囲で十分か。
