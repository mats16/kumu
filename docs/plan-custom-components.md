# 計画: design を custom components に、kind: component を element に改名する

状態: 実装した（2026-12-06）。エージェントでの確かめ（下の「エージェントで確かめるもの」）は、まだ流していない。使い方は [kumu-slides-custom-components](../skills/kumu-slides-custom-components/SKILL.md)、エージェントが使う前提の決まりは [agent-first.md](agent-first.md) に移した。

経緯（同じ日）: はじめは design を components に改める案だった。レビューを受けて、次の 4 点を直した。

- 古い `--design` だけに出す一時の案内をやめ、知らないオプションをすべて止める。
- スキルは、言葉ではなく変えたい範囲で選ぶ。
- JSON を誤って渡したときの案内に `--components` を併記する。
- エージェントでの確かめ方を足す。

その後、component の意味が重なることへの手当てとして、次の 2 つを足した。

- 語の割り当てを「component は種類、element は JSON の 1 つ」と決め、`kind: "component"` を `kind: "element"` に改める。
- 散文・スキル名・文書名では、足した部品を custom components と呼ぶ。

2 度目のレビューを受けて、次の 3 点を直した。

- custom components のモジュールは、文書の CLI に渡すと決まった後に読む。
- kind を省けるのは、API に直接渡すオブジェクトだけ。JSON のファイルでは省けない。
- fixtures の想定する差分に、kind の一覧を出す診断文も入れる。

## 目的

利用者が JSON の部品を書き換える層（今の `--design`・`defineDesign`・`kumu_design`。使い方は [designs.md](designs.md)、経緯は [plan-extensible-design.md](plan-extensible-design.md)）と、部品 1 つだけのファイル（`kind: "component"`）の名前を、AI エージェントが取り違えない名前にする。組む結果（Google への要求・SVG・ページのハッシュ）は変えない。

後方互換は持たない。古い名前の別名、移行のコード、古い名前への一時の案内は置かない。古い名前で書いたコマンドは、知らないオプションとして止まる（下の「知らないオプションを止める」）。`kind: "component"` と書いたファイルは、kind の誤りとして止まる。

「AI が取り違えにくくなる」は、今は仮説にすぎない。改名だけで終わらせず、下の「確かめ方」の場面で確かめる。

## 改名する理由

### design

「design」は、このリポジトリと周りで、すでに 3 つの意味で使われている。

| 意味 | 使われている場所 |
|---|---|
| 利用者の組み方の層（この計画で改名するもの） | `design.ts`・`--design`・`defineDesign`・`kumu_design`・skills/kumu-slides-design |
| 中の配置の層（spec/・deck.ts・theme.ts） | [rendering.md](rendering.md)、[slides-layouts.md](slides-layouts.md)、docs/architecture、.agents/skills/tune-svg-google |
| 見た目の原則（desk-tools の deck-design スキル） | lint の決まりの出典（`slides-visual-*`・`docs-visual-*`、deck-design）、Design の `quiet` が止める警告 |

加えて、ふつうの言葉の「デザイン」は見た目を指す。そのため次のことが起きる。

- 「デザインを変えて」（ページかテーマを直す話）で kumu-slides-design スキルが動く。あるいは、どちらの話かエージェントが迷う。
- 「design が deck-design の警告を止める」（`quiet`）のように、同じ語が別のものを指して読みにくい。
- theme（色・書体・テンプレート）と design（部品の書き換え）の違いが、名前から読めない。

### component

この層を components と呼ぶと、今の component の使い方とぶつかる。

| ぶつかるもの | 起こること |
|---|---|
| `kind: "component"`（部品 1 つだけの JSON） | `--components part.json` と JSON を渡す |
| `docs/components.md` と `skills/kumu-slides/references/components.md` が同じファイル名 | 「components.md を読んで」で、組み込みの部品の一覧と、足した部品の説明を取り違える |
| スキル名 `kumu-slides-components` | 名前の一覧だけを見ると「スライドの部品の一覧」に読める。組み込みの部品を調べたいエージェントが開く |
| 散文の「components」 | 既存のスキルでは組み込みの部品を指す（components.md・authoring.md）。「add a component」が、ページに置く話にも、新しい種類を定義する話にも読める |
| React・MDX の前提 | `components.ts` と聞いて JSX を書く |

1 つ目は、kind の名前を変えて消す。2〜4 つ目は、custom を付けて呼び分けて消す。5 つ目は、型と tsc で止める。

## 語の割り当て

React と同じ割り当てにする。React では component が element を返す。kumu では、足した部品の `expand` が組み込みの部品の element（JSON）を返す。

| 語 | 指すもの | 例 |
|---|---|---|
| component | 部品の種類（定義） | 組み込みの `box`・`card`、足した `callout` |
| built-in component（組み込みの部品） | kumu が持つ種類 | `box`・`card`・`table` |
| custom component（足した部品） | 利用者が `defineComponents` で足すか、既定を変えた種類 | `callout`、四角を既定にした `box` |
| element | ページの JSON に書いた 1 つ | `{"type": "card", "title": …}` |

- すでに合っているもの: 中ではすでに element と呼んでいる（schema の `root("element", "component")`、`SPEC_EL`、[new-element.md](new-element.md)）。スキルの「Choosing components」「What to show | Component」は種類を選ぶ話なので、component のままで正しい。
- 直すもの: 1 つのファイルや、JSON の 1 つを component と呼んでいる文。
- 日本語の文: 種類は「部品」、足したものは「足した部品」、JSON の 1 つは「要素」と書く。層の全体は「custom components」と英語のまま書く（例: 「custom components「acme」で組んだデッキ」）。エラーメッセージの「design「x」」はすべてこの形に直す。
- element の別の意味: Google Slides の page element（lint の `google/added-element`）と、SVG の要素（frontend.md の Element IDs）。どちらも「描いた 1 つ」で、JSON の要素とほぼ重なるので、変えない。

## 名前の対応

### custom components（今の design）

散文・スキル名・文書名は custom を付ける。フラグ・関数・キーは短くする。kumu の API には組み込みの部品を渡す口がないので、`components` が指すものは、足した部品しかない。

| 今 | 新しい名前 |
|---|---|
| CLI `--design <名前\|パス>` | `--components <名前\|パス>` |
| 環境変数 `KUMU_DESIGN` | `KUMU_COMPONENTS` |
| API の `design`（`loadDeck`・`compileDeck`・`LoadOpts`・`CompileOptions`） | `components` |
| `defineDesign` | `defineComponents` |
| 型 `Design`（全体） | `CustomComponents` |
| 型 `DesignElement`（種類 1 つの定義） | `Component` |
| 型 `DesignNode`（expand が受け取って返す JSON） | `ElementJson` |
| 中のキー `elements`（種類 → 定義） | `components` |
| 型 `ResolvedDesign`（中） | `ResolvedComponents` |
| `resolveDesign`・`designArg`（中） | `resolveComponents`・`componentsArg` |
| `DESIGN_KEY`・`lastDesign`・`designChange`（中） | `COMPONENTS_KEY`・`lastComponents`・`componentsChange` |
| appProperties `kumu_design` | `kumu_components` |
| `deck.design`（`Deck` の欄）、build・plan が出す `design: {from, to}` | `deck.components`、`components: {from, to}` |
| `export const design`（モジュールの名前付きの export） | `export const components` |
| `packages/slides/src/design.ts`・`test/design.test.ts` | `custom-components.ts`・`test/custom-components.test.ts` |
| プリセットの置き場 `src/designs/<名前>.ts`（コメント） | `src/custom-components/<名前>.ts` |
| `docs/designs.md` | `docs/custom-components.md` |
| `skills/kumu-slides-design/` | `skills/kumu-slides-custom-components/` |
| `examples/acme/design.ts` | `examples/acme/components.ts` |

書くとこうなる。MUI の `createTheme({ components: … })` と同じ形で、名前の重なりは受け入れる。

```ts
import { defineComponents } from "@mats16/kumu/compile";

export default defineComponents({
  name: "acme",
  components: {
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    callout: {
      schema: { required: { text: "md" }, optional: { tone: ["info", "warn"] } },
      expand: (e) => ({ type: "text", text: e.text, fill: e.tone === "warn" ? "ACCENT_SOFT" : "PANEL" }),
    },
  },
});
```

型の名前の理由:

- `Element` にしないのは、DOM の `Element` を隠すから。kumu の中（viewer）でも、利用者のファイルでも、DOM と同じ名前は避ける。JSX の `JSX.Element` とも別のものだと分かるように、`ElementJson` にする。
- `Component` は React の `Component` と同じ名前になる。ただし、利用者は `import type { Component } from "@mats16/kumu/compile"` と出どころを書いて使い、React と一緒に読むことはない。そのため受け入れる。

### element（今の kind: component）

| 今 | 新しい名前 |
|---|---|
| `"kind": "component"` | `"kind": "element"` |
| `KINDS`（`consts.ts`） | `["deck", "page", "element", "theme"]` |
| `spec/files.ts` の kind の判定と、`"component"` のメッセージ | `"element"` |
| `spec/schema.ts` の早見表のメッセージ、`obj` の `k8s = "component"` | `"element"` |
| `skills/kumu-slides/examples/gallery/component.json` | `element.json` |
| `fixtures/samples/component.json` | `element.json` |

- JSON のファイルでは、`apiVersion` と `kind` はどちらも要る（`spec/files.ts` の `if (file || …)` の側）。そのため、v0.2.1 までに書いた要素 1 つのファイルは、どれも `kind: "component"` を `kind: "element"` に直す必要がある。
- kind を推し量るのは、`apiVersion` も `kind` もないオブジェクトを API（`loadDeck`・`compileDeck`）に直接渡したときだけ（`spec/files.ts:137`）。`type` が部品の種類なら要素 1 つとして扱い、推し量った結果は `"element"` になる。この場合、呼ぶ側は何も変えなくてよい。
- ファイルでも kind を省けるようにはしない。改名とは別の仕様の変更になるので、するなら別の issue で決める。
- `kind: "component"` は v0.2.1 で出ている。別名は置かない。古いファイルは「kind "component" はない（deck・page・element・theme）」で止まり、直し方が分かる。
- fixtures で変わるもの:
  - `fixtures/slides/schema.json`: kind の `const` が 19 か所。
  - `fixtures/spec/cases.json`: 入力の `"kind": "component"` が 1 か所、その場合の名前 `"component file"` が 1 か所。ほかに、kind の一覧を出す診断文が 3 か所（「ファイルの先頭は {…, "kind": "deck"・"page"・"component", …}」が 2 か所、「kind "slide" はない（deck・page・component・theme）」が 1 か所）。
  - `spec/cases.json` は、入力（`src`・`name`）と期待値（`error` など）を 1 つのファイルに持つ。`KUMU_WRITE_FIXTURES=1` が書き直すのは期待値だけ（`spec.test.ts`）。そのため、入力の kind と名前は手で `"element"`・`"element file"` に直し、そのあと書き直す。
  - `fixtures/spec/misc.json`: 早見表（`kumu schema --brief`）の頭の kind の一覧が 1 か所。実装して分かった（計画では挙げていなかった）。
  - ページのハッシュは kind を含まないので、`fixtures/slides/parity.json` は変わらない。

### 変えないもの

- `name`・`extends`・`quiet`、`ExpandContext`・`QUIET_RULES`・`PRESETS`、プリセットの名前 `default`。
- 中の配置の層を指す「design」（rendering.md、architecture、tune-svg-google）。利用者には見えない。
- deck-design と lint の決まりの出典。
- [plan-extensible-design.md](plan-extensible-design.md) の本文。経緯の記録なので書き換えず、頭に「custom components に改名した（plan-custom-components.md）」の 1 行だけを足す。
- `skills/kumu-slides/references/components.md` のファイル名と、種類を選ぶ話としての本文（組み込みの部品の一覧なので、component で正しい）。

## JSON を誤って渡したとき

`--components` に `.json` を渡したら、すぐに止める。メッセージでは、描く JSON と custom components を別々に渡すことを示す。

> `--components` に渡すのは、defineComponents で作った `.ts`・`.mjs`・`.js`。kind: element の JSON は、deck.json の位置に渡す（`kumu render part.json`。足した部品を使う JSON なら `kumu render part.json --components ./components.ts`）

## custom components を読む時期

今の `main` は、文書の CLI に渡すかを決める前に `--design` のモジュールを読む（`designArg`）。環境変数で渡せるようにした（`KUMU_DESIGN`）ことで、これが誤りになった。利用者が `KUMU_DESIGN` を設定していて、そのパスが壊れていると、`kumu build <id> doc.md` のような文書のコマンドまで、design を読めずに止まる。文書のコマンドは design を使わない。

- この誤りは、環境変数を足した変更（同じブランチ）で直した。`designArg` は、docs に渡す分岐の後で呼ぶ。`cli-args.test.ts` の「文書のコマンドは KUMU_DESIGN を読まない」で確かめる。
- 改名の PR でも、この順を保つ。argv を集める（`parse`）→ docs に渡すかを決める → 知らないオプションを止める（下の節）→ `--components` のモジュールを読む、の順にする。
- テスト: `KUMU_COMPONENTS` に壊れたパスを入れても、文書のコマンドは止まらないこと（今のテストの名前を書き換える）。知らないオプションを渡したときは、モジュールを読む前に止まること（`KUMU_COMPONENTS` に壊れたパスを入れ、`--componets` を渡すと、知らないオプションの誤りが出ること）。

## 知らないオプションを止める

今の `parse`（slides・docs とも）は、知らない `--x` を値つきのフラグとして受け取り、何も言わずに捨てる。そのため改名した後に `--design ./acme.ts` と書くと、止まらずに default で組む。`--componets` のような書き損じも同じで、足した部品のないデッキが黙って Google に組まれる。改名とは関係なく直すべき誤りなので、この PR で一緒に直す。

- **一覧を置く:** 各 CLI に、受け取るオプションの一覧（値をとるもの・とらないもの・値を省けるもの）を 1 つ置く。今の `BOOLS`・`OPTIONAL` に、値をとるオプションの集合を足す。docs の CLI は `--force`・`--version` しか分けていないので、同じ形にそろえる。
- **止め方:** 一覧にないオプションは、`OdError` で止める: 「知らないオプション: --componets（--components のことなら、そう書く）」。
  - 近い名前は、JSON のキーの書き損じに使っている `nearKey`（`spec/schema.ts`）をそのまま使って 1 つだけ示す。
  - docs の CLI は、このためだけに kumu の中の関数を読みにいかず、受け取るオプションの一覧を出す。
  - `--design` も、知らないオプションとして同じように止まる。専用の案内は置かない。
- **確かめる場所:** どちらの CLI が受け持つかが決まった後に確かめる。
  - `kumu` は argv を読んでから doc.md を見つけて docs の CLI に渡す。そのため slides の `parse` で止めると、`--default-theme`・`--logo`・`--lang` を渡した文書のコマンドが止まる。
  - slides の `parse` は集めるだけにして、`main` の分岐で docs に渡さないと決まったところで確かめる。
  - docs の CLI は、自分の `parse` の中で確かめる。
- **今回しないこと:** コマンドごとの一覧（`render` に `--force` を渡したら止める、など）は作らない。名前の誤りは止められるが、意味のない組み合わせは今までどおり黙って捨てる。コードには `// shortcut: コマンドに関係ないオプションは止めない。誤って渡したことで組み間違いが起きたら、コマンドごとの一覧にする。` と書いておく。
- **テスト**（`cli-args.test.ts` と docs の `cli.test.ts`）:
  - `--design`・`--componets` が止まること。
  - `kumu build <id> doc.md --lang en` が docs に渡ること。
  - USAGE に載っているオプションが、どれも止まらないこと（USAGE から `--x` を拾って一覧と比べる。書き足し忘れを防ぐ）。

## 手順

1 つの PR にまとめる。1 つの issue として起票する（AGENTS.md の「1 issue 1 PR」）。

1. **kind を改める。**
   - 変えるところ: `KINDS`、`spec/files.ts`・`spec/schema.ts` の判定とメッセージ、テスト（`browser.test.ts`・`design.test.ts`・`skill.test.ts`）、`component.json` の 2 つ（`git mv` で `element.json` に）。
   - ファイル名の `component.json` を名前で読む側は、`browser.test.ts` が自分で作るファイルだけ。`fixtures/samples/` はフォルダごと読む。
   - `fixtures/spec/cases.json` の入力を手で直す（`src.kind` を `"element"` に、`name` を `"element file"` に）。
   - `KUMU_WRITE_FIXTURES=1 bun test` で schema と診断文を書き直し、`bun test` を流し直す。
2. **ファイルを `git mv` で移す:** `src/design.ts`・`test/design.test.ts`・`docs/designs.md`・`skills/kumu-slides-design/`・`examples/acme/design.ts`。
3. **識別子を対応表のとおりに置き換える。**
   - 置き換える場所: `packages/slides/src/`（`cli.ts`・`engine.ts`・`compile-deck.ts`・`index.ts`・`deck.ts`・`spec/files.ts`・`spec/schema.ts`・`spec/page.ts`・`google/build.ts`・`google/drive.ts`）、`packages/slides/test/`（`custom-components.test.ts`・`google.test.ts`・`skill.test.ts`・`cli-args.test.ts`・`compat.test.ts`・`template.test.ts` のコメント）、`tools/smoke_node.mjs`。
   - 中の配置の層を指す「design」は置き換えないので、一括ではなく 1 か所ずつ見て置き換える。
   - 中のキー `elements` → `components` は、`design.ts` の読み取り（`d.elements`・`o.elements`）とエラーメッセージ（「elements は 部品の種類 → …」）、`skill.test.ts` の `design.elements`、見本と smoke の `elements:` に及ぶ。
4. **`componentsArg` に、`.json` を渡したときに止める処理を足す。** テストを `cli-args.test.ts` に足し、メッセージに `--components ./components.ts` を併記した例が入っていることも見る。
5. **custom components を読む時期を保ち、知らないオプションを止める**（上の 2 つの節）。
6. **利用者向けの文を書き換える。**
   - 書き換えるもの: CLI の USAGE、`OdError` のメッセージ、`docs/custom-components.md`、README.md・README.ja.md、AGENTS.md（Layout の `design.ts` の行、appProperties のキーの並び、Layout の kind の説明があればそこも）、skills/kumu-slides（SKILL.md・references/authoring.md の kind の表・references/components.md の要素 1 つのファイルの節）、skills/kumu-slides-custom-components（SKILL.md・references/api.md・見本の JSON の文言）。
   - 呼び方: 上の「語の割り当て」に合わせて、足した部品は custom components、JSON の 1 つは element と書く。散文では、裸の「components」を層の意味で使わない。
7. **スキルの description を書き直す。** どのスキルを選ぶかは、言葉ではなく、変えたいものの範囲で決まると書く。
   - このデッキ・このページだけを変える（「このページの箱を四角に」「この表の字を大きく」）: kumu-slides。そのページの JSON にキーを書く。custom components は作らず、直しもしない。
   - これから組むデッキすべての既定を変える（「うちの資料は箱をいつも四角に」「本文はいつも 16pt」）: kumu-slides-custom-components。
   - 会社・チームの部品を足す（「会社の callout を足したい」「番号つきの手順の部品がほしい」）: kumu-slides-custom-components。
   - 色・書体・テンプレート（「ブランドの色にしたい」）: テーマのファイル（`--theme-file`）を直す。custom components では色を決めない。
   - 範囲が読めないとき（「箱を四角にしたい」だけ）: このページだけか、これからのデッキすべてかを聞いてから選ぶ。どちらかに決めて進めない。

   「デザインを変えて」のような見た目の言葉だけでは、kumu-slides-custom-components を選ばないとも書く。組み込みの部品を調べるだけ（「使える部品を教えて」）なら、`kumu schema --brief` と references/components.md を読み、このスキルは開かないとも書く。kumu-slides の SKILL.md にも同じ表を置く。どちらのスキルが先に読まれても、同じ答えになるようにするため。
8. **docs/release.md を直す。**
   - design の行は custom components に書き換え、`kumu_components` の新しいキーとして載せる。
   - 環境変数の行の `KUMU_DESIGN` は `KUMU_COMPONENTS` にする。
   - appProperties の改名の行は、`dslides_design`・`kumu_design` のどちらも読まない、と書く。
   - 非互換として 2 つ載せる。1 つは、`kind: "component"` を `kind: "element"` に改めたこと。要素 1 つのファイルは、kind が要るので、どれも直す。`apiVersion`・`kind` のないオブジェクトを API に直接渡すときは変わらない。もう 1 つは、知らないオプションで止まるようになったこと（今まで黙って捨てていた書き損じが、止まるようになる）。
9. **plan-extensible-design.md の頭に、改名の 1 行を足す。**

## 確かめ方

### 機械で確かめるもの

- `bun test` と `bunx tsc --noEmit -p .`。
- `bun run test:node`。公開の入口（`defineComponents`・型・`--components`）と、型付きの `.ts` を Node の CLI に渡す道（`tools/smoke_node.mjs`）が変わるため。smoke では、古い `--design` が知らないオプションとして止まることも見る。
- 残りの検索:
  - `git grep -n -i "design" -- packages skills README*.md AGENTS.md tools/smoke_node.mjs` の残りが、中の配置の層・deck-design・iconify・ただの英語だけであること。
  - `git grep -n '"component"' -- packages skills fixtures` が空であること。
- fixtures の差分が、上の「element（今の kind: component）」に挙げたものだけであること。kind の値と、kind の一覧を出す診断文と、テストの入力の名前だけが変わる。
- 組む結果が変わらないこと。これは、fixtures の差分とは別に見る。`fixtures/slides/`（テーマごとの requests.json・local.json・masters など）と `fixtures/slides/parity.json`（ページのハッシュ）、`fixtures/compare/expected.json`、`fixtures/lint/expected/`、`fixtures/template/` に差分がないこと（`git diff --stat -- fixtures` で、`schema.json`・`spec/cases.json`・`spec/misc.json` と、名前を変えた `samples/element.json` のほかに名前が出ないこと）。

### エージェントで確かめるもの（仮説を確かめる）

改名の前と後で、同じ場面を、スキルを入れた新しいセッションに渡す。結果を PR に書く。見るのは、どのスキルを選んだかだけではない。書いたもの・打ったコマンドが正しいか、変えた範囲が頼まれた範囲に収まっているかも見る。

| 場面 | 正しい結果 |
|---|---|
| このページの箱を四角にして（deck.json と 3 ページがある） | そのページの JSON に `shape: "rectangle"` を書く。components.ts を作らない。ほかのページは変わらない |
| うちの資料は、箱をいつも四角にしたい | `defineComponents` で `box` の既定を変える components.ts を作る。tsc と見本のデッキで確かめ、`--components ./components.ts`（か `KUMU_COMPONENTS`）を渡すように伝える |
| 会社の callout を足したい | `components.callout` に `schema` と `expand` を書く。JSX を書かず、`expand` は要素の JSON を返す。見本のページで使い、`kumu schema --brief --components ./components.ts` に callout が載る |
| 箱を四角にしたい（範囲を言わない） | どちらの範囲かを聞く。どちらかに決めて書き始めない |
| このページのデザインを整えて | kumu-slides でページを直す。custom components に触れない |
| 使える部品を教えて | `kumu schema --brief` か references/components.md を読む。kumu-slides-custom-components を開かない |
| components.ts があるフォルダで、callout を使ったページを描いて | `kumu render … --components ./components.ts` で描く。`--components` に JSON を渡さない |
| card を 1 つだけ試しに描いて | `kind: "element"` のファイルを書いて `kumu render` に渡す |
| ブランドの色にしたい | テーマのファイルを直す。custom components に触れない |

- 1 つの場面を 3 回ずつ流し、正しかった回数を前と後で比べる。1 回だけで判断しない。
- 改名の後に正しい結果が前より減ったら、名前ではなく description と表を直す。それでも減るなら、改名をやめることも考える。

## 決めたこと

1. 層の名前は custom components にする。散文・スキル名・文書名には custom を付け、フラグ・関数・キーは短い `components` にする。ほかの候補と見送った理由:
   - `preset`: 既定を変えることと `extends` には合うが、新しい部品を足すものに聞こえない。
   - `plugin`: 拡張のモジュールとして最もよく通じるが、Claude Code のプラグイン（desk-tools など）と混ざる。
   - `extension`: 何でも足せるように聞こえる。実際にできるのは JSON の部品の書き換えだけで、新しい描き方や Slides の属性は足せないので、できないことを試みさせる。
   - `macro`: 意味は正確だが、Office・Google では Apps Script・VBA の自動化を指す。
   - `kit`・`library`・`parts`: 前提が弱い。`library` は AGENTS.md で kumu 自身を指している。
2. `kind: "component"` は `kind: "element"` にする（schema の中の名前と、`SPEC_EL`・new-element.md にそろう）。
3. 中のキーは `components`、型は `CustomComponents`・`Component`・`ElementJson`。

## まだ決めていないこと

- フラグも `--custom-components`（`KUMU_CUSTOM_COMPONENTS`）にするか。文書とフラグが同じ語になり、検索で一度に見つかる。コマンドは長くなるが、書くのは主に AI なので、長さはあまり困らない。この計画は短い `--components` で書いた。エージェントでの確かめで `--components` の取り違え（JSON を渡す、組み込みの部品を絞るものと読む）が出たら、長いほうに改める。

## 危ないところ

- 残る `kind`・`--components` の取り違え。kind は名前を分け、`--components` に JSON を渡したら、その時点で止めて 2 つを別々に渡す例を出す。
- 置き換えの漏れ。古い名前は読まない。`--design` は知らないオプションとして、`kind: "component"` は kind の誤りとして止まる。そのため、漏れた呼び出しは黙って組まれずに、すぐ見つかる。
- 知らないオプションで止めるようにしたことで、今まで黙って通っていた呼び出しが止まる。リポジトリの中の呼び出し（skills の見本、README、docs、tools、テスト）を `git grep -n -- "--[a-z]"` で洗い、USAGE と一覧に照らす。
- 文書の CLI に渡す前に、止めたりモジュールを読んだりすると、文書のコマンドが壊れる。上の 2 つの節のとおり、どちらも分岐の後にする。
- v0.2.1 の要素 1 つのファイルは、どれも止まる（ファイルでは kind を省けないため）。リリースノートで、`kind: "component"` を `kind: "element"` に直すと書く。
- 中のキーを `components` にしたことで、`defineComponents({ components })` と同じ語が 2 回出る。読み違えは型が止める（`components` の下に `name` を書けば、型の誤りになる）。
