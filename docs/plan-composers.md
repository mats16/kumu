# 計画: 解釈の層を composer に改め、角張った composer（sharp）を kumu に持つ

状態: 案（2026-12-07）。3 回目のレビュー（`stat` の既定地、色名変換と検証の順、継承契約の整理、PR #118 取り込み後の現状反映）と、設計方針の再確認（テーマとの判断基準、拡張キーの skill での扱い、組み込み composer のハッシュ安定性契約、ページ装飾の将来の出口）を反映した。

## 目的

- 本命は、組織ごとの独自部品や独自ルールをコードで育て、`sharp` のような組み込みの規則の束も `extends` で継げるようにすることである。
- JSON の解釈をまとめて変える規則の束を、kumu の中にいくつか持てるようにする。最初の 1 つは角張った見た目の `sharp` で、次の 3 つを変える。
  - 形を書かない箱を四角にする。
  - 本文ページの `kicker` を、直前の扉の番号と並べて左上の角のタブにする。
  - 札（`badges`）を右上の角に置く。
- 利用者は、組み込みの規則の束をそのまま使うことも、それを継いで一部の部品の既定だけ変えたり部品を足したりすることもできるようにする。個別ページ・個別部品での指定は、composer が展開先として使う組み込み JSON キーを揃える過程の副産物としてカバーする。
- それに合う名前と内部設計に改める。

組む結果（Google への要求・SVG・ページのハッシュ）は、`default` では変えない。正式リリース前なので、後方互換は持たない（古い名前の別名・移行コード・旧キーの読み取りは置かない）。

## 今の形と問題

### 名前が中身に合わない

今の custom components（`--components`・`defineComponents`・`kumu_components`）が実際に持つものは、次の 3 つである。

- 書いていないキーの埋め方（既定）。例: 箱をいつも四角にする。
- 新しい部品の種類（`callout` など）。
- 当てはまらない決まりの警告を止めること（`quiet`）。

つまり、部品の定義というより「JSON の解釈と組み立ての規則の束」である。ここにページの解釈（`kicker` や札の置き方）も加えると、`components` という名前はさらに中身から離れる。

- `--components sharp` は「`sharp` という部品の集まり」に読め、「デッキ全体を角張って組む」とは読めない。
- 組み込みの部品の一覧（`references/components.md`）と名前がぶつかる手当てが今も要る（[plan-custom-components.md](plan-custom-components.md)）。

### 内部設計の問題

1. **書き換えられるのが本文の部品だけ。** `expandBody` は `body`・`areas`・`content` と入れ物（`row`・`stack`・`grid`・`frame`）の `items` だけをたどり、ページのキー（`kicker`・`takeaway`・`badges`）には手が届かない。
2. **JSON で書けない既定がある。** 2026-12-06 の決定では「変えられる既定は、JSON で書けることと一致する」とした（[plan-extensible-design.md](plan-extensible-design.md) の決定 3）。しかし、`takeaway`・`code`・`stat`・`gantt` のバーの形、`kicker` の置き場所、札の角配置は JSON にキーがない。そのため `sharp` を規則の束として書けない。
3. **ファイルの読み込みと展開が 1 パスに混ざっている。** 今の `specFiles` ジェネレータは、JSON を再帰的に読み込みながらその場で部品を展開している。そのため、`spotlight` が `base` として別の章のページや扉を読むと、デッキ全体の章の進行（直前の扉）が汚染される。テーマの `areas.*.content` も別経路の展開に分かれている。

## 層の分け方

| 層 | 持つもの | 渡し方 | デッキに残るもの |
|---|---|---|---|
| テーマ | ブランド・会社が変わると変わる資産: 配色、書体、コピーライト、ロゴ入り表紙・扉と版面、角丸を使うときの半径（`cornerRadius`）、標準の札位置（`badgeSlot`） | `--theme-file`、deck.json の `theme` | マスターの目印 |
| composer（今の custom components） | 同じブランドのまま変えられる組み方のルール: 四角か角丸か、独自部品、章番号タブを出すか、止める警告（`quiet`） | `--composer`・`KUMU_COMPOSER`・API の `composer` | appProperties の `kumu_composer` |
| ページの JSON | そのページだけの内容と個別指定 | ファイル | ページのハッシュ |
| kumu 本体 | JSON で書けるプリミティブと、Google・SVG 共通の計測・配置・描画 | リリース | — |

- **テーマと composer の判断基準（利用者・エージェント向け）:** 「値 = テーマ、コード = composer」という実装の分け方だけでは、`cornerRadius`（テーマ）と `shape`（composer）の違いで迷いやすい。skill でも次の判断基準に揃える。
  - **テーマ:** ブランド・会社が変わると変わる資産（色、書体、コピーライト、ロゴ入り表紙・版面、角丸を使うときの半径 `cornerRadius`、標準札位置 `badgeSlot`）。
  - **composer:** 同じブランドのまま変えられる「組み方のルール」（四角か角丸か、独自部品、章番号タブを出すか、どの lint 警告を止めるか）。
- 「このページだけ四角」はページの JSON に書く。「全デッキで四角」は composer にする。「ブランドの色・書体」はテーマにする。
- composer が変えられるのは、ページの JSON に書けることだけにする（決定 3 を保つ）。足りないキーは、先に kumu 本体に足す（[new-element.md](new-element.md)）。

## 名前

### 決めたこと（2026-12-07）

層の全体を **composer** と呼ぶ。役割は「ページの JSON の意味を決め、組み込みの部品の JSON に組み立てる」こと（今の USAGE の日本語の「組み方」）。組み立てた JSON を決まった規則で描くのは、Google への要求と viewer の `Renderer` で、composer はそこを変えない。

- 組み込みのもの: 「組み込みの composer」（`default`・`sharp`）。
- 利用者のもの: 「自分の composer」。`extends` で組み込みの composer か、ほかの composer を継ぐ。
- 中の `components`（部品の種類 → 書き換え）は部品の種類の定義なので `component` のままにする。React の割り当て（`component` は種類、`element` は JSON の 1 つ）もそのまま。

### とらなかった名前

| 候補 | とらない理由 |
|---|---|
| custom components（今） | 部品の定義に読める。実際は解釈の規則の束で、ページの解釈も持つ。`--components sharp` がデッキ全体の組み方に読めない |
| preset | 何のプリセットかが名前から読めない |
| renderer | 何を描くかを実質決めるのはこの層なので意味は通るが、`kumu/viewer` の `Renderer`・`createRenderer`（決まった規則で SVG を描く。React DOM や `WebGLRenderer` と同じ意味）が利用者アプリのコードにも出る公開 API であり、こちらが renderer として正しい。1 語 1 意味を守るため viewer に残す。また custom renderer は最終出力（SVG 等）を返すものと誤解されやすい |
| interpreter | Python などの言語実行系のイメージが強い |
| dialect・flavor | `dialect` はエージェントが当てにくい。`flavor` は見た目に読める |
| ruleset・plugin・style・look・profile | lint の決まり、Claude Code の plugin、見た目、CLI の profile と意味がぶつかる |

### composer の懸念と手当て

- **PHP の Composer（`composer.json`）との取り違え:** `--composer` に `.json` を渡したら即座に止め、「`--composer` に渡すのは `defineComposer` で作った `.ts`・`.mjs`・`.js`（PHP の `composer.json` やスライドの JSON ではない）」と案内する。
- **作曲者の意味:** skill の冒頭で「composer はページの JSON を組み込みの部品に組み立てる。描くのは Renderer」と 1 行で関係を示す。

### 名前の対応

| 今 | 新しい名前 |
|---|---|
| `--components <名前\|パス>`・`KUMU_COMPONENTS` | `--composer <名前\|パス>`・`KUMU_COMPOSER` |
| API の `components`（`loadDeck`・`compileDeck`・`LoadOpts`・`CompileOptions`） | `composer` |
| `defineComponents` | `defineComposer` |
| 型 `CustomComponents` | `Composer` |
| `Component`・`ElementJson`・`BuiltinElementJson`・`ExpandContext` | そのまま（部品の型と共通の文脈） |
| 新しく足す型 | `PageChrome`・`PageExpandContext` |
| 中のキー `components` | そのまま |
| 新しく足すキー | `page`（ページの装飾の書き換え） |
| `PRESETS`・`resolveComponents`・`ResolvedComponents` | `BUILTIN_COMPOSERS`・`resolveComposer`・`ResolvedComposer` |
| appProperties `kumu_components`、`deck.components`、plan・build の `components: {from, to}` | `kumu_composer`、`deck.composer`、`composer: {from, to}` |
| `custom-components.ts`・`test/custom-components.test.ts` | `composer.ts`・`test/composer.test.ts` |
| 組み込みのものの置き場 `src/custom-components/<名前>.ts` | `src/composers/<名前>.ts` |
| `skills/kumu-slides-custom-components/` | `skills/kumu-slides-composers/` |
| `examples/acme/components.ts` | `examples/acme/composer.ts` |
| 散文の「custom components」 | 「composer」。利用者が足した部品の種類は「足した部品（custom component）」 |

- **`kumu_components` の改名:** AGENTS.md の appProperties のキーにあたる。後方互換は持たないので、古いキーは読まない。
  - 古いキーだけを持つデッキは、前の composer を `default` と読む。
  - 組み直しで `--composer` を渡せば、`default` からの切り替えとして今までどおり止まる（`--force` で通る）。
  - `--composer` を省けば、前後とも `default` に見えるので止まらない。v0.3.x で自分の custom components を使って組んだデッキは、切り替え確認なしに `default` で組み直され、出力が変わるページはハッシュが変わってコメントのアンカーが外れる。
  - これを受け入れ、手当てのコードは書かない。リリースノートに「v0.3.x で `--components` を使って組んだデッキは、組み直すときに同じ composer を `--composer` で渡す」と 1 行書く。

## composer の形と優先順位

```ts
import { defineComposer } from "@mats16/kumu/compile";

export default defineComposer({
  name: "acme",
  extends: "sharp", // 組み込みの composer か、自分の composer。書かなければ default
  quiet: ["slides-visual-024"],
  components: {
    // 部分の変更: card の本文だけ大きくする（ほかは sharp のまま）
    card: { expand: (e) => ({ fontSize: 12, ...e }) },
    // 部品を足す
    callout: {
      schema: { required: { text: "markup" } },
      expand: (e) => ({ type: "text", text: e.text, backgroundColor: "PANEL" }),
    },
  },
  // ページの装飾の書き換え（下の節）。継いだ composer のものも子 → 親の順に通る
  page: {
    expand: (p, ctx) => (ctx.pageType === "page" ? { badgePlacement: "slot", ...p } : p),
  },
});
```

- **実行順と契約:**
  - **機構が保証すること（実行順）:** `components` も `page` も、**自分（子）→ 継いだ composer（親）** の順に実行する。
  - **組み込み composer（`default`・`sharp`）が守ること:** 未指定のキーだけを補う（`{ key: default, ...e }`）。そのため、`sharp` を直接使うとき、および `sharp` を継いで子が同じ書き方をしたときは、**ページの明示値 > 子の composer > 親の composer > kumu の既定** の優先順位になる（例: 子が `card` だけ `shape: "round-rectangle"` や `badgePlacement: "slot"` に戻しても `sharp` が上書きせず、ページに直接書いた値も残る）。
  - **独自の composer:** 任意の変換ができる（あえてページや子の値を上書き・強制する実装も可能）。明示値を保つかは各 composer の実装の責務とし、skill で未指定補完の書き方を勧める。
- **全体の切り替え:** 組み込みの composer を名前で選ぶ（`--composer sharp`）。
- **部分の変更:** 自分の composer で `extends` に組み込みの composer を書き、変えたい部品やページ装飾だけを書く。`quiet` は親のものが自動で引き継がれる。
- **選べる composer は 1 つ。** 重ねたいときは `extends` でつなぐ（複数指定 `--composer a --composer b` は作らない）。

## ページの書き換え（`page.expand`）

ページ JSON 全体を渡して変更禁止キーを事後検査するのではなく、**書き換えられるキーだけを型レベル・実行時レベルで切り出す**設計にする。

- **受け取るもの（`PageChrome`）:** 書き換え可能なページ装飾キーだけの独立コピー（`structuredClone`）。
  - 対象キー（`PAGE_CHROME_KEYS`）: `kicker`・`takeaway`・`badges`・`badgePlacement`・`pageLayout`。
  - `type`・`title`・`lead`・`body`・`areas`・`source`・`speakerNotes`・`authorNotes` はそもそも渡さない。そのため、入力オブジェクトの破壊的変更によってページ本文やタイトルが書き換わるバグが**構造的に起きない**。
- **文脈（`PageExpandContext`）:** `ExpandContext`（`loc`・`theme`・`chapter`・`warn`）に `pageType`（`"page" | "cover" | "divider" | "blank"`）を加えた読み取り専用オブジェクト。
- **返すもの:** `PageChrome`。
  - 返り値がオブジェクトでない、または `PAGE_CHROME_KEYS` 以外のキーを含む場合は、composer の名前と場所を付けて即座に `OdError` で止める（公開形式のままで確認する）。
  - 継承チェーン（子 → 親）の各層を通したあと、許可されたキーだけを元のページ JSON に反映する。ページ全体の `SPEC_PAGE` 検証は、`components.expand` と `fromRoleColors`（役割の色名 → 内部の色名）を通したあとに行う（現行の `SPEC_PAGE` は内部の色名を前提とするため）。
- **適用対象:** `kind: "page"`（`page`・`cover`・`divider`・`blank`）のみ。要素 1 つだけのファイル（`kind: "element"`）はページではないため `page.expand` を通さず、`components` の `expand` だけを通す。
- **文字列の略記の扱い:** `kicker`・`takeaway` は元の JSON の形（文字列またはオブジェクト）のまま渡す。組み込みの composer は、文字列をオブジェクトの形に直してから未指定キーだけを足す。利用者の composer にも同じ書き方を skill で勧める。
- **将来の拡張余地:** `page` を `{ expand }` のオブジェクト形にしておくことで、将来「会社独自のページ属性（例: `releaseStage`）を `badges` に展開する」需要が出たとき、`components` と同じ形で `page.schema` を足せる（今回の計画では `page.schema` は入れない）。

## 読み込みと展開の 2 パス化（内部パイプライン）

`specFiles` の中で読み込みと展開を混ぜるのをやめ、**読み込み（Pass 1）→ 展開（Pass 2）** に分離する。

1. **Pass 1（Load）:** `specFiles` は JSON ファイルの読み込み、入れ子デッキの展開、`spotlight` の `base` 参照の読み込み、ソースマップ（`sources`）の収集だけを行う。**composer は一切呼ばない。**
   - `spotlight` は、展開前の元ページ参照（ファイルの絶対パスまたはオブジェクト）と spotlight の設定を保持する。
2. **Pass 2（Compose）:** デッキの全ページ列が確定した状態で、先頭から順に composer を適用する。
   - **章（`chapter`）の進行:** デッキのページ列に現れた `divider`（`type === "divider"`）だけで `chapter = { num, title }` を更新する。最初の扉より前は `null`。
   - **`spotlight` の章:** `base` の読み込みはデッキの章進行に一切影響しない。
     - `base` が同じデッキ内のページ（同じ実ファイルパス）なら、**その元ページがデッキ内で属する章**で展開した結果を使う（「同じページをもう一度見せる」という spotlight の意味と一致する）。
     - `base` がデッキ外のファイルなら、独立したページとして `chapter: null` で展開する。
   - **1 ページ内の順:** `page.expand`（子 → 親。返り値の型・許可キーのみその場で検証）→ `components.expand`（`body` と `areas`）→ `fromRoleColors`（役割の色を内部名へ）→ `SPEC_PAGE` 検証（`specPage`）。
   - **テーマの領域の既定中身（`areas.*.content`）:** `page.expand` で決まった `pageLayout` に対して、そのページの `chapter` で `components.expand` を通す（`where` と `chapter` の組でキャッシュし、文節収集パスと本組版パスで二重展開しない）。
3. **描画層（`Deck`）の責務:** `Deck` は渡された形と配置で描くだけにし、テーマや composer の名前・種類で分岐しない。

## JSON に足すキーと既存機能への対応

`sharp` の既定をすべて composer の展開先（組み込み JSON キー）として書けるようにする。どれも [new-element.md](new-element.md) の手順で足し、その副産物として 1 ページだけ変えたい人も同じキーで書けるようにする。

### skill での位置づけ（普段使いの面から一段下げる）

`kicker` オブジェクト形式・`badgePlacement`・`takeaway.shape`・`code.shape`・`stat.shape`・`gantt.shape` が増えると、普段ページを書く AI エージェントが毎回オプション選びで迷いやすくなる。skill は次の階層で書く。

- **通常のページ作成ガイド（`authoring.md`・`components.md` の主説明）:** 「通常は `kicker`・`takeaway` は文字列、`shape`・`badgePlacement` は省略で書き、composer に任せる」を標準として示す。
- **拡張キーの扱い:** これらのキーは「1 ページだけ既定を崩したいとき、および composer の `expand` が返す先」として一段下げて記載する（詳細セクション・composer リファレンス側に寄せる）。

### 足すキー

| 対象 | キー・値 | 既定（`default` の今の出力） | 補足・検証 |
|---|---|---|---|
| 本文ページ（`page` のみ） | `kicker` をオブジェクトでも書ける: `{"text"?: string, "num"?: string, "placement"?: "title" \| "corner"}` | 文字列の `kicker` は `{"text": …, "placement": "title"}` と同じ | `placement: "title"` は `text` 必須（`num` も書けば `"<num> <text>"` と半角スペース区切りで描く）。`placement: "corner"` は `text` と `num` の少なくとも一方が必須（空はエラー）。`corner` では `x=0, y=0` から高さ `0.34 in` で `ACCENT` 地の四角に `num`、`INVERSE` 地の四角に `text` を並べる。`cover` の `kicker` は文字列のまま |
| `takeaway` | `shape`: `"rectangle"` \| `"round-rectangle"` | `"round-rectangle"` | オブジェクト形式の `takeaway` に書く |
| `code` | `shape`: `"rectangle"` \| `"round-rectangle"` | `"round-rectangle"` | `title` のある窓の帯と地の両方に効く（信号の丸は円のまま） |
| `stat` | `shape`: `"rectangle"` \| `"round-rectangle"` | `"round-rectangle"` | `stat` の箱の輪郭に効く（`backgroundColor` を省略しても既定で `CARD` の地を持つ） |
| `gantt` | `shape`: `"rectangle"` \| `"round-rectangle"` | `"round-rectangle"` | ガントのバーの輪郭に効く（マイルストーンのひし形はそのまま） |
| ページ（`page`・`cover`・`divider`・`blank`） | `badgePlacement`: `"slot"` \| `"corner"` | `"slot"` | `slot` はテーマの `badgeSlot` に右寄せ（角丸・高さ `0.26 in`）。`corner` はページの右上角（`y=0`・右端 `PAGE_W`）に右寄せで、形は**四角**・高さは `0.34 in`（`kicker` の `corner` タブと同じ高さ）で並べる |

- **角丸の棚卸し結果:** `deck.ts`・`spec/page.ts` の全描画経路を確認した。`card`・`tag`・`box`・`text`・`flow`（ノードは `tag` と同じ）にはすでに `shape` がある。残る角丸既定の箱は `takeaway`・`code`・`stat`・`gantt` のバーの 4 つだけ（`bars` の棒はもともと `RECTANGLE`、`num`・`list` の番号の丸は円が既定であり箱ではないため対象外）。
- **札の置き場所を `kicker` と別キーにする理由:** 左上タブを使いつつ札はテーマの位置に残す組み合わせや、`cover`・`divider`・`blank` での角配置を個別に書けるようにする。位置そのもの（`slot` の x・y・w）は値なのでテーマの `badgeSlot` に残す。
- **spotlight でのタブと角バッジ:** 左上タブも右上角バッジも元ページの一部として覆い（veil）の下に入る。spotlight の `text` はこれらを避けて配置する。

### 既存機能への対応（オブジェクト `kicker`）

- **`kumu pages`（`cli.ts` の `deckPages`）:** `kicker` がオブジェクトのとき、JSON 出力の `kicker` は `text`（なければ `num`）、`--brief` の表示は `num` と `text` の両方または片方を崩れず 1 行で出す。
- **`specIndex` と `specWhere`（`spec/files.ts`）:** `kicker` がオブジェクトのとき、`text` は `${loc}.kicker.text`、`num` は `${loc}.kicker.num` として文字列で登録する（オブジェクトのまま入れて `specWhere` の `.replace()` で例外になるのを防ぐ）。
- **ソース位置（`compile-deck.ts` の `sourceOf` / viewer の `odPath`）:** タブ描画時の `Deck.at` をオブジェクトの該当パス（文字列なら `.kicker`、オブジェクトなら `.kicker.text` / `.kicker.num`）に合わせ、viewer 上の選択や診断が元の JSON Pointer を指すようにする。
- **layout lint:** 左上タブと右上角バッジ、またはカスタム版面のタイトル・本文と重なれば layout の警告を出す。

## 組み込みの composer `sharp`

`src/composers/sharp.ts` に置き、`BUILTIN_COMPOSERS` に並べる。公開 API（`defineComposer`）だけで書き、kumu の内部関数は使わない。利用者が自分の composer を書くときの見本にもなる。

- **部品（未指定の `shape` だけ `"rectangle"` を埋める）:**
  - `card`・`tag`・`stat`・`code`・`gantt`: `shape` がなければ `"rectangle"`（`stat` は `backgroundColor` 未指定でも既定の `CARD` 地で角丸箱として描かれるため常に補う）。
  - `box`・`text`: `backgroundColor` があり、かつ `shape` がなければ `"rectangle"`（地の色がないときはもともと四角なので不要なキーを足さない）。
  - `flow`: `nodes` の各ノードで `shape` がなければ `"rectangle"`。
- **ページ:**
  - `kicker`（`ctx.pageType === "page"` のみ）:
    - 未指定なら `{ placement: "corner", num: ctx.chapter?.num ?? "00" }`（番号だけのタブ）。
    - 文字列なら `{ text: kicker }` に正規化してから処理する。
    - `placement` が未指定なら `"corner"` を埋める。
    - `placement` が `"corner"` で `num` が未指定なら `ctx.chapter?.num ?? "00"` を埋める（`placement: "title"` と明示されたページには `num` を足さない）。
  - `takeaway`（`ctx.pageType === "page"` のみ）: 存在すれば、文字列を `{ text: takeaway }` に正規化し、`shape` がなければ `"rectangle"` を埋める。
  - `badgePlacement`（全ページ種別）: `badges` があり、かつ `badgePlacement` が未指定なら `"corner"` を埋める（表紙・扉・blank でも右上角にそろえる）。
- **扉より前の番号（`"00"` 固定）:** 扉の `num` が 1 桁（`"1"`）やローマ数字のデッキでも、既定は常に `"00"` に固定する。予測可能性を優先し、変えたい場合はページに `kicker: { num: "0" }` と書くか、自分の composer で `extends: "sharp"` して上書きする。
- **警告:** `quiet: ["slides-visual-018"]`。
- **明示値の保持:** `shape: "round-rectangle"` と書いた箱は角丸のまま残る（半径はテーマの `cornerRadius`）。`kicker` の `placement: "title"` や明示した `num`、`takeaway` の `shape`、`badgePlacement: "slot"` もそのまま残る。
- **ハッシュ安定性の契約（組み込み composer 共通）:** Google 側の `appProperties` には `kumu_composer` の名前しか残らず、実行コードは埋め込まれない。そのため、リリース後に組み込み composer（`sharp` 等）の既定を安易に変えると、既存デッキを組み直したときにページハッシュが変わって再ビルドが走り、コメントのアンカーが外れる。組み込み composer の既定変更は `default` のページハッシュ変更（AGENTS.md）と同等の契約で扱い、リリース後は安易に変えない（変える場合は意図的に行い、リリースノートに明記する）。

## ブラウザーと CLI

- **ブラウザー（`kumu/compile`）:** `compileDeck({ composer: "sharp" })` で組み込みの composer を名前で選べる。`src/composers/` は Node の API を使わない。
- **`kumu schema`:** `--composer` で、足した部品とページのキーを早見表と JSON Schema に出す（今の `--components` と同じ）。

## PR の分け方（1 issue 1 PR）

前提の PR #118（`ccdf90c`：`backgroundColor` 改名・`badges`・`badgeSlot`）は `main` にマージ済みであり、作業ツリーも rebase 済み。このまま PR 1 から順に進める。

1. **PR 1: custom components を composer に改名する。**
   - 名前だけを変え、出力は変えない。上の対応表のとおりで、skill・`agent-first.md`・USAGE・エラー文・`compile-deck.ts`・`index.ts` を直す。
   - skill の説明と振り分け表に、テーマ（「ブランドが変わると変わる資産」）と composer（「同じブランドのまま変えられる組み方のルール」）の判断基準を明記する。
   - fixtures は名前を含む診断文だけ書き直す。
   - 公開 API・エントリを変えるため `bun run test:node` も実行する。
2. **PR 2: JSON に足すキーと既存機能対応。**
   - `kicker` のオブジェクト形式（本文ページのみ）、`takeaway`・`code`・`stat`・`gantt` の `shape`、ページの `badgePlacement`。
   - `kumu pages`・`specIndex` / `specWhere`・`sourceOf`・layout lint の対応。
   - skill の `authoring.md`・`components.md` では「通常は文字列や省略で書き composer に任せる」を標準とし、追加した拡張キーは「1 ページだけ既定を崩すとき、および composer の `expand` が返す先」として一段下げて記載する。
   - `fixtures/slides/schema.json` を書き直し、parity の見本を足し、Google で `kumu compare` して参照画像を保存する（`KUMU_TEST_DRIVE_FOLDER_ID` が要る）。
3. **PR 3: 読み込みと展開の 2 パス化 + `page.expand` + `ctx.chapter`。**
   - `specFiles` から展開を切り離し、デッキ全体のページ列確定後に 1 か所で展開する。
   - `PageChrome` 型による `page.expand` と許可外キー検証。
   - `ctx.chapter`・`ctx.pageType`、`spotlight` の章継承、テーマ `areas.*.content` の章付き展開。
4. **PR 4: 組み込みの composer `sharp`。**
   - `src/composers/sharp.ts`、gallery に見本を 1 ページ追加（`gen_skill_gallery.ts`）、skill の振り分け表と説明を更新（テーマとの判断基準および「普段は省略して composer に任せる」方針を揃える）。
   - `bun run test:node` と、`agent-first.md` に沿ったエージェントでの確かめ。

## テスト

各 PR で `bun test` と `bunx tsc --noEmit -p .` を通す。公開 API やエクスポートを変える PR 1・3・4 では `bun run test:node` も通す。

| 確かめること | PR |
|---|---|
| `default` で組んだ要求・SVG・ページのハッシュが変わらない（`fixtures/slides/parity.json`） | 1〜4 |
| `--composer` に `.json` を渡したら組む前に止まり、PHP の `composer.json` ではない旨を案内する | 1 |
| 旧キー `kumu_components` だけを持つデッキ: `--composer` を渡せば切り替えとして止まり、省けば `default` として止まらずに組む | 1 |
| 新しいキーを書いたページが書いたとおりに描かれる（`kicker` の `title` / `corner` と `num`・`text` の組み合わせ、`takeaway` / `code` / `stat` / `gantt` の `shape`、`badgePlacement` の `slot` / `corner`。Google と compare） | 2 |
| `kicker` の不正指定が止まる（`placement: "corner"` で `text`・`num` 両方なし、`placement: "title"` で `text` なし、`cover` にオブジェクト形式） | 2 |
| オブジェクト形式・番号のみの `kicker` で、`kumu pages`（JSON と `--brief`）・`specWhere`（診断位置）・`compileDeck` の `odPath` が壊れず正しく出る | 2 |
| `page.expand` に `PageChrome` 以外のキーが渡らず、返り値に許可外キー（`type`・`title`・`body` 等）があれば composer 名と場所付きで止まる。入力の破壊的変更が元ページの `body`・`title` に波及しない。役割の色名を持つページ（`blank` の `backgroundColor: "BACKGROUND"`、`background.overlay`、`badges` の `backgroundColor`）が `page.expand` → `fromRoleColors` → `SPEC_PAGE` を正しく通る | 3 |
| 継承順: 子の `page.expand` → 親の `page.expand` → 子の `components.expand` → 親の `components.expand`。`kind: "element"` 単体では `page.expand` が走らない | 3 |
| `ctx.chapter`: 扉より前は `null`、扉自身はその扉、扉のあとは直前の扉。`spotlight` が別の章のページや扉を `base` に参照してもデッキの章進行が変わらず、デッキ内ページ参照は元ページの章・デッキ外ファイル参照は `null` になる。テーマ `areas.*.content` も `page.expand` 後の版面と各ページの章で展開される | 3 |
| `sharp` が明示値を保持する: `shape: "round-rectangle"`、`kicker` の `placement: "title"` や明示した `num`、`takeaway` の `shape`、`badgePlacement: "slot"` がそのまま残る。文字列の `kicker`・`takeaway` は未指定キーだけ補われる。`backgroundColor` を省略した `stat` も `rectangle` になり、`backgroundColor` のない `text`・`box` には余計な `shape` を足さない | 4 |
| `extends: "sharp"` の composer で、子の部品・ページ書き換えが先に通り（例: `card` だけ角丸に戻す、`badgePlacement` だけ `slot` に戻す）、ほかは `sharp` のまま・`quiet` も引き継がれる | 4 |

## 確かめ方（エージェント）

[agent-first.md](agent-first.md) の「Checking」の手順で、PR 1 と PR 4 の前後に、skill を入れた新しいセッションに同じ頼みを渡して比べる。

| 頼み | 正しい行き先 |
|---|---|
| 「うちの資料は全部角張った見た目にして」 | `--composer sharp`（または、それを継いだ自分の composer） |
| 「このページの箱だけ四角に」 | そのページの `shape` |
| 「sharp のまま、カードの字だけ大きく」 | `extends: "sharp"` の自分の composer |
| 「ブランドの色にして」 | テーマ |
| 「デザインを変えて」 | 範囲を聞く（composer を勝手に作らない） |
| 「左上に章番号を出して」（1 ページだけ） | そのページの `kicker` の `placement` |

それぞれ数回ずつ流し、選んだ skill だけでなく、書いた JSON・渡したオプション・変えた範囲を見る。

## しないことと将来の出口

### しないこと

- composer を並べて差すこと（`extends` の 1 本の鎖だけ）。
- 値だけの composer を JSON で渡すこと。
- composer からテーマの資産（ブランドの色・書体・版面）を変えること。テーマと composer の境界を保つ。
- `page.expand` でページの中身（`title`・`lead`・`body`・`areas`・ノート）や `type` を変えること。
- `page.schema`（会社独自のページ属性の追加。必要になったときに `{ schema?, expand }` の形を活かして足す）。
- kumu-docs の composer。

### 将来の出口（ページ装飾の一般化）

- 今回は過設計を避け、`PageChrome` の 5 キーと `kicker.placement: "corner"` で進める。
- 将来、組織ごとの独自ページ装飾（「ページ上部にブランド帯を引く」「右下に章タイトルを出す」など）の要望が続く場合は、本体へ固定キーを増やし続けるのではなく、テーマの `areas` のようにページ端の装飾スロットへ組み込み部品を差し込める口を composer 側に開く方向へ一般化する。
