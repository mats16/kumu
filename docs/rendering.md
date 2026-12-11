# 行の決定と描画データを共通にする（#6）

手元の描画（CLI の画像・ブラウザー・`index.html`）は、どれも同じ行・ベースライン・書体で描く。行は `@kumu/core/scene` の `layoutParagraphs`・`resolveTextLayout` が決め、描画は `packages/slides-render/src/scene-svg.ts` にそろえる。保存した Google のデッキも `google/decode.ts` の `fromGooglePresentation` で SceneDeck に変換して同じ経路で描く。lint は同じ `toTextParagraphs` で段落に変換し、`layoutParagraphs` で行を決める。書体の省略時は、どちらも `deckFont(p)` のデッキの書体を使う。字幅の出どころだけが経路で違う。CLI は書体のファイル、ブラウザーは読み込んだ Web フォントを測る（下の「ブラウザーの字幅と書体」）。

## 構成

```
spec/ → layout（SceneBuilder）→ SceneDeck<"estimated">  →  resolveTextLayout（@kumu/core/scene）→ SceneDeck<"resolved">  →  scene-svg.ts（SVG）
                                                                                                                       └→  google/encode.ts（Google への要求）
```

- layout: JSON のページを配置し、`SceneDeck`（pt の座標、ページ・要素ごとの `origin`）を作る。要素の位置・大きさ、和文の文節で入れる改行（`\v`）、矢印の札の置き場所などはここで決まり、Google と手元の両方が同じ値を使う。文字の枠の大きさは Google が持つ値（3,000,000 EMU の正方形の縮尺を小数 4 けたに丸めた値）にする（`googleSize`）。行を決める幅を Google とそろえるため。別の出力先を追加するときも、この丸めが配置を制約することに注意する。
- Google decode: presentations.get の文字・色・背景・要素を SceneDeck に変換する（`google/decode.ts`）。単位と行列は `geometry.ts` にまとめる。
- resolveTextLayout: 文字から、行・ベースライン・字ごとの書体と幅を決める。変えてよいのは表の行の高さだけ。
- encoder: 確定した行を SVG に書く（`scene-svg.ts`）か、Google への要求にする（`google/encode.ts`。行の切れ目に `\v` を入れる）。CLI は resvg で画像にし、ブラウザー（`createRenderer`・`index.html`）は同じ SVG を描く。

`compileToSceneDetailed` は Scene と論理 ID のメタ情報を返す。Google 側の `BuiltDeck` はエンコード結果とそのメタ情報から作り、元の ID を書き換えない。`html`・`serve` は `prepareDeck` → 書体取得 → `resolveTextLayout` の順に進み、一度だけ確定した行を HTML と lint 用の Google エンコードで共有する。`loadDeck`・`breakLines` は、従来どおり呼び出し側が行の切れ目を要求へ入れるか決める（`compare` は入れない）。

決めたこと:

- 行は手元（scene）が決め、CLI はその切れ目に改行（`\v`）を入れて Google に渡す（下の「Google に改行を渡す」。2026-12-05 から）。Google の折り返しを予測するのはやめた（予測の模型は、`fixtures/fit` の 396 枠で 8 枠より減らせなかった）。
- デザインの選び方は今のテーマの選び方（`deck.json` の `theme`、テンプレートの目印）のまま。デッキに `design` の ID は足さず、schema も変えない。scene は内部の型で、JSON に書かない。デザインを足すときは、design の層が presentations.get の形を作れば、形式ごとの描画は書かなくてよい。

## 書体

- CLI の字幅・ascent・descent は渡した書体のファイル（`fetchFonts` が取る Google Fonts の TTF）から読む（`@kumu/core/font` の `readFont`。cmap の format 4・12、hmtx、hhea）。Noto Sans JP は upem 1000、ascent 1160、descent 288。書体のファイルがないとき（組む段階の見積もり）の字幅は `@kumu/core/fonts.gen.ts` の表で、テーマの `font`・`mono` に書ける書体ごとに、ファイルの値を 2 桁（等幅は 3 桁）に丸めたもの（`packages/slides-render/tools/gen_fonts.ts` が作る）。
- 書体（書体の名前と太さ）がなければ止める（`checkFonts`。ブラウザーでは「書体がない」の印）。代わりの書体では描かない。
- 字がその書体になければ、渡したほかの書体で字を持つものを名指しして描く（例: Cascadia Mono の中の和文は Noto Sans JP）。同じ太さを優先し、なければ選んだ書体の太さで計測・描画する。resvg・ブラウザーが勝手に選ぶ書体に任せない。どの書体にもない字（絵文字など）は警告を出す。
- ブラウザーは書体のファイルを読まない。字幅は読み込んだ Web フォントを測り、ascent・descent は `fonts.gen.ts` の `FONT_VERTICAL`（テーマに書ける書体ごとの 2 つの値）から取る（下の「ブラウザーの字幅と書体」）。DOM がないとき（Node・Web Worker の `createRenderer()`）は、字幅の見積もりで行を決める（下書き）。

## 行の高さとベースライン

行の高さは字の大きさ × 1.2 × 行間。ベースラインは、書体の ascent・descent の箱を字の大きさ × 1.2 に縮めて置き、字の大きさの 2% 上げた位置（Noto Sans JP では行の上から字の大きさの 0.94 倍）。`fixtures/compare` の Google の画像と比べて、違う画素がいちばん少ない値を選んだ（medium の 39 ページの合計）。

行間が 100% より大きいとき、増えた分は行の下に足す（ベースラインは行間によらない）。前は上下に半分ずつ配っていて、行間 125% の 11 pt の段落で字が 1.7〜2.1 pt 下にずれていた。large の 41 ページで比べて決めた（[compare.md](compare.md) の「どの大きさで合わせるか」。2% の値も large で振り直し、0.01〜0.04 の中で 0.02 がいちばん差が少なかった）。下の表は、行間の配り方を変える前に medium で測った値。

| 行の高さ / ベースライン（行の上から） | 0.90 | 0.94 | 0.98 |
|---|---|---|---|
| 1.15 | 0.817 | 0.799 | 0.836 |
| 1.20 | 0.821 | **0.799** | 0.831（今までの値） |
| 1.25 | 0.831 | 0.812 | 0.838 |
| 1.30 | 0.844 | 0.826 | 0.849 |

### 実 Google での再校正（2026-12-08）

現在の `new` で 5 見本・69 ページを作り直し、large（1600×900）の画像に対して、ベースラインを上げる割合だけを変更した。各候補で全見本を測り、Google への要求・字幅・行高・比較の許容値は変えていない。候補ごとに `layoutParagraphs` の補正値を一時変更して別プロセスで測ったため、表・生成フッターも同じ候補を通っている。

| 上げる割合 | 全 69 ページの画素差の平均 | 現行値より悪化したページ | `moved` の枠 |
|---|---|---|---|
| 1.0% | 0.343% | 60 | 122 |
| 1.5% | 0.326% | 54 | 151 |
| **2.0%（現行値）** | **0.313%** | **0** | 128 |
| 2.5% | 0.335% | 58 | 140 |
| 3.0% | 0.335% | 55 | 207 |

画素差が最小の 2% を維持する。`moved` の数だけなら 1% が少ないが、字の位置の指摘は 0.5 pt のしきい値をまたぐと増減するため、それだけでは選ばない。試行後にソースを元へ戻し、`@kumu/core/scene` に最終差分がないことを確認した。small・medium を含む最終測定と、既存の期待値・控えの corpus で回帰を確認した。値・見本別の差・残る限りは [compare.md](compare.md#統合後の実-google-との再校正2026-12-08)、実 API テストは [live-check.md](live-check.md) にある。

## 字の左右の余白（2026-12-03、large の画像で測った）

文字の枠と表のセルの字の左右の余白は、API の値の 7.2 pt（0.1 in）でなく 6.79 pt にする（`@kumu/core/scene` の `TEXT_X`）。上下の余白は 7.2 pt のまま。

- 測り方: 字の行ごとに、Google の画像と手元の画像を 0.05 画素刻みでずらし、差の二乗の和がいちばん小さいずれを取った（parity の 509 行）。large の画素で、左ぞろえの字は手元が +0.67、中央ぞろえは −0.18、右ぞろえは −0.95 ずれていた。字の大きさ（9〜88 pt）と表のセルかどうかによらない。中央を挟んで左右が対称なので、左右の余白が片側 0.4〜0.5 pt 違う（中央の −0.18 と、図形の縁の −0.3 前後は、Google の画像全体の位置のずれ。字の側では直さない）。
- 振った値（6 つの見本の large の合計）: 7.2 は 27.67%、7.0 は 26.85%、6.9 は 24.83%、6.85 は 23.72%、6.82 は 23.18%、6.8 は 23.09%、**6.79 は 23.05%**、6.78 は 23.07%、6.77 は 23.25%、6.75 は 23.62%、6.7 は 24.87%、6.6 は 27.01%、6.5 は 27.99%。
- 行に収めるかは、この余白で引いた幅で決める（下の「禁則・kern・行に収める余裕」）。
- small・medium: medium は 71 ページが減り、増えたページはない。small は 29 ページが 0.14% 以内で増えた。small の Google の画像は 1 画素が 2.4 pt で、ずらして合う位置を測ると、7.2 でも 6.79 でも 0 だった（字を画素にそろえて縮めている見込み）。合わせ込みは large で決める。

## 表・箇条書き・円柱（large の画像で測った）

- 表の行: Google は描くときに行を字に合わせて伸ばす（API の `rowHeight`・`minRowHeight` は伸ばす前の値）。行の高さは、最小の高さと「字の行の高さ + 14.4 pt」の大きい方（セルの上下の余白が 7.2 pt ずつ）。字のないセルも 14 pt の 1 行として数える。10・11・12 pt の行と空のセルの行で、Google の行の高さ（26.4・27.6・28.8・31.2 pt）と同じ。左右の余白は、文字の枠と同じ値（下の「字の左右の余白」）。
- 表のセルの字の高さ: Google は、セルの最後の行の行間で増えた分（字の大きさ × 1.2 × (行間 − 1)）を数えない。行の高さにも、上下の寄せ（中央・下）にも数えない（`@kumu/core/scene` の `layoutParagraphs` の `cell`）。文字の枠では数える。2026-12-04、`compare --text` の行の比較で、11 pt・行間 120% の箇条書き 2 行のセルの行が手元だけ 2.64 pt 高く、その下の行の字が 2.5〜2.9 pt 下にずれていた（parity p10・samples p10）。large で振った値（6 つの見本の合計。除く量を増分の何倍にするか）: 0 は 23.05%、0.5 は 22.36%（行の高さだけ）、0.75 は 22.35%、**1 は 22.34%**、1.25 は 22.35%。文字の枠でも除くと 22.83% に増え、中央ぞろえの段落が 1.5〜3.8 pt 上にずれた。行の高さだけで除くと、中央ぞろえのセルの字が 1.5 pt 上にずれた（parity p10 の箇条書き）。
- 箇条書きの印: Google の黒丸は、直径が字の 0.44 倍、中心が `indentFirstLine` から字の 0.32 倍左、ベースラインから字の 0.3 倍上にある。つまり黒丸の左端が本文の左端に来る（組む側の字下げの意図どおり）。書体の「●」ではなく円で描く。
- 円柱（CAN）: Google はふたを暗くせず、ふたの楕円の線だけを引く。

## spotlight の覆い（2026-12-07、large の画像で測った）

元のページは別に合わせてあるので、覆い（黒・不透明度 0.6 の四角）と覆いの上の文字だけを Google と比べた（gallery の diagram.json を元に、まとめて抜くページと separate のページ）。

- 濃さ: 覆いの下の地（BACKGROUND）とパネル（PANEL）の画素の値は、Google と手元で同じ（101・99・97 と 94・95・92）。元のページとの比から読む不透明度はどちらも 0.598〜0.604。Google は alpha を SVG の `fill-opacity` と同じに重ねる。
- 穴の縁: 1600 px の画像で、Google と手元の差は 0.23 px 以下。穴の辺を 1/12 in の目に乗せているので（`veilRects`）、四角のつなぎ目に明るい線は、どちらにも出ない。
- 覆いの上の文字（18 pt、白）: 白い画素の外接の四角は、Google と手元で 1 px 以内（0.008 in）。行の数も同じ。
- 太字・中央寄せにし、下の部品をよけて下へずらした文字（穴の余白 0.3 in、穴との間 0.5 in）も、外接の四角と左右の中央が 1 px 以内（0.008 in）で、行の数も同じ（2026-12-07、同じ 2 ページ）。
- 直す値はなかった。

## 部品の札（2026-12-09、large）

標準・sharp の各 4 ページを Google と比較し、枠線をまたぐ 10 pt の札・赤地の白字・枠線札・画像の札を確認した。測定できた札の文字位置は 0.5 pt 以内で、枠の輪郭も一致したため、文字の余白・ベースライン・角丸の共通値は変更していない。small・medium も測り、今後の比較用に 3 サイズを保存した。数値と測定できない暗幕の下の枠は [compare.md](compare.md#部品の札の実-google-確認2026-12-09) に記録した。

## 3 つの経路の行

- CLI とブラウザー: 同じ scene で、同じ書体を測る。`index.html` は字幅を埋め込まず、埋め込んだ WOFF2 をブラウザーが測る。CLI は `index.html` に、行の切れ目に `\v` を入れた presentation を渡すので（下の「Google に改行を渡す」）、ブラウザーは CLI の行で改行し、自分の字幅で収まらないときだけさらに折り返す（`scene.test.ts` が headless Chrome で、parity・samples・corpus 1 の全ページの行が CLI と同じことを見る）。
  - ブラウザーだけで組むとき（`compileDeck`。`\v` なし）は、ブラウザーの判定（余白 0）で行を決めるので、CLI（余白 0.1 pt）と境目の行が 1 語ずれうる（2026-12-05、corpus 1 で 790 行のうち 6 行、fit 1 で 692 行のうち 2 行）。和文に続く英字の kern の組では、Chrome が文字の種類の分かれ目で kern を当てないぶん、もっと離れうる（48 pt の長い行で 1 行 8 pt）。
- Google: CLI が行の切れ目に `\v` を入れて渡すので、Google の行も手元の行になる（下の「Google に改行を渡す」）。parity p19・p20 の行を、`\v` 入りで組んだ Google の画像と目で比べ、`scene.test.ts` が固定する。
- ブラウザーの実際の幅: SVG の行に engine の幅（`data-kumu-w`）を書き、`compare --browser` が Chrome の幅との差がいちばん大きい行を `drift` に出す。parity では 0.04 pt 以下、samples では書式が混ざる 1 行（p3）だけ Chrome が 0.97 pt 狭い（kern を入れる前は、どちらも 0.6〜2.3 pt 狭かった）。
- Chrome は既定で続く約物（「）、」「）。」）を字の半分詰める（`text-spacing-trim`）。Google は詰めないので、ビューアーと compare のページでは詰めを止める。止めないと、約物が続く行で 6 pt ずれた。

## アプリに組み込む（webview・CDN）

アプリが読むのは 2 つの入口。CLI の `index.html` と同じ `createRenderer`・`mountViewer` で描く。

| 入口 | 中身 | 読むとき |
|---|---|---|
| `kumu/viewer` | `mountViewer`・`createRenderer`・`missingFonts`・`assertSceneFormat`、型（`SceneDeck`・`Renderer`・`RenderedPage`・`ResolveImage`・`ResolveIcon`・`Diagnostic`） | 組んだデッキを描く・見せる。組む部品（engine・spec・テーマ）を読まないので軽い（minify して約 54 KB。`kumu/compile` は約 190 KB。2026-12-05） |
| `kumu/compile` | `compileDeck`、型（`CompileResult`・`CompileOptions`・`DeckInput`） | ページの JSON をブラウザーの中で組む |

組んだデッキ（`compileDeck` の `scene`）は JSON にできるので、サーバー（Node の `@mats16/kumu` の `compileDeck`）で組んで渡せば、ブラウザーは `kumu/viewer` だけを読めばよい。

ブラウザー向けのまとめには、Google の認証と API、ファイルの読み書き、画像の wasm（resvg・WebP）、lint、書体のファイルを読む処理（`@kumu/core/font`）を入れない（`browser.test.ts` が見る）。lint を直接実行する入口は CLI にあり、Node の `htmlSlides` は結果を HTML に埋め込む。

画像のない、組んだデッキを見せる形。書体の `<link>` も設定も要らない（書体はライブラリが用意する。下の「ブラウザーの字幅と書体」）。`mountViewer` は親の高さに合わせるので、親に高さを指定する。

```html
<div style="height: 100vh"><div id="deck"></div></div>
<script type="module">
  import { mountViewer } from "https://esm.sh/@mats16/kumu/viewer";
  const scene = await (await fetch("deck.scene.json")).json(); // compileDeck の scene を保存したもの
  mountViewer(document.getElementById("deck"), { deck: scene });
</script>
```

画像がある場合も `viewer` だけでよい。画像を配信し、`scene` 内の画像参照を公開 URL に対応付ける。上の高さを指定した `#deck` に、次のように描く（キーと URL は配信する画像に合わせる）。

```js
import { createRenderer, mountViewer } from "https://esm.sh/@mats16/kumu/viewer";
const scene = await (await fetch("deck.scene.json")).json();
const imageUrls = { "/img/logo.png": "/assets/logo.png" };
const renderer = createRenderer({ resolveImage: (ref) => imageUrls[ref] ?? null });
mountViewer(document.getElementById("deck"), { deck: scene }, { renderer });
```

ブラウザーの中で JSON から組む形:

```html
<div style="height: 100vh"><div id="deck"></div></div>
<script type="module">
  import { compileDeck } from "https://esm.sh/@mats16/kumu/compile";
  import { mountViewer } from "https://esm.sh/@mats16/kumu/viewer";
  const c = await compileDeck(deckJson, { copyright: "© …" });
  mountViewer(document.getElementById("deck"), { deck: c.scene });
</script>
```

画像やファイルを渡すアプリの形:

```ts
import { compileDeck } from "@mats16/kumu/compile";
import { createRenderer, mountViewer } from "@mats16/kumu/viewer";

const files = { "img/logo.png": bytes };  // ページの JSON・手元の画像・テーマ・テンプレート・asset。ホストのファイルは読まない
const c = await compileDeck(deckJson, { copyright: "© …", themeName: "navy", files });
const renderer = createRenderer({ resolveImage: (ref) => (ref.startsWith("/") ? `app-asset://${ref}` : null) });
const viewer = mountViewer(root, { deck: c.scene!, diagnostics: c.diagnostics }, { renderer, onDiagnostics: (page, ds) => … });
// JSON を直したら組み直して渡す。中身の変わらないページは描き直さない。増えた字の書体も取る
const next = await compileDeck(edited, { … });
if (next.scene) viewer.update({ deck: next.scene, diagnostics: next.diagnostics });
```

- `compileDeck` は組めない JSON で例外を投げず、`scene: null` と `json/spec` の指摘を返す。組むときの警告は `json/build`。どちらも元の JSON の場所（`path` は JSON Pointer、`file` はページを読んだパス。仮想ファイルは正規化したキー、ディスクは読込時の絶対パス）を持つ。
- ブラウザーでは `files` に渡したものしか読まない（相対のパスは `/` から解く）。組む部品は `VirtualFS` を受け取り、`node:` を読まない（ブラウザーの `compileDeck` の既定は空の `memoryFs`、Node の入口は `nodeFs`）。
- ID はページごとに振り直す（3 ページ目は `p3`、その要素は `p3_1`…）。ほかのページを直しても ID と SVG は変わらず、`createRenderer` は同じ中身のページを描き直さずに前の結果を返す。`viewer.update` は、見ているページの SVG が同じなら差し替えない。ただし renderer のキャッシュのキーは画像の中身を含まないので、`renderer` を渡さないときは、入力の `images` が替われば描く部品を作り直す（同じ参照のまま中身だけが替わっても古い SVG を返さない）。
- アイコンは `IconNode`（Iconify の名前と色）のまま渡し、`resolveIcon` を先に呼ぶ。Google 向けの PNG URL（wsrv.nl を通した Iconify。`icons.ts` の `iconify`）は、`resolveIcon` が null を返したときに `resolveImage` へ渡すだけ。アプリ側の使い方は [frontend.md](../skills/kumu-slides/references/frontend.md#images) を参照。
- SVG のページと要素は `data-kumu-id` と `data-kumu-path`（`origin` の JSON Pointer）を持ち、ファイルから読んだページは `data-kumu-file` も持つ。手元の画像の参照は `@IMG<番号>` でなくそのパスなので、`resolveImage` はパスから独自の scheme の URL を返せる。返した URL は CSP の `img-src` に足す。
- 描いてから分かること（描けなかったもの、使えない書体、行の幅の差）は、`onDiagnostics` に `layout/render`・`layout/font-missing`・`layout/width-drift` の指摘として渡す。
- 見せるページか全ページ数が変わったら、`onPage(index, count)` に渡す（0 からの番号）。どの操作も `show()` を通り、前に知らせた組との比較は `report()` にまとめる。払い・叩きは `turn()` がアニメーションを設定してから知らせ、通知先が `show`・`update`・`destroy` を呼んでも元の操作の動きが残らないようにする。`history.replaceState` は `hashchange` を出さず、`update` はハッシュを変えずに数だけ変えうるので、アプリはほかにページの変化を知る手段がない。
- `createRenderer` を直接使って描くときは、先に `await renderer.ready(scene)` を呼ぶ。待たずに描くと字幅の見積もりで行を決め、`renderPage` の `warnings` に書く。`ready` は何度呼んでもよく、足りない書体だけを取る。

### タッチでのページ送り

ドラッグ中は現在のページと隣のページが指に追従する。離したときは、表示スライドの幅の半分を基準に送り先を決める。止めて離せば半幅未満は元へ戻り、半幅以上なら次へ進む。払って離すときは、直近 100ms の速度から 200ms 先の移動量を足した予測位置で判定する。短い動きの誤判定を避けるため、最低でも 40 CSS px と表示幅の 10% の両方を満たす必要がある。引き返したら反転前の速度を捨て、一度ドラッグした操作をタップとして扱わない。

[Apple HIG の Gestures](https://developer.apple.com/design/human-interface-guidelines/gestures) と [Motion](https://developer.apple.com/design/human-interface-guidelines/motion) の、指への追従・予測可能な結果・取り消しを考慮し、[SwiftUI の predictedEndTranslation](https://developer.apple.com/documentation/swiftui/draggesture/value/predictedendtranslation) と同じく速度を含む予測位置を用いる。Apple の公開資料は確定の数値や計算式を定めていない。上記の閾値・時間・直線予測はこのビューアーの調整値であり、UIKit の内部処理の再現ではない。

## ブラウザーの字幅と書体

ブラウザーは、字幅も kern も書体のファイルから読まず、読み込んだ Web フォントを、描くのと同じ SVG の `<text>` で測る（`webfonts.ts` の `DomGlyphs`）。0.2.0 までは、アプリが書体のファイル（`fonts`）か字幅（`metrics`）を `createRenderer` に渡し、ブラウザーの中で TTF を読んでいた。

測り方:

- 見えない大きさ 0 の SVG に `<text>` を置き、描く SVG と同じ `xml:space="preserve"`（付けないと空白の幅が 0）、`text-spacing-trim: space-all`（続く約物を詰めない）、`font-family`（tspan と同じ 1 つの名前）で測る。
- 同じ書式の字の並び（段落の中の 1 つの書式）を 1 つの `<text>` に置き、字の位置（`getStartPositionOfChar`）の差を字の送り幅にする。Chrome は文字の種類ごとに分けて字を組み、分かれ目の組には kern を当てない（「バンバン (j」の「(j」）。組ごとに測った kern を足すと、描く幅より 2 pt 広くなった（24 pt）。字の幅だけは 1 字ずつ測る。測った値は覚えておき、書体が変わったら捨てる。
- 改行すると文字の組み方も変わるため、行の候補を描くのと同じ書式の並びで測り、枠を超える候補は送る。確定した行の幅も測り直す（和文のあとに続く `(j` は、行頭では正の kern が戻る）。
- canvas の `measureText` では測らない。Chrome の canvas は、kern を止めても続く約物を詰め、カタカナの組に kern を当てない（描く SVG と幅が食い違う。docs/plan-explicit-line-breaks.md の「ブラウザーで測った値」）。
- 速さ: parity（21 ページ）を初めて描くときの測りは、headless Chrome で 35〜65 ms だった（samples の 22 ページも同じくらい）。

書体の用意（`renderer.ready`。`mountViewer` は自分で呼ぶ）:

1. デッキで使う「書体・太さ」と、それぞれで描く字を集める。
2. 書体の名前ごとに、誰の書体かを決める。ライブラリが足していない `@font-face` が `document.fonts` にあれば、ページの書体（`index.html` が埋め込む WOFF2、自前の配信）として使い、取りに行かない。なければ Google Fonts から取る。
3. Google Fonts へは「書体・太さ」だけを送り、デッキの字を `text=` などの URL の引数に含めない。ブラウザーが CSS の `unicode-range` から必要な書体のファイルを選ぶ。編集で字が増えても、同じ CSS を使う。太字のない書体（`SINGLE_WEIGHT`）は 400 を取り、ブラウザーが太字を合成する。
4. 足した `<link>` の `data-kumu-font`（書体:太さ）・`data-kumu-state`（`loading`・`loaded`・`error`）で、取ったものと状態を document の中で分け合う。同じ document の別の viewer も、別の URL から読んだライブラリの別のコピーも、同じ `<link>` を待つ（`webfonts.test.ts`）。
5. CSS の `load` を待ってから（読み込む前は `@font-face` がなく、書体を待てない）、その書体の `@font-face` が `document.fonts` に載るのを待ち（Chrome・Safari は `load` のあと少し遅れて載せる）、`document.fonts.load()` で書体を待つ。そろったかは `load()` が返した書体と読み込み済みの書体で決める（Safari は読み込んだ直後の `check()` がまだ false を返す）。`error` の `<link>` は外して 1 度だけ足し直し、次の `ready` でもまた 1 度だけ足し直す。10 秒待っても届かなければ描く（あとから届けば描き直す）。
6. そろわない書体は `layout/font-missing` に理由を書く（CSP なら許可する URL か、`@font-face` を書いて `webFonts: false` にする方法）。ページの書体に太さがなければ取りに行かずに知らせる（ブラウザーは太字を合成し、その幅で測る）。
7. 読み込んだ書体が増えたら（`document.fonts` の `loadingdone` も含む）、覚えた字幅とページの SVG を捨てて描き直す。

`mountViewer` は書体がそろうまでページを見せない（代わりの書体の幅で決めた行を見せない）。

調整できること（どれも省ける）:

- `createRenderer({ webFonts: false })`: Google Fonts に繋がない。すべての書体をページの書体として扱う（CSP で外のサーバーを止めている webview、`index.html`）。
- `createRenderer({ webFonts: "https://…/css2" })`: Google Fonts の css2 と同じ形で答える別の URL（社内の写しなど）から取る。

制限:

- ページの書体に字がないこと（字形がない）は調べない（ブラウザーは代わりの書体で描き、その幅で測る）。
- ascent・descent は `fonts.gen.ts` の書体だけ。ほかの書体（テンプレートの装飾の書体など）は Noto Sans JP の値で行の高さを決める。
- 確かめたブラウザー（2026-12-05、macOS）: Chrome 158、Firefox 161、Safari 27.2。parity・samples・corpus 1 の全行（1,804 行）が、`index.html` と同じ WOFF2 でも Google Fonts から取っても、CLI の行と同じだった。CSS・書体の読み込みを待つ動き（`<link>` の分け合い、遅れ、失敗と取り直し）の試験（`webfonts.test.ts`）は Chrome だけで回す。

## 禁則・kern・行に収める余裕（#18）

parity p19・p20 を Google で組み、手元と行を比べて決めた。

- 禁則: 行頭に句読点・閉じ括弧を置かず、行末に開き括弧を置かない（前の字ごと次の行へ送る）。Google は小書きのかな（ッ・ュ・ォ など）と長音（ー）も行頭に置かない（Chrome の既定より厳しい）ので、engine も置かない（`@kumu/core/scene` の `NO_START`）。組む側（`@kumu/core/text`）は文節の切れ目に改行を入れるので、Google が行の中で折り返すのは、行より長い語（長いカタカナの語、英字だけの段落）の中だけ。
- kern: 字幅に、書体の GPOS の kern（pair 調整）を足す（`@kumu/core/font` の `gposKern`）。同じ書式・同じ書体の続く字だけを詰め、行の終わりの字は次の行の字と詰めない。Noto Sans JP では「Tableau, AWS, and Azure keep WAVE」が 1.1% 狭くなる。かなの組（「スペ」など）も詰める。
- 行に収める余裕（2026-12-05）: 行に収めるかは「送り幅の和 + 字を広げる kern（正の値）の和 ≦ 枠の幅 − 余白」で決める（`@kumu/core/scene` の `wrapRuns`）。余白は字幅の部品が持ち、書体のファイル（CLI）は 0.1 pt（`MARGIN`）、ブラウザーは 0。描く幅（kern をすべて当てた幅）はこの判定の幅を超えないので、収めた行の字は枠からはみ出さない。
  - 前の形（2026-12-04）: Google の折り返しを予測し、kern を書体の値の 0.83 倍だけ数え、箱を 0.89 pt 超えるまで収めていた（`KERN_FIT`・`FIT`）。1 行の文字を engine の幅より o pt 狭い枠に置いた 396 枠（`packages/slides-google/tools/gen_fit.ts`、`fixtures/fit`）で、Google と送るかが違う枠を 8 枠より減らせなかった（kern の倍率、字幅の丸め、可変書体の既定の太さの kern をどう振っても）。
  - そこで、Google の字幅を超えない安全側の幅で行を決め、切れ目を `\v` で渡す形にした（下の「Google に改行を渡す」）。
- 行より長い語: Google は、行より長い英字の語を前の語の後ろで字で切らず、次の行の頭に置いてから、そこでも入らない分だけ字で切る（CSS の `overflow-wrap: break-word` と同じ。`@kumu/core/scene` の `wrapRuns` の `brk`）。
- 通貨の記号: Google は「¥」などと続く数字の間で切らない（UAX #14 の PR × NU）。engine は通貨の記号を行末に置かない（`NO_END`）。
- 等幅の太字: Google は Cascadia Mono の太字を普通の太さで描く（`fixtures/fit` の 10〜24 pt、parity p8 の赤の行）。engine も普通の太さで測って描く（`@kumu/core/scene` の `NO_BOLD`）。

## Google に改行を渡す

CLI は、Google に送る要求を組むとき、書体のファイルで行を決め、折り返して始めた行の頭に `\v` を入れる（`engine.ts` の `breakLines` が、書体のファイルの字幅で `resolveTextLayout` し直して組み直す。`new`・`build`・`plan`・`requests` と、保存したデッキを点検する `lint`）。Google は `\v` で必ず改行し、そのほかを自分の字幅で折り返す。手元の行は Google の幅で収まる行だけなので、Google の行も手元の行になる。

- 前提とする仮説 H: Google が行に収めるかを決める幅は、同じ書体のファイルの「送り幅の和 + 正の kern の和」を超えない。
  - kern なしの送り幅の和が枠の幅以下の行を、Google はどの見本でも送らなかった（`fixtures/fit` の 396 枠、明示の改行の見本 68 枠）。
  - 正の kern を多く含む 1 行（「バンパン」「(j[j」「fVfY」、10・24・48 pt、普通と太字）を、判定の幅ちょうどの枠と送り幅だけの幅の枠に置いた 32 枠（`packages/slides-google/tools/gen_kern_fit.ts`）を、Google はすべて 1 行に収めた（2026-12-05）。送り幅だけの枠は正の kern で 4〜38 pt はみ出すので、Google は行に収めるかを決めるとき正の kern を数えていない見込み。G の判定は Google より早めに送る。
- 確かめたこと（2026-12-05。`\v` 入りで Google に組み直し、large の画像を `compare --text` で比べた）: parity（21 ページ）・corpus seed 1〜6（126 ページ）・fit（27 ページ）で、行の差（`wrap`・`wrap?`）が 0。前の予測の形では、corpus で 30 件ほど、fit で 10 件あった。`fixtures/compare` の parity・corpus・fit の画像は、このとき取り直した。
- 入れ方: `\v` は行の終わりの空白のあとに入れる（Google の中で検索したとき、語がつながったまま見つかる）。同じ要素の文字範囲（書式・リンク・箇条書き）は、`\v` の数だけ番号をずらし、`\v` を前の字の範囲に入れる（`\v` の書式が前の字と同じになり、行の高さを変えない）。`breaks.test.ts` が、`\v` を除くと元の文字・元の範囲と同じこと、`\v` 入りの文字を scene が折り返し直さないことを見る。
- 結合した絵文字や分解したアクセントは、元の文字列の書記素境界（`Intl.Segmenter`）にある切れ目だけを採用する。採用した同じ位置で、文字と範囲の番号の両方を書き換える。書記素の中にある切れ目は文字に保存しない。
- 書体を取れなければ、Google に送る要求を組まずに止める（`fetchFonts` が止める）。
- 一致を主張できる行の外（Noto Sans JP・Cascadia Mono 以外の書体、書式の書体にない字をほかの書体で描く行、切れる所のない字だけで枠より広い行）にも `\v` を入れ、lint が `layout/wrap-unverified` を出す。
- ページのハッシュ: `\v` を入れた要素のあるページだけ要求が変わる（parity では 21 ページのうち 2 ページ）。組んであるデッキは、次の build でそのページを作り直す（コメントの位置が失われる）。
- `html`・`serve` も `\v` を入れて `index.html` に渡す（ブラウザーが CLI の行で描くため）。手元で描くだけの `render`・`compare` は入れない（入れても行は変わらない）。ブラウザーの `compileDeck` も入れない。ブラウザーで組んだ要求は Google に送らない。
- `@kumu/slides-google` から Google に組むときは、`loadDeck` のあとに `fixLines(書体のフォルダ, loaded)`（か `breakLines(loaded, metrics)`）を呼んでから `build` に渡す。

## 矢印の自動の配置

番号の丸と札（`spec/page.ts` の `marks`）と U 字の深さ（`uTurn`）は spec が決め、Google と手元で同じ位置になる（parity p18 の Google の画像）。両方が同じに崩れても compare の差に出ないので、`engine.test.ts` が p18 の置き場所と、よけきれない配置（`fixtures/parity/ng/arrows.json`）の警告を固定する。

## index.html の書体

使う字（デッキの JSON の字と箇条書きの印）だけの WOFF2 を埋め込む（`@kumu/core/subset`）。行はブラウザーがこの書体を測って決める（字幅の JSON は埋め込まない）。Google Fonts には繋がない（`webFonts: false`）。字形の番号は変えず、使わない字形の中身だけを空にする。GSUB の置き換えの先（縦書き・異体字・合字）と複合の字形の部品は残す。表は変換せず、まとめて Brotli で縮める（node の `zlib`）。

| 見本 | 書体（TTF） | 埋め込んだ WOFF2 | index.html |
|---|---|---|---|
| parity（17 ページ、464 字） | Noto Sans JP 5,570 KB・5,565 KB、Cascadia Mono 384 KB・386 KB | 154 KB・157 KB・124 KB・124 KB | 17.4 MB → 1.91 MB |
| samples（22 ページ、483 字） | 同じ | 157 KB・160 KB・124 KB・124 KB | 1.87 MB |

- 絞る前後の描画: Chrome で parity の 17 ページを、書体を丸ごと埋め込んだものと絞ったもので撮り、画素がすべて同じだった（2026-12-03、Chrome 158、macOS）。resvg でも同じ画素になることを `scene.test.ts` が見る。
- 利用許諾: Noto Sans JP・Noto Sans Mono は SIL OFL 1.1。Noto Sans JP の予約名は「Source」で、書体の名前（Noto Sans JP）に含まないので、名前を保ったまま字を絞れる。Cascadia Mono も OFL だが、Microsoft は「Cascadia Code」を予約名にしているので、字を絞らず中身を変えないまま WOFF2 にする（形式を変えるだけなら名前を保てる。OFL-FAQ）。字を絞るのは名前が Noto Sans・Noto Serif の書体だけ（html.ts の shortcut）。ほかのテーマの書体は、許諾を読んでから足す。
- 太さ: 書体は名前と太さ（400・700）ごとに 1 つずつ埋め込み、SVG の `font-weight` と同じ組を使う。

## 表紙と扉の置き物

テンプレートの masters・layouts を保存して手元で描く道（`template save`・`--template`）は、2026-12-06 に消した。表紙と扉の置き物は、テーマの版面の領域の中身（`areas` の `content`、[slides-layouts.md](slides-layouts.md)）に書くので、ページの部品と同じ要求になり、`--template` なしで Google と同じに描ける。
