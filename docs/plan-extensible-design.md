# 計画: JSON の解釈と組み方を利用者が足せるようにする（design）

改名: design は custom components に、`kind: "component"` は `kind: "element"` に改めた（2026-12-06、[plan-custom-components.md](plan-custom-components.md)）。この文書の本文は経緯の記録なので、古い名前のまま残す。

状態: 段階 1〜4 を実装した（2026-12-06。下の「実装の記録」）。使い方は [kumu-slides-custom-components](../skills/kumu-slides-custom-components/SKILL.md) に移した。「決めたこと」の 4 つは 2026-12-06 に決め、同じ日のレビュー（下の「レビューで直したこと」）を受けて、design の形を「JSON を JSON に書き換える段」に改めた。

## 目的

- 利用者が、このリポジトリに push せずに、JSON の解釈（塗りの箱を既定で角丸にするか、部品の既定の色・大きさなど）と部品の組み方（新しい部品、既存の部品の置き換え）を変えられるようにする。
- 変えても、SVG と Google の一致と自動レイアウトは今のまま使えるようにする。
- このリポジトリの組み方は、プリセットの 1 つ（`default`）として扱う。利用者は、プリセットと同じ API で自分の組み方を書き、組む外側（CLI・API）でその場で渡す。

用語: この文書では、ここで足せるようにするものを design と呼ぶ（[rendering.md](rendering.md) の design の層）。viewer の `createRenderer`・`Renderer` とは別のものなので、「レンダラー」とは呼ばない。

## 今の形: どこで何が決まるか

| 層 | ファイル | 決めること |
|---|---|---|
| 読む | `spec/files.ts` の `specFiles` | ページの JSON を読み、役割の色の名前を中の名前にする（`fromRoleColors`、`spec/files.ts:137`） |
| 解釈と自動レイアウト | `spec/page.ts` の `SpecPage`、`spec/files.ts` の `specPage`、`measure.ts`、`layouts.ts` | 部品の種類ごとの既定（塗りの text・tag は角丸など）、外枠（`measure` で高さを測ってから `place` で置く）、矢印の経路とつなぎ先、警告 |
| 部品 | `deck.ts` の `Deck` | Slides の要求 |
| 手元の形〜描画 | `local.ts`・`scene.ts`・`svg.ts`・`renderer.ts` | presentations.get の形、行、SVG |

SVG と Google の一致と自動レイアウトは、「読む」より下のすべての層が持っている。design が、読んだ JSON を「今の JSON の部品だけで書いた JSON」に書き換えるだけなら、その後はどの design でも同じ道を通る。高さを測るのも置くのも、矢印をつなぐのも、書き換えた後の同じ JSON を見る。

## 方針

1. design は、ページの JSON の部品を、今の JSON の部品に書き換える段（`expand`）にする。役割の色の名前を中の名前にする前（`spec/files.ts:137` の前）に通す。`SpecPage`・`Deck` から下は変えない。
2. そのため、design が変えられることは、JSON で書けることと同じになる。JSON で書けないこと（`code` の地の形、結論の帯、フッターなど、JSON に形のキーがないもの）は変えられない。変えるなら、まず JSON にキーを足す（このリポジトリで、[new-element.md](new-element.md) の手順）。
3. 今まで使っていない Slides の属性（新しい線の種類など）も design では足せない。同じく new-element.md の手順で足す。
4. design は値（オブジェクト）にする。プリセットは、このリポジトリの `packages/slides/src/designs/<名前>/` に置いた design で、名前で選ぶ。`default` は今の解釈そのもので、`expand` を持たない。利用者の design は、API にオブジェクトを渡すか、CLI にモジュールのパスを渡す。

## design の形（案）

```ts
import { defineDesign } from "@mats16/kumu/compile";

export default defineDesign({
  name: "acme-square",
  extends: "default", // 継ぐ design（書かなければ default）
  quiet: ["slides-visual-018"], // この design では当てはまらない、default の決まりの警告を止める
  elements: {
    // 既存の部品: 書いていないキーを埋めて、既定を変える
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    text: { expand: (e) => (e.fill && !e.shape ? { ...e, shape: "rectangle" } : e) },
    // 新しい部品: 今の部品で組む。id・x・y・w・h は共通の側が頂上の部品に移す（下の決まり）
    callout: {
      schema: { text: "md", tone: ["info", "warn"] },
      expand: (e) => ({ type: "text", text: e.text, fill: e.tone === "warn" ? "ACCENT" : "PANEL" }),
    },
    // 新しい部品: 箱と文字を重ね、矢印は箱につなぐ。頂上の frame は id を持たない。
    // frame は h が要るので、書いていなければ 1 in にする。中は決まった大きさ（expand は置く幅を知らない）
    note: {
      schema: { text: "md" },
      expand: (e) => ({ type: "frame", h: e.h ?? 1, items: [
        { type: "box", id: e.id, x: 0, y: 0, w: 4, h: 1, fill: "PANEL" },
        { type: "text", x: 0.2, y: 0.2, w: 3.6, h: 0.6, text: e.text },
      ] }),
    },
  },
});
```

### expand の決まり

- 受け取るのも返すのも、JSON に書く形（役割の色の名前、camelCase のキー）。中の名前（`RED`・`NAVY`）や `Deck` の引数（`head_size` など）は出てこない。
- 返した部品の木は、もう一度 design を通す。ただし、同じ部品から始めた書き換えの中では、同じ種類の `expand` は 1 度しか使わない。2 度目は継いだ design の `expand`、最後は組み込みの解釈（`SpecPage`）が受け取る。上の `box` は `box` を返すので、組み込みの box として組まれる。これで、継いだ design の部品を包むこと（`next` の代わり）ができ、書き換えが回り続けることもない。
- 書き換えは、部品 1 つにつき 1 度だけ行い、`measure`・`place`・警告・矢印はすべて書き換えた後の部品を見る。そのため、既定を変えたこと（例: 字の大きさを 18 pt にする）は、高さの見積もりにも、置く位置にも同じに効く。`expand` は同じ部品に同じ結果を返す関数（純粋な関数）にする。
- 返した部品は、今の schema で確かめる。今の部品にないキーが残っていれば、design の名前と部品の場所を付けて止める（design が足したキーは、`expand` の中で使い切る）。
- `id`: 元の部品の `id` が返した木のどこにもなければ、頂上の部品に移す。木の中にちょうど 1 つあれば、そのままにする（作者がつなぎ先を選んだ）。2 つ以上あれば、design の名前と部品の場所を付けて止める。矢印のつなぎ先は、`id` を持つ部品が今の部品としてつながるかどうか（`spec/page.ts` の `anchors`。card・box・tag・stat と、塗りか枠線のある text）で決まる。箱と文字を組み合わせた部品で、どこにつなぐかを選ぶなら、つなぐ部品に `id: e.id` を書く（上の `note`）。つながる部品に `id` がなければ、今と同じく、まっすぐの矢印だけが外枠まで引ける。作者が `e.id` から作らない決まった `id`（`"head"` など）を木に書くと、同じ部品を 2 つ置いたときに今の重複の確かめで止まるので、`id` は `e.id` から作る。
- 位置と大きさ: 元の部品の `x`・`y`・`w`・`h` のうち、返した木の頂上の部品に書いていないものを、頂上に移す。頂上に書いたものは、作者が意図して変えたものとして、それが勝つ。子には移さない。そのため、frame の中の `x`・`y` と、row・grid の中の `w`・`h` は、書き換えても今の部品と同じに働く。新しい部品の schema には、組み込みの部品と同じ決まり（frame の中だけ `x`・`y` を書ける）で `id`・`x`・`y`・`w`・`h` を共通の側が足す。`raw` は `Deck` の呼び出しに重ねるものなので、新しい部品には書けない。
- 場所: 書き換えで生まれた部品には、元の JSON の場所と重ならない中の場所を振る（元の部品の場所の下に、JSON のキーに使えない区切りを付けたもの）。そうしないと、生まれた部品の `items[0].text` が、元の部品の `items[0].text` と同じ場所になり、別の値を指す。中の場所は、今と同じく矢印のつなぎ先（`drawEls` の `made`）と印のあるカードのグループに使うので、ページの中で重ならない。中の場所から元の部品の場所への対応を持ち、利用者に見せる場所（diagnostics の `where`・`path`・`file`、警告とエラーの文の中の場所、viewer の `odPath`）は、すべて元の部品の場所に直す。最初は、生まれた部品の木全体を元の部品 1 つに戻すだけにする。shortcut: 生まれた部品のどれで止まったかは見せない。新しい部品の中の誤りを探しにくいと分かったら、生まれた部品の中の場所も添える。
- 書き換えるのは、ページの `body`、`areas` の中、row・grid・stack・frame の `items` にある部品。card の `items`、list の `items`、表のセルは部品ではなく、その部品の値なので、外側の部品の `expand` が書き換える。
- `expand` の 2 つ目の引数は `ctx` で、テーマの値（半径・配色・版面）を読むことと `warn(msg)` だけができる（決めたこと 4）。

## 選び方

- API: `LoadOpts.design`・`CompileOptions.design` に、プリセットの名前か design のオブジェクトを渡す。ブラウザーの `compileDeck` でも、その場で作った design を渡せる。
- CLI: `--design <名前|パス>`。パスなら `import()` で読む。読むのは `cli.ts` だけにし、`kumu/compile` には入れない（ブラウザーのまとめに Node の読み込みを入れないため）。
- `deck.json` には書けない（決めたこと 1）。書かなければ `default`。
- `name` は必ず書く。プリセットの名前（`default` など）は、プリセットのほかには使えない。Google のデッキに残す名前が、別のものを指さないようにするため。

## Google のデッキに design の名前を残す

design を変えると全ページの要求が変わり、全ページが組み直されて、コメントのアンカーが外れる。気づかずに組み直したり、2 つの design のページが 1 つのデッキに混ざったりしないように、名前を残して比べる。

- キー: Drive のファイルの appProperties の新しいキー `kumu_design` に、組んだ design の `name` を残す。今のキーと同じく `kumu` の接頭辞にして、キーの名前の決まりを 1 つにする。新しいキーを足すので、リリースノートに書く（AGENTS.md の appProperties の決まり）。
- キーのないデッキ（今までに組んだデッキ）は、`default` で組んだものとして比べる。今までのデッキは、どれも今の組み方で組んでいるため。
- 比べるとき: `build`・`plan` で、ページを送る前に比べる。画面での修正を確かめる `guard` とは別に、`--force` でも必ず比べる。
- 名前が違うとき:
  - `--force` がなければ止める。エラーは、全ページが組み直されてコメントのアンカーが外れること、`--force` で組み直せることを日本語で知らせる。
  - `--force` があっても、ページを選んだ組み方（ページのファイルを渡した `build`、`buildPlan` の `only`）なら止める。選ばなかったページは前の design のまま残り、デッキに 2 つの design が混ざるため。design を変える組み直しは、全ページを対象にする。
  - `plan` は、design が変わることを計画の出力に書く。
- 書くとき: design を変えるときは、ページを送る前に `kumu_design` を「組み替え中」の印（どの design の名前とも一致しない値）に書き換える。全ページを送り終えたら、リビジョンを残す `record`（`google/build.ts`）と同じ PATCH で、新しい名前とリビジョンを書く。名前が同じときは、`record` と同じ PATCH で同じ名前を書くだけにする。
- 途中で止まったとき: 印が残るので、次の組み直しはどの design でも「名前が違う」になる。`--force` を付けて全ページで組み直すまで、ページを選んだ組み方では組めない。混ざったデッキが、どちらか一方の名前で記録されることはない。
- `new`（テンプレートの複製）は全ページを組むので、組み終えたら名前を書く。複製元の appProperties が付いてくるかどうかによらない。
- shortcut: 名前だけを残すので、利用者が同じ名前のまま design を書き換えても気づかない。design の中身の変わり目を見張る必要が出たら、版の番号か中身のハッシュも残す。

## 守ること

- 既定の design（`default`）で組んだ出力は変えない。`default` は `expand` を持たないので、書き換えの段は何もしない。次が書き直さずに通ることを、段階 1 の合格の条件にする。
  - `fixtures/slides`（解いた形・要求・`local.json`）と `fixtures/slides/parity.json` のページのハッシュ
  - `fixtures/template`（テンプレートの見本）、`fixtures/slides/schema.json`、`fixtures/spec`、lint の期待値
- `Deck` の既定（`deck.ts:285`・`:301` の、塗りのある箱を角丸にする既定など）は変えない。`Deck` の組み合わせの部品（`code`・`card`・結論の帯・フッター）とテンプレートの見本は、形を書かずに `box` を呼ぶので、既定を外すとそれらの角丸が変わる。design は JSON の `shape` を書いて形を決めるので、`Deck` の既定に触れなくてよい。
- `compile()` の guard の中で design を決め、組むあいだ持たせる（モジュールの値にしない）。`env`・`theme.ts` の `state` の shortcut はそのまま残す（並べて組むことはこの計画の外）。
- `kumu/viewer` は design を読まない。design の結果は presentations.get の形なので、viewer は変わらない。
- `kumu/compile` はブラウザーに入る。design の API は `#host` と `read.ts` だけを使う。
- エラーは `OdError` で、日本語にする。利用者の `expand` が `OdError` でない例外を投げたら、design の名前・部品の種類・部品の場所を付けて包む。書き換えた後の部品で止まったときの場所は、「expand の決まり」の「場所」のとおり、元の部品の場所に直してから出す。`compile-deck.ts` の `sourceOf` が、元の JSON にない場所をたどれたところまでで切ることには頼らない（生まれた部品の場所が元の JSON の別の値と同じ形になりうるため）。
- 利用者の design は、利用者自身のコードとして信頼する。ただし、design の新しい部品の JSON は design の schema で、書き換えた後の部品は今の schema で確かめる。

## 段階（1 段階 1 PR。Issue を立ててから進める）

### 1. 書き換えの段と design の型

- `Design` の型、`defineDesign`、`extends`、`quiet`、`elements` の `expand` を足す。`default` のプリセットは `expand` を持たない。
- `spec/files.ts` で、`fromRoleColors` の前に書き換えの段を通す（上の「expand の決まり」のとおり）。
- deck-design の決まりを引く警告（`spec/page.ts:1038` の slides-visual-018、`:1118` の slides-visual-024）に決まりの ID を持たせ、`quiet` で止められるようにする。
- `LoadOpts.design`・`CompileOptions.design` を足す。`template.ts` の `makeDeck` は JSON を読まないので、design を受け取らない。
- テスト用の design で、次を確かめる。ページの SVG と要求を `fixtures/` に固定する。
  - 既定を四角にする（box・text・tag・card の `shape` を埋める）。
  - 高さが変わる既定を変える（text の `fontSize` を 18 pt にする）。書き換えた部品の下の部品が重ならないこと、外枠が書き換えた後の字の大きさで決まること。
  - 新しい部品（箱と文字を組み合わせたもの）を足し、まっすぐ・辺を書いた（`"a.bottom"`）・折れ線（`route: "bent"`）・U 字の矢印でつなぐ。`id` の 3 つの場合を見る: 頂上に移したとき（`callout`）、frame の中の子に `id: e.id` を書いたとき（`note`。頂上の frame に同じ `id` が付かず、重複で止まらないこと）、木の中に 2 つ書いたとき（止まること）。つながる部品に `id` がないときは、まっすぐの矢印だけが引けること。
  - 位置と大きさ: 新しい部品を frame の中に `x`・`y` で置いたとき、row の中で `w` を書いたとき、stack の中で `h` を書いたときに、書き換えた後の部品が同じ位置と大きさになること。頂上に書いた値が勝つこと。
  - 場所: 元の部品にも `items` がある新しい部品で、生まれた部品の木の先頭に見出しを足し、生まれた部品の誤りと警告の `path`・`where`・文の中の場所、viewer の `odPath` が、元の部品を指すこと（元の部品の `items[0]` を指さないこと）。
  - 同じ種類を返す `expand`、継いだ design の `expand`、書き換えが回り続けないこと。
- 今の部品だけで組むので、Google での確認は 1 度だけ行う（[live-check.md](live-check.md)）。
- 合格: `bun test`、`bunx tsc --noEmit -p .`、`bun run test:node`（公開の入口に `defineDesign` と型を足すため）。`default` の出力は「守ること」のとおり変わらない。
- 出すプリセットは、当面 `default` だけにする。2 つ目は、使う人が出てから足す。

### 2. 新しい部品と schema

- design の部品の schema を `specCheck` に通す。`specSchema(design)`・`specBrief(design)` に design の部品と、既存の部品に足したキーを入れる。`default` では `fixtures/slides/schema.json` と `fixtures/spec/misc.json` の `brief` は変わらない。
- 色のキーは `spec/colors.ts` の `COLOR_KEYS` と同じ規則で、役割の名前を読む。
- lint: json/spec は design の schema で確かめる。layout・google の lint は presentation を見るので、design によらない。
- 合格: `bun test`、`bunx tsc --noEmit -p .`、`bun run test:node`。

### 3. 選ぶ口と、Google に残す名前

- CLI の `--design`。
- `kumu_design` の比較と書き込み（上の「Google のデッキに design の名前を残す」）。テストは、名前が同じ、違う（`--force` なし・あり・ページを選んだとき）、キーがない、組み替え中の印が残ったときを見る。
- 合格: `bun test`、`bunx tsc --noEmit -p .`、`bun run test:node`（CLI を変えるため）。Google で、design を変える組み直しを 1 度確かめる。

### 4. 文書

- `docs/designs.md`: design の書き方、`expand` の決まり、`ctx`、`quiet` に書ける決まりの ID、できないこと。
- [new-element.md](new-element.md) の最初に「design の部品で足せるか」の分岐を足す。
- README・`skills/kumu-slides` の案内。`Design` と `expand` の決まりは公開の API になるので、0.x の間は試験的と明記し、変えたらリリースノートに書く。

## この計画の外

- design から Slides の要求や SVG を直接書くこと。共通の層が知らない要求は `local.ts` が捨てるので、SVG と Google がずれる。新しい描き方は new-element.md の手順で足す。
- 置く幅によって組み方を変える部品。書き換えはレイアウトの前に行うので、`expand` は置く幅を知らない。要る例が出たら、`measure` と `place` の対を書く口を足す。そのときは、次の決まりにする。
  - 2 つは必ず対で書く。片方だけなら `defineDesign` が止める。
  - 既定を埋める処理（`expand`）は、2 つの前に共通で通す。
  - 2 つが同じ高さを返すことをテストで確かめる。
- 自動レイアウトの差し替え。
- 並べて組むこと（`compile()` の guard はそのまま）。
- design から lint の規則を足すこと（`ctx.warn` は今の json/build の警告として出す）。
- 値だけの design を JSON のファイルで渡すこと（`--design x.json`）。要る人が出てから足す。
- kumu-docs の拡張。

## 決めたこと（2026-12-06）

### 1. `deck.json` には design を書かない

組む外側（CLI と API）でだけ指定する。デッキを開いただけで任意のコードが動くことがなく、rendering.md の「デッキに `design` の ID は足さず、schema も変えない」も変えなくてよい。

### 2. 組んだ design の名前を Google のデッキに残す

上の「Google のデッキに design の名前を残す」のとおり。

### 3. テーマと design の境目（推奨）

推奨: テーマは今のまま「見た目の値」だけを持ち、新しいキーを足さない。解釈の既定は design が持ち、書いていない JSON のキーを `expand` で埋めて変える。既定のための表（`defaults` など）は作らない。

| 置き場所 | 持つもの |
|---|---|
| テーマ（値） | 配色、書体、角丸の半径（`cornerRadius`）、版面とフッター、表紙・扉のパターン |
| design（コード） | 書いていないキーをどう埋めるか（塗りの箱の形など）、部品の組み方、新しい部品、当てはまらない警告を止めること |

理由:

- 変えられる既定が、JSON で書けることと一致する。既定のための第 2 の書き方を作らないので、公開の API が JSON の schema より増えない。
- テーマは、テンプレートの目印（`THEME_MARK`）とほかの人のデッキ（`themeFrom`）から、デッキに付いてくる。解釈をテーマに入れると、ほかの人のデッキを組み直しただけで組み方が変わる。design は外側で指定し、名前は `kumu_design` に残すので、組み方が黙って変わらない。

懸念:

- 既定を 1 つ変えるだけでも、コード（JS のモジュール）を書くことになる。CLI だけを使う人には重い。要る人が出たら、値だけの design を JSON のファイルで渡す口（この計画の外）を足す。
- JSON に形のキーがない部品（`code` の地、結論の帯）は、design で四角にできない。四角を既定にした design でも、それらは角丸のまま残る。そろえるなら、JSON にキーを足すか、テーマの `cornerRadius` で丸みを変える。
- テーマの値と design の解釈の組み合わせを、すべては確かめられない。例えば、`cornerRadius` を大きくしたテーマと四角を既定にした design の組み合わせは、見本で確かめていない。角丸の丸みが文字にかかる警告など、値を見る警告は design によらず出るので、それに頼る。
- 入れ子の値（card の items、list の items、表のセル）の既定は、外側の部品の `expand` で中を書き換えることになり、書き方が長くなる。よく使う形が分かったら、手助けの関数を足す。
- 組み込みの解釈は、default の決まりの警告を出す（四角にした design で、slides-visual-018 の「塗りの箱を四角にした」）。`quiet` に決まりの ID を書いて止める。止められる警告は、決まりの ID を持つものだけにする。
- 半径をテーマに残すので、半径を部品ごとに変える design は書けない。角丸の半径をデッキ内で一定にする今の決まり（テーマの `cornerRadius`）を守るためで、意図した限りとする。

### 4. `ctx` に出す範囲（推奨）

推奨: `expand` の `ctx` には、テーマの値を読むこと（半径・配色・版面）と `warn(msg)` だけを出す。部品を置く・測る関数も、`Deck` のメソッドも出さない。部品は、返す JSON に書く。

理由:

- 公開の API が、すでに固めている JSON の schema（`fixtures/slides/schema.json`）と同じになる。新しく覚えることが少なく、書き方の説明（`specBrief`）もそのまま使える。
- `Deck` のメソッドの引数は中の名前（`head_size`・`edge_color`・`pad`・`kind: "ROUND_RECTANGLE"` など、Python から写した名前）で、公開すると直しにくくなる。
- 測ることも置くことも共通の側が、書き換えた後の同じ JSON で行うので、高さの見積もりと置く位置がずれない。矢印のつなぎ先も、今の部品の決まりで決まる。

懸念:

- JSON に書けない置き方（`raw` でしか書けない `Deck` の引数など）は、design でもできない。要る例が出たら、`Deck` の部品を JSON と同じキーの名前に直してから出す。
- 置く幅によって組み方を変えられない（この計画の外の `measure` と `place` の対）。

## レビューで直したこと（2026-12-06）

| 指摘 | 直したこと |
|---|---|
| 部品を包む形は置くときだけに効き、`measure` が先に測った高さとずれる（18 pt にすると重なる） | design を、レイアウトの前に JSON を書き換える段にした。測るのも置くのも、書き換えた後の同じ部品を見る。高さが変わる既定のテストを段階 1 に足した |
| `--force` とページの指定を合わせると、2 つの design のページが混ざったデッキが新しい名前で記録される | design を変える組み直しは全ページを対象にし、ページの指定と合わせたら止める。キーのないデッキも `default` として同じに扱う。名前を書くとき（組み替え中の印と、`record` と同じ PATCH）と、途中で止まったときの扱いを書いた |
| 新しい部品の `id` を登録するだけでは、矢印のつなぎ先が決まらない | 新しい部品は今の部品に書き換わるので、つなぎ先は今の決まりで決まる。どこにつなぐかは、つなぐ部品に `id` を書いて選ぶ。まっすぐ・辺を書いた・折れ線・U 字の矢印のテストを段階 1 に足した |
| `Deck` の既定を外すと、JSON を通らない呼び出し（`code`・`card`・結論の帯・テンプレートの見本）の角丸が変わる | `Deck` の既定は変えないことにした（design は JSON の `shape` で形を決める）。`fixtures/template` を、出力が変わらないことを確かめる対象に足した |
| 例の `fill: "RED"` は JSON の色の名前でない | `"ACCENT"` に直した |
| 公開の API を足す段階に `bun run test:node` がない | 段階 1〜3 の合格の条件に足した |

2 回目のレビュー（`expand` の形に変えた後）:

| 指摘 | 直したこと |
|---|---|
| 子に `id: e.id` を書くと、頂上の frame にも同じ `id` が付き、重複で止まる | 元の `id` が木のどこにもないときだけ頂上に移す。ちょうど 1 つならそのまま、2 つ以上なら止める。3 つの場合のテストを段階 1 に足した |
| 新しい部品の `x`・`y`・`w`・`h` を引き継ぐ決まりがなく、frame の中で位置が消えて止まる | 頂上に書いていないものを元の部品から移し、頂上に書いたものが勝つ決まりにした。新しい部品の schema に共通の側が足す。例を直し、frame・row・stack の中のテストを足した |
| `sourceOf` がたどれたところまで切るだけでは、生まれた部品の `items[0].text` が元の `items[0].text` を指す | 生まれた部品に元の JSON と重ならない中の場所を振り、元の部品の場所への対応を持つ。利用者に見せる場所はすべて元の部品に直す。元にも `items` がある場合のテストを足した |

## 実装の記録（2026-12-06）

段階 1〜4 を 1 つの変更で入れた（Issue は立てていない）。計画から変えたこと、決めたこと:

- 置き場所: `packages/slides/src/design.ts`（型、`defineDesign`、`resolveDesign`、書き換えの `expandBody`、場所を戻す `Origins`）。書き換えは `spec/files.ts` の `specFiles` が、`fromRoleColors` の前に呼ぶ（`specDeck` が渡す `prepare`）。`SpecPage`・`Deck` から下は変えていない。
- プリセットの置き場所: `default` は何も書き換えないので、`src/designs/` は作らず `design.ts` の `PRESETS` に置いた。2 つ目を足すときに `src/designs/<名前>.ts` を作る。
- schema の書き方: `{ required: {キー: 型}, optional: {キー: 型} }`。型は slides/v1 の型の名前（`SPEC_TYPES`）か、選ぶ値の並び。`c` は役割の名前で確かめる。今の部品には `optional` だけを書ける（今の JSON が書けなくならないように）。
- 場所の戻し方: 書き換えた木の中の場所（`SpecPage` が数える場所）→ 元の場所の対応を持ち、文の中の場所を置き換える。生まれた部品は `元の場所（<種類> を書き換えた部品の <中の場所>）` と書く（`compile-deck.ts` の `sourceOf` が元の部品の JSON Pointer に読める形）。利用者の部品は、動いていても元の場所に戻す。対応を当てるのは、組むときの警告・エラー、`specIndex`・`specEsc`（lint の場所）、図形の ID に結ぶ場所（`specLocs` → viewer の `odPath`）。解いた形（`resolved` の `loc`）は中の場所のまま。
- quiet: 止められるのは `slides-visual-018`・`slides-visual-024` の 2 つ（`QUIET_RULES`）。足すときは `spec/page.ts` の警告を `this.quiet` で囲み、`QUIET_RULES` に並べる。
- 組み替え中の印は `!<組み替え先の名前>`（design の名前は英数字で始まるので、どの名前とも一致しない）。印は最初の batchUpdate の直前に書き、名前は最後のリビジョンの記録と同じ PATCH で書く。テーマをマスターに書いた直後の記録では、名前を書かない。
- 前の design を読むのに、build ごとに Drive の GET が 1 回増える（`--force` でも比べるため、guard とは別に読む）。
- `kumu schema` と `kumu schema --brief` は `--design` の部品と足したキーを載せる。design がなければ今と同じ出力。
