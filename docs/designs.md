# 組み方を足す（design）

design は、JSON の部品を、組む前に今の JSON の部品へ書き換える関数の集まり。既定の形を変える（塗りの箱を四角にする）、会社の部品を足す（注意書きの箱）、といったことを、このリポジトリに push せずに、呼ぶ側でその場で決められる。

書き換えた後は、今の部品とまったく同じ道を通る。自動レイアウト（高さの見積もり、行・列の幅、矢印の経路）、Google Slides と手元の SVG の一致、lint は、design によらず同じに働く。設計の経緯は [plan-extensible-design.md](plan-extensible-design.md)。AI エージェントに design を書かせるときは、利用者向けのスキル [skills/kumu-slides-design](../skills/kumu-slides-design/SKILL.md) を入れる。

## はじめる

```ts
import { compileDeck, defineDesign } from "@mats16/kumu/compile";

const acme = defineDesign({
  name: "acme",
  quiet: ["slides-visual-018"], // 四角にするので、「塗りの箱は角丸」の警告を止める
  elements: {
    // 既存の部品: 書いていないキーを埋めて、既定を変える
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    // 新しい部品: 今の部品で組む
    callout: {
      schema: { required: { text: "md" }, optional: { tone: ["info", "warn"] } },
      expand: (e) => ({ type: "text", text: e.text, fill: e.tone === "warn" ? "ACCENT_SOFT" : "PANEL" }),
    },
  },
});

const c = await compileDeck(deckJson, { copyright: "© …", design: acme });
```

ページの JSON には、新しい部品をそのまま書く。

```json
{ "type": "callout", "id": "risk", "text": "**期限**は 3 月末", "tone": "warn" }
```

`loadDeck`（`@mats16/kumu`）も同じ `design` を受け取る。書かなければ `default`（今までと同じ組み方）。

### CLI

```sh
kumu render deck.json --copyright … --design ./acme.ts --out render
kumu build <Google Slides の URL> deck.json --copyright … --design ./acme.ts
kumu schema --brief --design ./acme.ts   # design の部品と足したキーも載せた早見表
```

`--design` には、プリセットの名前（今は `default` だけ）か、design を `export default`（または `export const design`）したモジュールのパスを渡す。型付きの `.ts` を、組まずにそのまま渡せる（Node 24 は型を消して読み、Bun はそのまま読む）。`.mjs`・`.js` も読める。

```ts
// acme.ts。npm i -D @mats16/kumu で入れると、エディターが e の型と書けるキーを補う
import { defineDesign } from "@mats16/kumu/compile";

export default defineDesign({
  name: "acme",
  elements: { box: { expand: (e) => ({ shape: "rectangle", ...e }) } },
});
```

- kumu を入れていないフォルダ（`npx @mats16/kumu` だけで使う）なら、型だけを import する。型の import は読むときに消えるので、入れなくても動く: `import type { Design } from "@mats16/kumu/compile";` と `export default { … } satisfies Design;`。
- Node は型を消すだけで読むので、`enum`・`namespace`・コンストラクターの引数のプロパティは書けない（選ぶ値は `"info" | "warn"` の型か `as const` にする）。ほかのファイルを import するときは、`./parts.ts` と拡張子まで書く。
- 書けないものを書いたとき、`@mats16/kumu` が見えないときは、`--design` がその理由と直し方を出す。
- `defineDesign` を使っても、ただのオブジェクトを書いてもよい（どちらも読むときに確かめる）。

`deck.json` には design を書けない。組む外側（CLI・API）でだけ選ぶ。デッキを開いただけで任意のコードが動かないようにするため。

## expand の決まり

- 受け取るのも返すのも、JSON に書く形の部品。色は役割の名前（`ACCENT`・`PANEL`）、キーは camelCase。返した部品は、今の schema（`kumu schema`）で確かめる。
- 同じ部品には同じ結果を返す（純粋な関数にする）。1 つの部品につき 1 度だけ呼ばれ、高さを測るのも置くのも、書き換えた後の同じ部品を見る。字を大きくするような、高さの変わる既定も安全に変えられる。
- 返した部品の木は、もう一度 design を通す（中に置いた `text` にも、この design の `text` の既定がかかる）。ただし、同じ部品から始めた書き換えの中では、同じ種類の expand は 1 度しか使わない。同じ種類を返すと、継いだ design の expand、最後は組み込みの部品が受け取る（上の `box` は、組み込みの box として組まれる）。そのため、書き換えが回り続けることはない。
- `x`・`y`・`w`・`h`: 返した木の頂上に書いていなければ、元の部品から移す。頂上に書いた値が勝つ。frame の中の `x`・`y`、row の中の `w`、stack の中の `h` は、書き換えても同じに働く。
- `id`: 元の `id` が返した木のどこにもなければ、頂上へ移す。この場合は頂上に別の `id` を書いても、元の `id` が優先される。元の `id` が木の中に 1 つあれば、そのまま使う。
- 矢印のつなぎ先: `id` を持つ部品が、今の決まりでつながるか（card・box・tag・stat と、塗りか枠線のある text）で決まる。組み合わせた部品で、どこにつなぐかを選ぶなら、その部品に `id: e.id` を書く（頂上には付かない）。木の中に 2 つ書くと止める。決まった `id`（`"head"` など）を書くと、同じ部品を 2 つ置いたときに重複で止まるので、`id` は `e.id` から作る。
- 書き換えるのは、ページの `body`、`areas` の中、row・grid・stack・frame の `items` の部品。card・list の `items` や表のセルは、その部品の値なので、外側の部品の expand で書き換える。

```ts
// 箱と文字を重ね、矢印は箱につなぐ。frame は h が要るので、書いていなければ 1 in にする
note: {
  schema: { required: { text: "md" } },
  expand: (e) => ({ type: "frame", h: e.h ?? 1, items: [
    { type: "box", id: e.id, x: 0, y: 0, w: 4, h: 1, fill: "PANEL" },
    { type: "icon", icon: "tabler:info-circle", x: 0.2, y: 0.3, size: 0.4 },
    { type: "text", x: 0.8, y: 0.2, w: 3, h: 0.6, text: e.text },
  ] }),
},
```

## schema

新しい部品は `schema` を書く（`required` は要るキー、`optional` は書けるキー）。`id`・`x`・`y`・`w`・`h` は共通の側が足す。`raw` は書けない。今の部品に `schema.optional` を書くと、その部品にキーを足せる。足したキーは型を確かめてから expand に渡し、expand の中で使い切る（書き換えた後に残れば止める）。

型は slides/v1 の型の名前か、選ぶ値の並び（`["info", "warn"]`）。よく使うもの:

| 型 | 値 |
|---|---|
| `s` | 文字列 |
| `md` | 記法つきの文字列（`**太字**` など） |
| `n`・`p`・`f` | 0 以上の数・0 より大きい数・負も書ける数 |
| `i`・`pi` | 整数・1 以上の整数 |
| `b` | true か false |
| `c` | 色の役割の名前（`ACCENT` など） |
| `kids` | 1 つ以上の部品の並び（中の部品も書き換える。下の例） |
| `strs` | 文字列の並び |

全部の型の名前と説明は `packages/slides/src/spec/schema.ts` の `SPEC_TYPES`。design の部品は `kumu schema --design …`（JSON Schema）と `kumu schema --brief --design …`（早見表）に載る。エディターの補完も、AI に渡す書き方の説明も、そのまま使える。

```ts
// 見出しを足して、利用者が書いた items を並べる。items の中の部品も、この design で書き換える
panel: {
  schema: { required: { title: "s", items: "kids" } },
  expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: 14, bold: true }, ...e.items] }),
},
```

## ctx

expand の 2 つ目の引数。

| 名前 | 中身 |
|---|---|
| `ctx.loc` | 書き換える部品の、元の JSON の場所（`spec[0].body[1]`、`p3.json.body[0]`） |
| `ctx.theme.cornerRadius` | 角丸の半径（in。テーマの `cornerRadius`） |
| `ctx.theme.colors` | 色の役割の名前 → 6 桁の色（# なし。テーマの値） |
| `ctx.warn(msg)` | 組むときの警告（json/build）に、部品の場所を付けて出す |

部品を置く・測る関数は渡さない。部品は返す JSON に書く。

## extends と quiet

- `extends` は、継ぐ design（プリセットの名前か design）。書かなければ `default`。継いだ design が schema を書いた新しい部品は、包むだけなら schema を書かなくてよい。新しい部品の schema を子で書くと、全体を置き換える。今の部品に足す `optional` は継いだものと合わせ、同じキーの型は子が勝つ。
- `quiet` は、この design では当てはまらない組み込みの決まりの警告を止める。書けるのは `QUIET_RULES`（`slides-visual-018`: 塗りの箱を四角にした、`slides-visual-024`: 同じ形の stack の段がそろわない）。ほかの警告と lint の指摘は止めない。

## 誤りの場所

警告・エラー・lint の指摘・viewer の `odPath` は、元の JSON の場所を指す。design が生んだ部品で止まったときは、それを生んだ元の部品の場所を指し、文には生んだ部品の中の場所を添える。

```
spec[0].body[0]（panel を書き換えた部品の items[0]）（text）.fontSize: -1 は書けない（0 より大きい数）
```

利用者が書いた部品は、書き換えで並びの位置が変わっても、元の場所（`/body/0/items/0`）を指す。expand が投げた例外は、design の名前と部品の場所を付けて止める。

## Google のデッキに残す名前

`build` は、組んだ design の `name` を Drive の appProperties の `dslides_design` に残す（キーのないデッキは `default` で組んだもの）。

- 前と違う design で組むと止める。design を変えると全ページを組み直し、コメントは付け先を失うため。組むなら `--force` を付け、ページのファイルを渡さずに全ページを組む（ページを選ぶと、前の design のページが残って混ざる）。
- `plan` は、design が変わるとき `design: {from, to}` と全ページを組み直す計画を出す。ページを選んでいれば、全ページを組む必要があることを `screen` に出す。
- design を変える組み直しの途中で止まると、`dslides_design` は「!<組み替え先>」の印のまま残る。`--force` で全ページを組み直すまで、どの design でも止まる。
- 名前だけを残すので、同じ名前のまま design の中身を変えても止まらない（変わったページは、今までどおり組み直す）。中身を大きく変えたら、名前を変える。

## できないこと

- JSON に書けないこと（`code` の地や結論の帯の形、`raw` でしか書けない値）。JSON にキーを足すなら、このリポジトリで [new-element.md](new-element.md) の手順で足す。
- Slides の要求や SVG を直接書くこと、今まで使っていない Slides の属性。
- 置く幅によって組み方を変えること（expand はレイアウトの前に動くので、幅を知らない）。
- 自動レイアウトの差し替え。

`Design`・`expand` の決まり・`ctx` は、0.x の間は試験的な公開の API。変えたらリリースノートに書く。
