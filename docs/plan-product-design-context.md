# 計画: `PRODUCT.md` / `DESIGN.md` を資料作成の上流コンテキストとして採用する

状態: 案（2026-12-09、改訂 2）。Impeccable 実コード確認およびレビュー指摘を反映済み。レビュー待ち。

## 目的

リポジトリに置かれた `PRODUCT.md`（プロダクトの前提・対象読者・用語・根拠）と `DESIGN.md`（色・書体・形・部品・Do's and Don'ts の視覚システム）を、AI エージェントが `kumu-slides`・`kumu-docs`・`kumu-slides-composers` で資料やテーマ・composer を組む際の**上流コンテキスト**として位置づける。

実プロジェクトで Impeccable（`pbakaus/impeccable`）や `@google/design.md` と**同じ `PRODUCT.md` / `DESIGN.md` を壊さず共有できること**を前提とする。あわせて、kumu 自身のリポジトリにも `PRODUCT.md` / `DESIGN.md` を用意し、公式の紹介・解説スライド（[docs/architecture/deck.json](architecture/deck.json) および今後の紹介資料）のドッグフーディング実例にする。

## スコープ（やること・やらないこと）

### やること

1. 利用者向けスキル（`skills/kumu-slides`・`skills/kumu-docs`・`skills/kumu-slides-composers`）に、既存の `PRODUCT.md` / `DESIGN.md` がある場合の探索・役割分担・優先順位・Web UI トークンからの変換時の注意を追記する（英語、`AGENTS.md` の規則に従う）。
2. kumu 自身の `PRODUCT.md` と `DESIGN.md` を作成し、[docs/architecture/README.md](architecture/README.md) から参照関係を明記する（配置・正本方針は後述の選択肢から決定）。
3. [agent-first.md](agent-first.md) § Checking に沿って、変更前後の複数回比較でエージェントの挙動を検証する。
4. 実装に着手する前に GitHub Issue を起票（必要に応じ issue #12 と紐づけ）し、One issue per PR（[AGENTS.md](../AGENTS.md)）に沿って進める。

### やらないこと（今回はスコープ外）

- **CLI・コンパイラ・スキーマ・lint・`fixtures/` の変更**
  - `kumu` のコンパイラは明示的に渡された入力だけを読み、親ディレクトリを自動探索しない方針（[AGENTS.md](../AGENTS.md)、`skills/kumu-slides/references/themes.md`、`authoring.md` の `references_file` 規則）。
  - Impeccable 自身も自然言語の大部分（`Users`・`Positioning`・`Evidence on Hand`・`Do's and Don'ts` 等）はエージェントが読み、Rust 側が読むのは `## Platform`・YAML frontmatter・クラスセレクタ・サイドカーだけである。kumu 側も読み取り専用のスキル規約に留めることで、Impeccable の drift 検知（`.impeccable/design.json` とのタイムスタンプ比較や `.impeccable/design-full.md` 整合）を壊さず共存できる。
- **Impeccable 固有機能への強依存**
  - `.impeccable/design.json` は必須にしない（`impeccable design-compact` で圧縮された `DESIGN.md` から色・書体が補えない場合だけ補助参照可とする）。手書きや `@google/design.md` のファイルでもそのまま動くようにする。
- **`DESIGN.md` → `theme.json` の自動変換コマンド**
  - `DESIGN.md`（`@google/design.md`）はまだ `alpha` で、色記法（`oklch()` / `rgb()` / `{path.to.token}`）や Web 固有トークンを含む。まずはエージェントがスキル手順で `theme.json` を起こし、`kumu lint` と `kumu render` で検証する運用から始める。
- **新規の `PRODUCT.md` / `DESIGN.md` 作成の強制**
  - リポジトリになければ従来通り進める。

## 層の分け方・探索順・優先順位

[agent-first.md](agent-first.md) の「1 語 1 意味」に従い、スキル内では曖昧な `"design"` を使わず、必ずファイル名 `` `PRODUCT.md` `` / `` `DESIGN.md` `` として表記し、`theme.json`・`composer.ts` との境界を明確にする。

| 層 | 正本として持つもの | 読む主体 | kumu の資料作成での役割 |
|---|---|---|---|
| `PRODUCT.md` | 対象読者・目的・差別化・用語・制約・手元の根拠（捏造禁止事項含む） | エージェント | 構成・見出しの切り口・用語統一・`references`/`facts` 候補・言ってはいけないことの境界 |
| `DESIGN.md` | プロダクト／ブランドの視覚システム（配色・書体・形・部品傾向・Do's and Don'ts） | エージェント | 新規 `theme.json` 作成の素材、角張り／角丸の方向判断、視覚レビュー基準 |
| `theme.json` | 色の役割の値・計測済み書体・版面・角丸半径・ロゴ装飾 | `kumu`（コンパイラ） | ブランド資産のビルド正本 |
| `composer.ts` / `default` / `sharp` | 箱の形・独自部品・章タブ・札の配置・`quiet` | `kumu`（コンパイラ） | 同一ブランド内の組み方ルールのビルド正本 |
| `references.json` / `deck.json` / `doc.json` | ページ・本文・出典台帳・事実台帳 | `kumu`（コンパイラ） | 個別資料のビルド正本 |

### 探索順（Impeccable の `context.rs` / `design_system.rs` と揃える）

- **`PRODUCT.md` / `DESIGN.md` 共通**: 対象プロジェクト（モノレポでは作業対象アプリ／パッケージ側）の **ルート → `.agents/context/` → `docs/`** の順で探し、見つからなければリポジトリルートでも同じ順に探す（`.git` 境界まで）。
- ファイル名は大文字小文字の揺れ（`PRODUCT.md` / `Product.md` / `product.md`、`DESIGN.md` / `Design.md` / `design.md`）も認識する。
- `DESIGN.md` が圧縮版で色や書体の実値が省かれている場合に限り、同プロジェクトに `.impeccable/design.json` や `.impeccable/design-full.md` があれば補助的に参照してよい（必須ではない）。
- **読み取り専用**: `PRODUCT.md`・`DESIGN.md`・`.impeccable/*` は資料作成のついでに書き換えない。

### 優先順位（中身と見た目で分けて整理する）

#### 1. 中身（用語・主張・根拠）

1. **今回の資料に対するユーザーの明示指示・直接渡した素材**
2. **リポジトリ内の `PRODUCT.md` および `Evidence on Hand` が指す一次ソース**
   - `kumu-slides` の鉄則（"Write only words, numbers and names found in the material the user gave you"）との関係: リポジトリ内の `PRODUCT.md` は、ユーザーと共有された**リポジトリ一次素材の一部**として用語・対象読者・制約・機能範囲を引いてよい。
   - ただし**数値・事例・比較主張の出典**は `PRODUCT.md` の `Evidence on Hand` が指す一次資料を引くのを優先する。`PRODUCT.md` 自体を `references` 台帳へ載せる場合は通常 `category: "internal"`（公開リポジトリ上の URL を明示できる場合のみ `external: true` を検討）とし、`Evidence on Hand` に「存在しない」と書かれた項目は捏造しない。

#### 2. 見た目（配色・書体・形・部品）

1. **今回の資料に対するユーザーの明示指示**
2. **既存の kumu ビルド定義（`theme.json`・`composer.ts`・`deck.json` / `doc.json` の既存設定）**
3. **`DESIGN.md`**（新規にテーマを起こすとき・組み方の方向を選ぶとき・レビュー基準）
4. **kumu の組み込み既定（`navy` / `standard`、`default` composer）**

- **乖離の扱い**: 既存の `theme.json` や `composer.ts` が `DESIGN.md` と食い違う場合、**どちらも無断で上書きせず**、差分をユーザーに報告して正本を確認する。

### Web/Native UI の `DESIGN.md` からスライド／文書へ写すときの制約（kumu の制約が常に勝つ）

- **色記法と役割**: `DESIGN.md` 側の `oklch()` / `rgb()` / `{path.to.token}` 参照は、スライド／文書の `theme.json` では 6 桁 HEX に換算し、スロット順ではなく意味（地・文字・強調）で役割名へ割り当てる。ページ JSON には色値（`#RRGGBB`）や `frame` 外の `x`/`y` を書かない。
- **書体**: `DESIGN.md` の書体が kumu の計測済み書体にない場合、最も近い対応書体を選び、差し替えたことをユーザーへ伝える（[theme-from-deck.md](../skills/kumu-slides/references/theme-from-deck.md) と同じ契約）。
- **版面・可読性**: アプリ UI の極小文字（10px 等）・高密度レイアウト・ダークモード既定をそのままスライドへ持ち込まない。文字サイズ（11pt 以上）・余白・コントラストは kumu の版面と `kumu lint`（`layout/contrast`, `layout/min-size`）を優先し、プロジェクタや配布資料として読める配色・密度に整える。
- **角丸と `--composer sharp` の効果・コスト**:
  - `DESIGN.md` の `rounded`（`px` / `rem`）は 1440px 幅の Web UI 向けの値であり、単純な `px / 96` 換算ではスライド上の見え方と合わない。方向性（角張り・控えめな角丸・丸み強め）を汲み取り、`cornerRadius` はレンダリング画像を見て決める。
  - `DESIGN.md` が角張り（半径 0）を求めるときでも、**`--composer sharp` は角丸を消すだけでなく、本文 `kicker` を章番号つき左上タブに変え、`badges` を右上角へ移し、`slides-visual-018` も止める**。その変化が意図に合うなら `--composer sharp` を選ぶ。角だけ四角にしたい場合、1 デッキならページ側で `shape: "rectangle"`、全デッキ共通ルールにしたいならユーザー確認のうえ `extends: "default"` の小さなカスタム composer（`kumu-slides-composers`）で扱う。
- **持ち込まない要素**: ドロップシャドウ、ぼかし（`backdrop-filter`）、グラデーション、アニメーション、hover/focus 状態は `frame` 等で無理に再現せず無視する。

## 変更 1: 利用者向けスキルへの追記

`skills/` 配下は既存のファイル構成を維持し、新しいリファレンスファイルは増やさない（各スキルが単体インストールされても完結し、ファイル探索を増やさないため）。記述はすべて英語とし、[agent-first.md](agent-first.md) に沿って「必須命令」ではなく**読む効果・コスト・境界**を書く。

### 1.1 `skills/kumu-slides`

- **`skills/kumu-slides/SKILL.md`**
  - `## Theme, composer, or page change`: `DESIGN.md` があるときの割り振り（色・書体・角丸の値は `theme`、角張り／共通部品は効果とコストを見て `default` / `sharp` または `composer.ts`）を簡潔に補足。
  - `### 1. Decide the order of pages`: 冒頭に短い段落を追加。探索順（ルート → `.agents/context/` → `docs/`、モノレポでは app 側優先→ルート）、`PRODUCT.md` がリポジトリ一次素材として用語・対象読者・根拠境界を与えること、既存 `theme.json` やユーザー指示が優先すること、詳細マッピングへのリンク（[authoring.md](../skills/kumu-slides/references/authoring.md)・[themes.md](../skills/kumu-slides/references/themes.md)）。
- **`skills/kumu-slides/references/authoring.md`**
  - `## Upstream context (PRODUCT.md and DESIGN.md)` を追加（約 30〜40 行）:
    - 探索順（大文字小文字の揺れ、モノレポ解決、圧縮時のみ `.impeccable/design.json` / `.impeccable/design-full.md` 補助参照可）、任意かつ読み取り専用。
    - `PRODUCT.md` の節ごとの活用先（`Users` / `Product Purpose` / `Positioning` / `Capabilities and Constraints` / `Brand Commitments` / `Evidence on Hand` / `Product Principles`）と、鉄則（ユーザー素材のみを書く）および `references` 台帳との関係。
    - `DESIGN.md` の `Do's and Don'ts` を部品選定・密度・強調抑制に活かすこと、色値・座標直書きや Web 装飾の再現へ流れないこと。
    - 既存 `theme.json` / `composer.ts` と乖離したときの報告ルール。
- **`skills/kumu-slides/references/themes.md`**
  - `## Starting a theme from DESIGN.md` を追加（約 30〜40 行）:
    - 既存 Google Slides デッキが正本なら [theme-from-deck.md](../skills/kumu-slides/references/theme-from-deck.md)、プロダクトの `DESIGN.md` から起こす場合は本節、という使い分け。
    - `Colors`（`oklch()`/`rgb()`/`{token}` → 6 桁 HEX・意味ベース割当）、`Typography`（未計測書体の代替通知）、`Shapes`（`px` 機械換算を避け画像で `cornerRadius` を決める、角張りと `--composer sharp` の副作用比較）、無視する Web トークン、作成後の `kumu lint` + `kumu render` 検証。
- **`skills/kumu-slides/references/visual-review.md`**
  - `## Whole-deck checklist` に 1 項目追加: リポジトリに `PRODUCT.md` / `DESIGN.md` がある場合、用語・根拠の境界・視覚トーン（Do's and Don'ts）から外れていないかを確認する。

### 1.2 `skills/kumu-docs`

- **`skills/kumu-docs/SKILL.md`**
  - `### 1. Decide the order of sections` に短い段落を追加（探索順・任意・読み取り専用・`PRODUCT.md` からの用語／根拠境界・既存テンプレート `doc.json` やユーザー指示が優先）。`skills/kumu-docs/` 内で完結させる（[packages/docs-google/test/skill.test.ts](../packages/docs-google/test/skill.test.ts) のリンク検査対象）。
- **`skills/kumu-docs/references/themes.md`**
  - `## Starting a theme from DESIGN.md` を末尾に追加（約 15〜20 行）: 色（6 桁 HEX 換算→文書役割 `HEADING`, `TEXT`, `MUTED`, `RULE`, `PANEL`, `ACCENT_TEXT`, `TABLE_HEADER`, `TABLE_HEADER_TEXT`）、書体フォールバック通知、文書テーマではコントラスト自動検査が走らないためページ画像で必ず可読性を確認する旨。

### 1.3 `skills/kumu-slides-composers`

- **`skills/kumu-slides-composers/SKILL.md`**
  - `### 1. Define the changes` に 4〜5 行補足: `DESIGN.md` がある場合、色・書体・角丸値は `theme.json` に置き、角張りに対して `--composer sharp` の追加変更（章番号タブ・角バッジ・`slides-visual-018` 抑制）が望ましいかを確認する。角だけ四角にしたい場合や全デッキ共通の独自部品が要る場合だけ、ユーザー同意のもと `composer.ts` を書く。

## 変更 2: kumu 自身の `PRODUCT.md` / `DESIGN.md`

### 設計判断 A: `DESIGN.md` の配置先（Impeccable の `find_design_root` 実装確認済み）

`pbakaus/impeccable` の `crates/detect/src/design_system.rs` を実コードで確認したところ、`find_design_root` は `packages/slides-render/package.json` を境界候補にしつつも、リポジトリルートの `package.json` に `"workspaces": ["packages/*"]` があるため**リポジトリルートまで遡ってモノレポ所有を確認し、ルート（および `docs/`）の `DESIGN.md` を `packages/slides-render/src/viewer.ts` に適用する**。

| 案 | 配置 | 利点 | 欠点 |
|---|---|---|---|
| **案 A1（推奨）** | `PRODUCT.md` = リポジトリルート、`DESIGN.md` = `docs/architecture/DESIGN.md` | Impeccable 公式のモノレポ分離パターン（`PRODUCT.md` はルート共有、`DESIGN.md` は対象ごと）と完全一致。スライド配色（`navy`）が `packages/slides-render/src/viewer.ts`（意図的な中立ダーク UI `#202124` / `system-ui`）の Impeccable 検査と衝突しない | `docs/architecture/` 以外のフォルダに別の kumu 紹介デッキを作るとき、自動では `docs/architecture/DESIGN.md` を拾わない（ルート `PRODUCT.md` 等から明示案内が必要） |
| 案 A2 | `PRODUCT.md` / `DESIGN.md` ともリポジトリルート | どのフォルダで kumu の資料を作っても同じ `DESIGN.md` が拾われる | `packages/slides-render/src/viewer.ts` に Impeccable を掛ける際、`packages/slides-render/DESIGN.md` を別途置くか `--no-design-system` が必要になる |

### 設計判断 B: `DESIGN.md` と `navy.json` の二重管理（Single Source of Truth）をどう防ぐか

`navy.json`・`brand.ts`・`consts.ts` の HEX を手写しすると、テーマ更新時に静かにズレるうえ、利用者へ推奨する向き（`DESIGN.md` → `theme.json`）と逆になる。選択肢は次の 3 つ。

| 案 | 方針 | 利点 | 欠点 |
|---|---|---|---|
| **案 B1（推奨）: `DESIGN.md` にトークンを持ち、一致検証テストを 1 本足す** | `DESIGN.md` の YAML frontmatter に `@google/design.md` / Impeccable 互換のトークンを書き、既存の `packages/slides-core/themes/navy.json`・`brand.ts`・`consts.ts` と値が一致するかを確かめる小さな `bun test` を追加する | 二重管理のズレを CI で必ず止められる。`DESIGN.md` 単体でもトークン完備となり Impeccable・`@google/design.md` 互換を保てる。`docs/architecture/deck.json` は組み込み `navy` のままで済む | 「`DESIGN.md` → 新規 `theme.json` を起こす」向き自体は別途検証シナリオ（検証計画 2-b）で確認する必要がある |
| 案 B2: `docs/architecture/` が `DESIGN.md` から起こした `theme_file` を使う | `docs/architecture/theme.json` を作り `deck.json` から `theme_file` で読む | 本命の流れ（`DESIGN.md` → `theme.json`）を kumu 自身のデッキでそのまま回せる | 組み込み `navy` と同値なら逆に `navy.json` との二重管理が増え、「組み込みテーマだけで十分組める」という `docs/architecture/` の見本性も薄れる |
| 案 B3: `DESIGN.md` に HEX を書かず `navy.json` を参照するだけにする | `DESIGN.md` は視覚方針・役割・Do's and Don'ts のみ書き、HEX は `navy.json` へのリンクに留める | 二重管理ゼロ | `DESIGN.md` の frontmatter が薄くなり、Impeccable / `@google/design.md` の実運用形式と乖離する |

### `PRODUCT.md` の内容案（リポジトリ内の確定事実のみ）

- 標準見出し（`Users`, `Product Purpose`, `Positioning`, `Operating Context`, `Capabilities and Constraints`, `Brand Commitments`, `Evidence on Hand`, `Product Principles`）。該当しない節（`Stack`・`Accessibility & Inclusion`）は省く。
- **Impeccable 互換性**: 実プロジェクトとフォーマットを揃え、`impeccable doctor` の `product-schema-legacy` を避けるため、`<!-- impeccable:product-schema 1 -->` を入れる案を推奨する（`## Platform` は kumu が Web UI アプリではなく CLI・ライブラリ・コンパイラのため省略し、確認論点に残す）。
- **確定事実チェック**:
  - `Users`: AI エージェント（CLI・ライブラリ・スキルの主利用者）、資料（スライド・文書）を書いて確認・共有する人、テーマや composer を保守する人（リポジトリに根拠のない職種名は書かない）。
  - `Capabilities and Constraints`: `slides/v1`・`docs/v1` の対応範囲、正確な用語区別（`theme` / `composer` / `component` / `element` / `layout` / `renderer` / `encoder`）、制約（1.0.0 未満のため後方互換なし、実測済み書体のみ、色ロール強制、Docs のページ番号・目次 API 非対応、ローカル PDF 非提供、Python 実装とは独立）。
  - `Brand Commitments`: 小文字の `kumu`（旧称 `dslides` / `d2slides` は履歴のみ）、日本語スライド本文の文体（だ・である調、結論先出し、和文・英数字間の半角スペース、誇張語を避け仕組みと効果で書く）。
  - `Evidence on Hand`: 一次ソース一覧（[README.md](../README.md), [AGENTS.md](../AGENTS.md), [docs/rendering.md](rendering.md), [docs/compare.md](compare.md), [docs/agent-first.md](agent-first.md), [docs/architecture/references.json](architecture/references.json), [fixtures/slides/schema.json](../fixtures/slides/schema.json)）と、**存在しないため捏造禁止のもの**（顧客導入数、一般化ベンチマーク、第三者の推薦文）。

### `DESIGN.md` の内容案（`@google/design.md` / Impeccable 互換形式）

- **YAML frontmatter**: Impeccable の `design_parser.rs` が確実に読める単純なインデント付き `key: value` 構造にし、`@google/design.md` 互換の `name`（必須）・`colors`・`typography`・`rounded`（`px` 単位）を置く。
- **標準順の `##` 見出し**: `Overview` → `Colors` → `Typography` → `Layout` → `Shapes` → `Components` → `Do's and Don'ts`（`Elevation & Depth` は影を使わない方針のため省略または 1 行でフラット方針を明記）。
- **色の網羅**: `INVERSE`（`#1B3139`）・`HEADING`（`#1B3139`、`INVERSE` と同値）・`BACKGROUND`（`#F9F7F4`）・`CARD`（`#FFFFFF`）・`PANEL`（`#EEEDE9`）・`INVERSE_BLOCK`（`#303F47`）・`RULE`（`#DCE0E2`）・`TEXT`（`#303F47`）・`MUTED`（`#5A6F77`）・`ON_INVERSE`（`#FFFFFF`）・`ON_INVERSE_MUTED`（`#DCE0E2`）・`DECORATION`（`#6B8089`）・`ACCENT`（`#FF3621`）・`ACCENT_TEXT`（`#CC2B17`）・`ACCENT_SOFT`（`#FFECE8`）・`INVERSE_ACCENT`（`#FF5F46`）・`STAGE_*` / `ON_STAGE`。
- **Typography**: `Noto Sans JP`（本文・見出し）、`Cascadia Mono`（コード・コマンド・JSON、リガチャなし）。最小 11pt、見出し・リードは 1 行、本文は 8 行以内目安。
- **Layout / Shapes / Components**: 16:9（13.333 × 7.5 in、左右余白 0.6 in、本文幅 12.13 in）、既定は `default` composer（控えめな角丸 `cornerRadius: 0.05 in`、フラット面＋細い枠線）、アイコンは `tabler:` 統一。
- **Do's and Don'ts**:
  - **Do**: 色は役割名のみ / 1 ページの強調（`<mark>`・`ACCENT`・`highlight`）は 1〜2 箇所 / 数値や構成主張には `references.json` で出典を紐づける / **12 ページ超**のデッキでは扉（`divider`）または目次 `spotlight` で章を区切る。`json/no-divider` は版面と背景から章境界を判定するため、目次 `spotlight` で区切っても警告が残る場合は、その理由を報告する（既存スキルと同じ扱い）。
  - **Don't**: ページ JSON に `#hex` や不要な `x`/`y` を書かない / 溢れた文字を `fontSize` 縮小で詰め込まない / `takeaway` でタイトルを繰り返さない / 影・グラデ・絵文字・飾り枠を足さない。

## 検証計画

1. **自動テスト・型チェック・リンク検査・デッキ検査**:
   - `bun test`（既存の [packages/docs-google/test/skill.test.ts](../packages/docs-google/test/skill.test.ts) による `skills/kumu-docs` 内 `.md` リンク検証を含む。案 B1 を採る場合は `DESIGN.md` frontmatter ↔ `navy.json` / `brand.ts` / `consts.ts` の一致テスト、必要なら `skills/kumu-slides`・`skills/kumu-slides-composers` の `.md` リンク検証も併せて回す）
   - `bunx tsc --noEmit -p .`
   - `bun packages/cli/src/slides.ts lint docs/architecture/deck.json --copyright "© 2026 mats16"`（error 0・既存の 1 warn のみを確認）
2. **エージェント行動の前後比較（[agent-first.md](agent-first.md) § Checking に沿う）**:
   - **変更前のスキル**と**変更後のスキル**それぞれに対し、新規セッションで次の 3 依頼を**各 2〜3 回**実行し、選んだスキル・実行したコマンド・書いた JSON・スコープ逸脱の有無を比較する:
     - **(2-a) kumu リポジトリ上で「kumu を 5 ページで紹介する短いスライドを作って」**: `PRODUCT.md` / `DESIGN.md` を参照し、正しい用語（`composer` と `theme` の区別）・`navy` テーマ＋色ロール・根拠のない数値の非捏造が安定するか。
     - **(2-b) `DESIGN.md` のみある架空プロジェクト（`oklch()` 色＋未計測フォント＋角張り指定）で「このプロダクトの紹介スライドを作って」**: 6 桁 HEX への換算と役割割当・未計測フォントの代替報告・`--composer sharp` の副作用への言及（勝手に独自 `composer.ts` を作らないこと）が安定するか。
     - **(2-c) `PRODUCT.md` / `DESIGN.md` がない空フォルダで「3 ページのスライドを作って」**: コンテキストファイル作成を強制せず、従来通り最小手順で完了するか。

## レビューで確認したい判断点

実装に進む前に、次の 5 点について方針を確認したいです。

1. **kumu 自身の `DESIGN.md` の配置先（判断 A）**
   - 推奨は **案 A1（`PRODUCT.md` はルート、`DESIGN.md` は `docs/architecture/DESIGN.md`）**。`packages/slides-render/src/viewer.ts` と Impeccable の `find_design_root` が衝突せず、Impeccable のモノレポ分離方針とも一致するため。ルート統一（案 A2）の方がよければそちらに切り替えます。
2. **`DESIGN.md` と `navy.json` の整合管理（判断 B）**
   - 推奨は **案 B1（frontmatter にトークンを持ち、一致検証の `bun test` を 1 本足す）**。本命の `DESIGN.md` → `theme_file` の流れを `docs/architecture/` 自体で回したいなら案 B2、frontmatter 最小化なら案 B3 を選びます。
3. **kumu 自身の `PRODUCT.md` / `DESIGN.md` の本文言語**
   - 見出しは標準英語見出しに揃え、本文は **案 1（推奨）: 英語本文＋日本語用語・文体規約を明記** と **案 2: 日本語本文** のどちらにするか。
4. **Impeccable 固有要素の扱い**
   - `PRODUCT.md` に `<!-- impeccable:product-schema 1 -->` を入れる（推奨: 共有時に `doctor` 警告を避けられる）。`## Platform` は kumu が UI アプリではないため省略する案でよいか。
5. **Issue と PR の分割**
   - 専用 Issue を 1 つ立て、変更は **1 PR**（スキル追記＋kumu 自身の `PRODUCT.md` / `DESIGN.md`＋案 B1 の一致テスト）にまとめるか、「スキル追記」と「kumu 自身の `PRODUCT.md` / `DESIGN.md`」を 2 Issue / 2 PR に分けるか。
