# 計画: kumu live のサーバーと画面を Hono と Preact で作り直す

状態: 実装した（2026-12-11）。プランと違えたところは、下の「実装の記録」に書いた。

## 目的

- `kumu live`（スライドと Canvas）、`kumu-docs serve`、`kumu variants` の HTML、viewer SDK（`@mats16/kumu/viewer`）の画面を、同じ部品と同じデータの形で作る。
- 画面の作りを、状態を持つ UI として保守できる形に移す。多言語対応やネイティブアプリなど、次の作業の土台にする。
- ローカルのサーバーで、通信の確認（Host と Origin）が抜けているところをなくす。

## ユーザーの決定（2026-12-11）

- サーバーは **Hono**、画面は **Preact** を前提にする。
- viewer は単独の SDK として使えて、構造化した JSON のオブジェクトを渡せればよい。中身の実装は問わない。軽さは大事だが、ライブラリを入れたほうが保守しやすく業界の標準にも合うなら、大きさにこだわりすぎなくてよい。
- 後方互換性は要らない。いちばんよい形にする（API のパス、SDK の関数の形、生成ファイルの名前も変えてよい）。
- 多言語対応とネイティブアプリ（Bun と Electrobun）は、この計画の範囲に入れない。ただし、どちらも妨げない形にする（下の「範囲の外に残すもの」）。
- **ローカルで動かすためのものなので、実装のシンプルさをいちばん重く見る。** 防御を重ねすぎない。イベントの履歴の保存、`Last-Event-ID` による再送、厳密な配信の保証は作らない。決まりはできるだけ単純にする（たとえば「接続したら今の状態を丸ごと送る」）。

## 今の形と問題

v0.6.0 と #157・#158 の時点の形である。

1. **ページ全体の HTML を作って文字列で書き換えている。** `servePreview`（`packages/cli/src/serve.ts`）は、保存のたびに `kumu html` と同じ単一ファイルの HTML を組む。そのあと `</body>` の前に `/reload.js` と `/live.js` を差し込み、CSP の meta も正規表現で書き換える。live の画面（`live-client.ts`）は、埋め込まれた viewer（`#kumu-root`）を隠し、同じ `#kumu-data` から編集画面を作り直している。
2. **保存のたびにページを読み直す。** スライドの live は SSE の `reload` で `location.reload()` する。そのため、開いていた案、元に戻せる変更、指示の状態を `/api/live/state` から戻す処理が要る。Canvas だけは、データを SSE の `canvas` で送って画面の位置を保つ。2 つのやり方が並んでいる。
3. **描画の部品を 2 回読み込んでいる。** live のページは、inline の `VIEWER_JS`（gzip で約 40KB）と `LIVE_JS`（gzip で約 40KB）を両方読む。どちらにも renderer と scene-svg が入っている。
4. **ルーティングが if 文と正規表現である。** `live.ts`、`canvas-live.ts`、`live-pick.ts` が、それぞれ `IncomingMessage` を自分で分けている。エラーから HTTP ステータスへの変換、本文の上限、JSON の確認も、ファイルごとに呼び出している。
5. **通信の確認が抜けている。** `checkLocalGuard` が効いているのは `/api/live/*` と選択画面だけである。`/`、`/events`、`/reload.js` は Host を確かめていない。そのため DNS rebinding を使えば、別のサイトからデッキの中身と SSE を読める。`kumu-docs serve` は確認をまったくしていない。
6. **型を手で写している。** `InspectResponse`、`VariantsResponse`、`LiveState` などのサーバーの応答の型を、クライアントの側（`live-client.ts`、`canvas-live-client.ts`）で書き直している。
7. **DOM を命令的に組んでいる。** `el(tag, css)`、`btn()`、`replaceChildren` で、約 1,500 行の画面（`live-client.ts` 約 890 行、`compare-ui.ts`、`live-annotations.ts`、`canvas-live-client.ts`、`live-pick.ts` の HTML 文字列）を組んでいる。状態ごとの表示の出し分けが、関数をまたいで散らばっている。`el` は 3 か所で同じものを定義している。
8. **選択画面がサーバーを閉じて開き直す。** `live-pick.ts` は、ファイルを選ぶとサーバーを閉じ、同じポートで本来の live を開く。ブラウザーは、503 でなくなるまで 300 ms おきに `/` を問い合わせ続ける。

## 作ったあとの形

### 全体図

```
 @kumu/ui（新しいパッケージ。Preact の部品・CSS の変数・mount）
   ▲                       ▲                         ▲
   │                       │                         │
 @kumu/slides-render       │                         │
   renderer・scene-svg・webfonts（変えない）          │
   viewer/  SlideViewer・CanvasViewer（@kumu/ui で組む）
   viewer.ts  mountViewer・mountCanvasViewer ← SDK の入口
   ▲                       │                         │
   │                       │                         │
 @kumu/cli/live/web ───────┴── slides/（スライドの live）・canvas/（Canvas の live）・variants/・pick/
   ▲   （viewer/ の部品と @kumu/ui の部品を、そのまま組み合わせる）
   │ SSE の session と state（接続のたびに今の状態）
 @kumu/cli/live/server（Hono と @hono/node-server）

 ViewerInput（JSON）── kumu html の単一の index.html・SDK の引数・live の session の中身は、同じ形
```

### 共有する部品（`@kumu/ui`）

スライドの live、Canvas の live、viewer SDK は、ボタンやメニューを同じ部品で組む。部品は、3 つすべてから読める、いちばん下の層に置く。

- **置き場所**：新しいパッケージの `packages/ui`（`@kumu/ui`、private、ブラウザーだけ）。依存は `preact` と、`@kumu/core` の型（`import type` だけ）である。viewer SDK は `@kumu/cli` を読めないので、部品を cli に置くと SDK から使えない。かといって `slides-render` に置くと、「SceneDeck を描く」というそのパッケージの役目に、編集画面の部品が混ざる。
- **入れるもの**：特定の画面に依存しない部品、CSS の変数、`mount` だけにする。API、SSE、原稿のデータの形は知らない（props で受け取る）。
- **部品の一覧**（今の場所は、移すときに消す重複の印である）

| 部品 | スライドの live | Canvas の live | viewer SDK | 今の場所 |
|---|---|---|---|---|
| `Button`・`IconButton`・`Icon` | ○ | ○ | ○ | `compare-ui.ts` の `btn`、`live-client.ts` の `icon`、`viewer.ts` と `canvas-viewer.ts` のボタン、`live-pick.ts` の `ICON` |
| `Menu`（開閉と Esc） | ○ | ○ | ○ | `viewer.ts` のメニュー、`canvas-viewer.ts` の `details`（オプション） |
| `Panel`・`PanelHead`・`Section` | ○ | ○ | ○ | `live-client.ts` の `panelHead`・`section`、`viewer.ts` のノートと点検の欄 |
| `Toast`・`Status`（`role="status"`） | ○ | ○ | ○ | `live-client.ts` の `showToast`、`canvas-live-client.ts` の `say`、`canvas-viewer.ts` の書き出しの状態 |
| `Spinner` | ○ | ○ | | `live-client.ts` の `spinner`、`live-pick.ts` の読み込み中 |
| `Chip` | ○ | ○ | | `canvas-live-client.ts` の選んだ箱の印 |
| `PromptBox`（指示の入力欄：Enter で送る、Shift+Enter で改行、変換中の Enter は送らない、高さを合わせる） | ○ | ○ | | `canvas-live-client.ts` の `textarea`、`live-client.ts` の指示の欄 |
| `FeedbackStatus`（受信待ち → 受信 → 完了） | ○ | ○ | | `live-client.ts` の `showFeedbackStatus`、`canvas-live-client.ts` の `showStatus` |
| `LintBadge`・`DiagnosticList` | ○ | ○ | ○ | `compare-ui.ts` の `lintBadge`、`live-client.ts` の `diagnosticLine`、`viewer.ts` の点検の欄 |
| `SvgView`（SVG の文字列を `DOMParser` で入れ、中は Preact に比べさせない） | ○ | | ○ | `compare-ui.ts` の `parseSvg`、`viewer.ts` のページ |
| `PenLayer`（ページの上に線を描く） | ○ | | ○ | `live-annotations.ts` の手書き、`viewer.ts` のペン |
| `ZoomControls`（縮小・拡大・全体） | | ○ | ○ | `canvas-viewer.ts` |

- 「指示」の部品（`PromptBox`・`FeedbackStatus`）は、Agent に送るという意味を持つ。それでも `@kumu/ui` に置くのは、送り方（`fetch` の先）を props で受け取り、API を知らないからである。
- 部品の名前は、kumu の他の言葉とぶつけない。kumu ではページの組み方を「composer」と呼ぶので、入力欄は `Composer` ではなく `PromptBox` と呼ぶ（agent-first：1 つの言葉には 1 つの意味）。
- 1 つの画面でしか使わない部品（ページの一覧、案の比較、要素の選択の枠、Canvas の箱の選択）は、その画面の側（`live/web/slides/` など）に置く。2 つ目の画面で要るようになったら、`@kumu/ui` に上げる。
- **CSS**：`@kumu/ui` は `tokens.css`（`--kumu-*` の色、角丸、影、文字の大きさ）と、部品ごとの CSS を持つ。`viewer.css` と `live.css` は、Bun.build の CSS の `@import` で、それを 1 つのファイルにまとめたものである。どの画面も同じ変数を見るので、色を変えるのは 1 か所で済む。
- **命令的なコードからも使える `mount`**：`mount(el, vnode) → { update(vnode), destroy() }` は、Preact の `render()` を包むだけの数行である。SDK の `mountViewer` も、移行の途中の古い画面（`live-client.ts` など）も、これで部品を埋め込む。そのため、画面を一度に作り直さなくても、部品を 1 つずつ置き換えられる。

### 1 つの入力の形 `ViewerInput`

`kumu html` の `#kumu-data`、SDK の引数、live の SSE の `session` に入る表示のデータは、同じ JSON にする。

```ts
type ViewerInput = {
  deck: SceneDeck;                         // SCENE_FORMAT を持つ（assertSceneFormat で確かめる）
  images?: Record<string, string>;         // 参照 → data: URL（今と同じ）
  diagnostics?: SceneDiagnostic[];
  suppressed?: SceneSuppressedDiagnostic[];
  webFonts?: boolean;                      // true なら Google Fonts から読む（Canvas と live）
};
type CanvasInput = { canvas: CanvasScene; images?: Record<string, string>; revision: string };
```

- `htmlLoaded`（`slides-google/src/html-deck.ts`）を 2 つに分ける。1 つは `ViewerInput` を返す `viewerInput(loaded, o)` で、もう 1 つは `toHtml(input, fonts)` である。live は前者だけを使い、書体の WOFF2 の切り出し（1 書体で約 0.6 秒）を通らない。`documentPreview` と Canvas も同じように分ける。
- 画像は、live でも今と同じく data URL で入れる。画像を返すルートは作らない。ローカルなので、保存のたびに送る量は問題にしない。
- **画像の対応が変わったら renderer を作り直す。** `renderer.ts` のキャッシュのキーには、画像の解決の結果が入っていない。そのため、同じ参照（`logo.png`）のまま中身だけが変わると、古い SVG が返る（読み直しをやめると起きる）。`update(input)` が前の `images` と比べ、違えば `createRenderer` を呼び直す。ただし、使う側が `renderer` を渡したときは、その renderer を使い続ける。キャッシュの仕組みそのものは変えない。

### サーバー（`packages/cli/src/live/server/`）

| ファイル | 中身 |
|---|---|
| `app.ts` | `createLocalApp(port)`：すべてのルートの前に通信の確認を置く Hono（Host は `127.0.0.1:<port>` か `localhost:<port>`。GET 以外は Origin を確かめる）。`Content-Type: application/json` と本文の確かめは、JSON を受けるルートだけにかける（`json` の validator を各ルートで使う）。選択画面の `POST /pick`（フォームの本文）、`POST /reveal` と `DELETE`（本文なし）には求めない。`bodyLimit`（2MB）、`onError`（`KumuError` → 400、`ForbiddenError` → 403、`ConflictError` → 409、`httpStatus`）、`notFound`（知っているルートを日本語で並べる） |
| `listen.ts` | `@hono/node-server` の `serve` で `127.0.0.1` に立てる（ポート 0 にも対応）。`openInOs` もここに置く |
| `watch.ts` | 今の `serve.ts` にあるファイルの監視（`look`・`dependencies`・`serializedRebuild`）を、そのまま移す。挙動は変えない |
| `events.ts` | SSE の配信（`hono/streaming` の `streamSSE`）。送るのは、どちらも今の値を丸ごと入れた 2 種類だけ：`session`（種類、ファイル、`ViewerInput` か `CanvasInput`、組めなかった理由。接続と再接続のたび、組み直しのたびに送る）と `state`（選択、開いている案、元に戻せる変更、指示の状態。接続のたびと、変わるたびに送る）。画面は、届いた値で置き換えるだけである。履歴、再送、心拍のコメントは作らない。切れても、`EventSource` が自分でつなぎ直し、そのときに今の状態がまた届く |
| `preview.ts` | 監視 → 組み直し → `session` の配信。`/`（アプリの殻）、`/assets/*`、`/api/events` を持つ。`kumu-docs serve` も、表示だけの形でこれを使う |
| `slides.ts`・`canvas.ts`・`feedback.ts` | 今の `live.ts`・`canvas-live.ts`・`createFeedbackQueue` を、`app.route()` で分けたルートに移す。値の確かめ（`parseAnnotations`・`parseCandidates`・`inspectTarget` など）は、そのまま使う |
| `pick.ts` | 選択画面。サーバーは閉じない。`fetch` の先を選択画面のアプリから live のアプリへ差し替える（`let app = pickApp; serve({ fetch: (r) => app.fetch(r) })`）。503 で問い合わせ続ける処理と、ポートを開き直すときの取り合いがなくなる |

- 長く待つ取得（`/api/feedback/next?wait=1`、`/api/slides/proposals/:id?wait=1`）は、`c.req.raw.signal` で切断を拾う。
- 試験は、ポートを開かずに `app.request()` で書ける。`live-mode.test.ts` の大部分をここに移す。
- 値の確かめにスキーマのライブラリ（zod など）は入れない。本文は小さく、エラーは日本語で「どう直すか」まで書く決まり（agent-first）なので、今の確かめの関数を `hono/validator` から呼ぶだけで足りる。

### API（後方互換なし）

| 今 | 新 |
|---|---|
| `GET /`（差し込んだ HTML） | `GET /`（アプリの殻：`<div id="app">` と `/assets/*`） |
| `GET /reload.js`・`/live.js` | `GET /assets/live.js`・`/assets/live.css` |
| `GET /events` | `GET /api/events`（`session` と `state`） |
| `GET /api/live/state` | なくす（SSE の接続のたびに `session` と `state` が届く） |
| `GET /api/live/inspect` | `GET /api/slides/inspect` |
| `POST /api/live/variants`・`POST /api/live/proposals` | `POST /api/slides/proposals`（`variants` を省くと組み込みの変換で作る。作ると、開いているすべてのタブに SSE の `state` で届く） |
| `GET`・`DELETE /api/live/proposals/:id` | `GET`・`DELETE /api/slides/proposals/:id` |
| `GET`・`POST`・`DELETE /api/live/selection` | `GET`・`PUT`・`DELETE /api/slides/selection` |
| `POST /api/live/apply`・`/undo` | `POST /api/slides/apply`・`/api/slides/undo` |
| `GET /api/live/feedback?wait=1` | `GET /api/feedback/next?wait=1` |
| `GET`・`POST /api/live/feedback/:id` | `GET`・`PATCH /api/feedback/:id` |
| `POST /api/live/feedback` | `POST /api/slides/feedback`（スライド）・`POST /api/canvas/feedback`（Canvas） |

- 画面は Hono RPC（`hc<LiveApi>`）で呼ぶ。`live-poll`（`live-feedback.ts`）も、Node から同じクライアントを使う。応答の型を手で写す必要がなくなる。

### 画面（`packages/cli/src/live/web/`、ブラウザーだけ）

```
web/
  api.ts        hc<LiveApi> のクライアント
  events.ts     EventSource の session と state を、App の useState に置き換えて入れるだけ
  slides/       App・PageList・Stage・Picker（ホバーの枠・V・吸着）・Breadcrumb・Inspector・Compare・Annotate（PenLayer を使う）・Slideshow（SlideViewer を使う）
  canvas/       App・Chat（PromptBox・Chip・FeedbackStatus を使う。--no-chat では出さない）。表示は CanvasViewer を使う
  variants/     App（kumu variants の単一 HTML。サーバーなし）
  pick/         App（選択画面）
  *.css
```

- **ページを読み直さない。** `session` を受け取ったら置き換えるだけにする。画面の側で残すのは、見ているページ、表示の位置と倍率、書きかけの指示の文だけである。
- **原稿が変わったら、選択と案を外す。** 決まりは 1 つだけにする。組み直したときに、開いている案（または選択）の対象のファイルの `sha256` が、案の `baseHash` と違えば、サーバーが案を `discarded` にし、選択を外して `state` を送る。対象と関係のないファイルの保存では、何も外さない。自動のマージや、場所を付け直す処理は作らない。反映（apply）で起きた組み直しでは、案は先に `accepted` になっているので、この決まりには当たらない。外し忘れがあっても、今の `baseHash` の確認（`ConflictError`）で上書きは止まる。
- スライドショーは、viewer SDK の `Viewer` の部品をそのまま使う。描画の部品を 2 回読み込まなくなる。
- 新しい部品が今の機能を落とさないよう、移す機能の一覧を作り、試験で確かめる。
  - スライド：ページの一覧、要素の選択（V キー、ホバーの枠、パンくず、データの行から要素への吸着）、案の比較（並べる、1 つずつ、0〜8 キー、lint の印）、反映と元に戻す、注釈（コメントと線）、指示の送信と状態、スライドショー（ウィンドウの中と全画面）、Esc の順序、案の書体の読み込み
  - Canvas：箱の選択、チャット欄、送信の状態、更新しても表示の位置と倍率を保つこと
  - 選択画面：フォルダを開くこと、開けなかったときの理由の表示

### viewer SDK（`@mats16/kumu/viewer`）

```ts
mountViewer(el: HTMLElement, input: ViewerInput, o?: { renderer?: Renderer; start?: number; onPage?; onDiagnostics? }): Viewer
// Viewer: update(input) / show(i) / next() / prev() / page / destroy()
mountCanvasViewer(el: HTMLElement, input: CanvasInput, o?): CanvasViewer
createRenderer(o?)   // 変えない
```

- 入口は命令的な関数のまま残す。使う側のアプリが React でも Vue でも、組み込み方は変わらない。中では Preact の `render()` で、`el` の中に直接描く。
- Shadow DOM は使わない。字幅を測る `DomGlyphs.measure`（`webfonts.ts`）は、測るための SVG を `document.body` に置く。表示だけを Shadow DOM に入れると、使う側の CSS が測るほうにだけ効き、測った幅と描いた幅がずれるおそれがある。測るほうも表示も同じ文書に置けば、どちらにも同じ CSS が効く。class の名前は `kumu-` で始めて、使う側の class とぶつからないようにする。
- 描画（`renderer.ts`・`scene-svg.ts`・`webfonts.ts`）と、行のずれを見る処理（`OVER_PT`）は変えない。Preact に移すのは、操作の部品（ページ送り、メニュー、ノート、点検の欄、全画面、ペン、倍率）だけで、それらは `@kumu/ui` の部品で組む。
- `viewer/` の `SlideViewer` と `CanvasViewer` は Preact の部品として作り、live の画面もそのまま使う。SDK の `mountViewer` と `mountCanvasViewer` は、それを `mount` で包むだけにする。SDK の利用者には、Preact の部品は出さない（入口は命令的な関数だけ）。
- ページの SVG は、今と同じく `DOMParser` と `importNode`（`parseSvg`）で入れる。Preact はその中を比べない（`ref` で持つ `SvgPage` の部品）。Canvas の、id ごとに前の位置から動かす更新とパン・ズームも、今の命令的な処理を部品の中に持ったままにする。
- 大きさの予算：今の viewer は gzip で約 40.5KB である。Preact で gzip で約 5KB 増える見込みで、上限は +10KB とする。live のページは、描画の部品を 2 回読み込まなくなるので、今の約 80KB より小さくなる見込みである（どちらも段階 0 で測る）。
- `browser.test.ts` で、viewer の入口が組む部品（engine・spec・theme）を読まないことを確かめる試験は残す。許すモジュールの一覧に、`viewer/*` と preact を足す。

### スタイル

- 今の CSSOM の inline のスタイルをやめ、画面ごとに 1 つの CSS ファイルにする（中身は `@kumu/ui` の CSS と、その画面の CSS をまとめたもの）。色や角丸は CSS の変数（`--kumu-*`、`@kumu/ui` の `tokens.css`）にまとめ、使う側のアプリが変数だけを上書きできるようにする。
- 届け方は 3 つある。
  - 単一の HTML（`kumu html`・`variants`）：`<style>` を inline で書き、CSP は今と同じく sha256 にする。
  - live：`/assets/*.css` から返し、CSP は `'self'` にする。
  - SDK：`@mats16/kumu/viewer.css` を出し、使う側が JS と一緒に読む（多くの UI の SDK と同じ形）。使う側の CSP に `'unsafe-inline'` を求めず、CSS を差し込む工夫もしない。
- live の CSP は、meta の書き換えをやめて応答のヘッダーで送る：`default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: <アイコンの出どころ>; connect-src 'self' https://fonts.gstatic.com`。

### 組み立て

- JSX は Bun.build のまま書く（tsconfig に `"jsx": "react-jsx"`、`"jsxImportSource": "preact"`）。Vite などの組み立ての道具は入れない。
- 生成するものは、`bun tools/gen_web.ts` の 1 本にまとめる。これが `packages/slides-render/src/viewer.gen.ts`（単一 HTML 用の JS と CSS）と `packages/cli/src/live/web.gen.ts`（live、variants、選択画面）を書く。npm の Node でも、`bun build --compile` のバイナリでも、ファイルを読まずに返せる今の理由は変わらない。`gen_viewer.ts` と `gen_live.ts` は消す。
- パッケージの依存は `@kumu/ui` ← `@kumu/slides-render` ← `@kumu/cli` の向きにする。`boundaries.test.ts` に、次の 3 つを足す。
  - `@kumu/ui` は、`preact` と `@kumu/core` の型だけを読む（`node:` も、`slides-render` も読まない）
  - `slides-render` は、`@kumu/ui` を読んでよい
  - `live/web/` は、`node:` と `live/server/` の値を読まない（`import type` は許す）
- 入れる依存：`hono`、`@hono/node-server`、`preact`。状態は SSE で届いた値を置き換えるだけなので、`useState` と context で足り、`@preact/signals` は入れない。版は固定する（今の `elkjs`・`budoux` と同じ）。`THIRD_PARTY_LICENSES.md`（`tools/licenses.ts`）に許諾が載ることを、`licenses.test.ts` で確かめる。

## 採らなかった案

| 案 | 採らない理由 |
|---|---|
| `node:http` のまま、変換を自作する | SSE、切断の検知、本文の上限、ルーティングを正しく書くと、Hono が既に持っているものの写しになる。型付きのクライアント（RPC）も得られない |
| `Bun.serve` を直接使う | npm のパッケージは Node（>=24）で動く必要がある |
| Express・Fastify | Web 標準の `Request`・`Response` ではない。Bun と Node の両方で同じハンドラーを書けない。型付きのクライアントもない |
| WebSocket | 画面からサーバーへは POST で足り、サーバーから画面へは SSE で足りる。今の `live-poll` の long-poll とも合う |
| SSE のイベントの履歴と再送（`Last-Event-ID`） | ローカルでしか動かさない。つなぎ直したときに今の状態を丸ごと送れば、取り逃しは残らない |
| 画像を返すルート（`/api/assets/:hash`） | 送る量が減るだけで、ローカルでは効かない。キャッシュのキーとの食い違いも増える |
| viewer を Shadow DOM の中に描く | 字幅を測るのは `document.body` なので、使う側の CSS が測るほうにだけ効くおそれがある |
| `@preact/signals` | 状態は届いた値を置き換えるだけで、細かく更新する仕組みは要らない |
| React | 単一の HTML と SDK に入れるには、Preact の約 10 倍の大きさになる。Preact なら JSX と hooks の書き方が同じで、業界の知識をそのまま使える |
| Solid・Svelte | Bun.build に compiler のプラグインが要る。Solid はテンプレートを innerHTML から複製するので、style 属性が厳しい CSP で止まる |
| Lit | Shadow DOM の扱いはよいが、テンプレートが文字列で、props とイベントの型が JSX より弱い |
| Vite で組み立てる | Bun.build で JSX と CSS の import は足りる。生成物を固定する今の仕組み（Bun 1.4.5 の固定と、生成物の一致の試験）を 2 つに増やしたくない |
| zod などのスキーマのライブラリ | API の本文は小さい。今の確かめの関数のほうが、agent-first のエラー（日本語、近い名前、直し方）をそのまま出せる |
| 画面の試験に happy-dom などを入れる | 今の試験は、実際の Chrome（`KUMU_CHROME`）で動かしている。CSP と書体の字幅は、実際のブラウザーでないと確かめられない |

## 範囲の外に残すもの（妨げないだけにする）

- **多言語対応**：画面の文言は、部品の中に直書きせず、`messages.ts`（今は日本語だけ）から読む。`messages.ts` は、`@kumu/ui`・`viewer/`・`live/web/` にそれぞれ 1 つ置く。あとで訳を足すだけで済む。CLI のエラー（`KumuError`）は、日本語のまま変えない。
- **ネイティブアプリ**：Agent は `live-poll` で HTTP を通るので、HTTP のサーバーは残る。画面は Electrobun の RPC を使わず、fetch と SSE だけで動かす。窓は `http://127.0.0.1:<port>/` を開くだけで済む。WebKit（WKWebView・WebKitGTK）でも動くことは、ネイティブ化のときに確かめる。
- **セッション単位のトークン**：今は、ローカルの別のプロセスからも反映の API を呼べる。ネイティブ化のときに、`/api/*` にトークンを足せる形（`app.ts` の確認の 1 か所）にしておく。

## 進め方

移行は少しずつ進める。どの段階のあとでも、すべての画面（スライドの live、Canvas の live、`kumu html`、`variants`、選択画面、`kumu-docs serve`）が動く状態を保つ。PR は 1 つにまとめてもよいし、段階ごとに分けて出してもよい（Issue は 1 つで、`#12` から辿れるようにする）。どの段階のあとでも、`bun test` と `bunx tsc --noEmit -p .` を通す。依存と公開の入口を変える段階では、`bun run test:node` も通す。

古い画面を新しい API に合わせる、捨てる前提の直しはしない。そのために、SSE の形を変えるのは、その画面を Preact の App にするのと同じ段階で、画面ごとに行う。API のパスは、最後の古い画面（スライドの live）を App にする段階 5 で、まとめて変える。

0. **確かめる（コードは捨てる前提の試作）**
   - `@hono/node-server` で、`streamSSE` と `c.req.raw.signal` がブラウザーの切断を拾うか。Node 24 と、`bun test` の中（Bun の `node:http`）と、`bun build --compile` のバイナリで確かめる。
   - Preact を入れた viewer の大きさ（gzip）。
   - `hc<LiveApi>` の型の推論で、`tsc` が遅くならないか。遅ければ、ルートを分ける。それでも遅ければ、応答の型を 1 つのファイルに書いて共有する。
1. **サーバーを Hono に移す（画面は変えない）**：`app.ts`・`listen.ts`・`watch.ts`・`events.ts` を作り、`live`・Canvas の `live`・選択画面・`kumu-docs serve` を載せ替える。通信の確認をすべてのルートにかける（問題 5 の修正）。選択画面は、サーバーを差し替える形にする。パス、イベント、HTML の差し込みは今のまま残す。
2. **`@kumu/ui` を作り、今の画面の重複を置き換える**：`packages/ui`、`tokens.css`、`mount`、`gen_web.ts`、Preact の JSX の設定を入れる。先に、3 つの画面すべてで使う部品（`Button`・`IconButton`・`Icon`・`Menu`・`Panel`・`Toast`・`Status`・`LintBadge`）を作る。今の命令的な画面（`live-client.ts`・`canvas-live-client.ts`・`viewer.ts`・`canvas-viewer.ts`）の中の重複を、`mount` で埋め込んだ部品に置き換える。古い画面の CSP には、`@kumu/ui` の CSS を読めるよう `style-src` を足す（`kumu html` は inline と sha256、live は `/assets/ui.css` と `'self'`）。
3. **viewer SDK のスライドを Preact に移す**：`viewer/` の `SlideViewer`、`ViewerInput`、`viewer.css`（`tools/build_npm.ts` の exports に `./viewer.css` を足す）を作る。`PenLayer`・`SvgView`・`DiagnosticList` を `@kumu/ui` に足す。`mountViewer(el, input)` の形にし、画像の対応が変わったら renderer を作り直す。`kumu html` のスライドも同じ生成物を使う。`ViewerInput` のキー（`deck`・`images`・`diagnostics`・`suppressed`・`webFonts`）は今の `#kumu-data` と同じである。古いスライドの live は、`#kumu-data` を読んで `#kumu-root` を出し入れするだけなので、そのまま動く。この段階では Canvas に触らない。`mountCanvasViewer`、`CanvasInput`、Canvas の HTML とイベント（`#kumu-data` の `canvasRevision` と `kumu-canvas`）は、古い Canvas の live が読んでいるので、段階 4 でまとめて変える。
4. **Canvas（SDK と live）を Preact に移し、Docs の表示を移す（小さいほうを先にする）**：アプリの殻、`events.ts`・`api.ts`、`canvas/` を作る。`viewer/` の `CanvasViewer`、`CanvasInput`、`mountCanvasViewer` の新しい形、`ZoomControls` も、ここで作る。`PromptBox`・`Chip`・`FeedbackStatus`・`Spinner` を `@kumu/ui` に足す。Canvas の SDK の入力、HTML、画面を同じ段階で変えるので、古い Canvas の live とのつなぎは書かない。Canvas の SSE は `session`・`state` に切り替える（Canvas のイベントは、スライドとは別に送っているので、それだけを替えられる）。指示の API（`/api/live/feedback*`）は、`live-poll` とスライドの画面も使うので、パスはまだ変えない（`hc` の型で呼ぶ）。`canvas-live-client.ts` を消す。
   同じ段階で、`kumu-docs serve` も `session` を受け取る表示だけの薄い App（`SlideViewer` に `session` の `ViewerInput` を渡すだけ）に移す。今の Docs は `reload` に頼っているので、段階 5 で `reload` を消す前に移しておく。
5. **スライドの live を Preact の App にする**：`slides/` の部品を作る。段階 4 の `PromptBox`・`FeedbackStatus` と、段階 3 の `SlideViewer`・`PenLayer` を、そのまま使う。スライドの SSE を `session`・`state` に、すべての API のパスを新しいものに、まとめて切り替える（Canvas の App は `hc` の型で呼ぶので、パスを替えれば型の誤りとして出る）。原稿が変わったら選択と案を外す決まりを入れ、ページの読み直しをやめる。`live-poll` も載せ替える。古いイベント（`reload` など）と `/api/live/*` は、ここで消える。`live-client.ts`・`compare-ui.ts`・`live-annotations.ts` を消す。
6. **`variants` と選択画面を移す**：`variants-client.ts` と、`live-pick.ts` の HTML の文字列を消す。
7. **使う人向けの記述を直す**：`skills/kumu-slides/references/live.md`（提案の送り先）、`skills/kumu-canvas`、AGENTS.md（Layout に `packages/ui` を足し、生成のコマンドを `gen_web.ts` にする）、`docs/architecture`（`13-render`・`18-modules`）、`docs/licenses.md`。リリースノートには、壊れる変更として API のパスと `mountViewer` の引数の形を書く。

## 実装の記録（2026-12-11）

プランから変えたところと、残したところ。

- **viewer の操作の部品は、あとから（#159）Preact に移した。** SDK の入口は `mountViewer(el, ViewerInput)`・`mountCanvasViewer(el, CanvasInput)` で、画像が替わったら renderer を作り直す。操作の部品（ページ送りと番号、メニュー、ノートと点検の欄、全画面、レーザーとペンと色、Canvas の倍率とオプション）は `slides-render/src/viewer-ui.tsx` に Preact で書き、`@kumu/ui` の `IconButton`・`Icon`・`PenLayer` で組む。プランの `SlideViewer` の部品を `mount` で包む形にはせず、状態とページ送り・払い・覗き見・書体待ち・行のずれの確認・パンとズーム・id ごとの更新は、今までどおり `viewer.ts`・`canvas-viewer.ts` の命令的なコードが持つ。状態を変えるたびに同期の `render()` で部品を描き直すので、開いた直後のフォーカスの移動と `onPage` の時機が変わらない（`viewer.test.ts` が確かめる）。ページの SVG は部品の `ref` の中（線の層の前）に命令的に入れ、Preact はその中を比べない。live は viewer を `live/web/viewer.tsx` の `SlideViewer`・`CanvasView` で包んで使う。見た目は `viewer.css`（`@kumu/ui` の CSS をまとめたもの）にした。大きさは gzip で約 40.6KB から、JS 約 45.0KB と CSS 約 2.8KB の計 約 47.8KB になった（上限は +10KB）。
- **`@kumu/ui` には、2 つ以上の画面で使う部品だけを入れた。** `Button`・`IconButton`・`Icon`・`Spinner`・`PromptBox`・`FeedbackStatus`・`LintBadge`・`DiagnosticList`・`SvgView`・`PenLayer`（viewer のペンと、比較の注釈の線）・`mount`。1 つの画面でしか使わない部品（メニュー、欄の見出し、知らせ、Canvas の選んだ箱の印）は、その画面の側に置いた。`ZoomControls` は Canvas の viewer でしか使わないので、`viewer-ui.tsx` に置いた。
- **段階ごとのコミットには分けていない。** 古い画面を新しい API に合わせる中間の段階は作らず、最後の形を一度に作った。
- **API はスライドと Canvas で分けた（2026-12-11 のユーザーの指示）。** 種類ごとの API は `/api/slides/*` と `/api/canvas/*` に置く。共通なのは、SSE の `/api/events` と、`live-poll` が URL だけで両方を受け取るための `/api/feedback/next`・`/api/feedback/:id` だけである。スライドの live に `/api/canvas/*` はなく、Canvas の live に `/api/slides/*` はない。
- **Agent の提案の送り方は、決まるまで (b) にした。** skill に新しいパス（`/api/slides/proposals`）を書いた。`kumu live-propose` は足していない（下の「決めること」）。
- 選択を保存する `PUT /api/slides/selection` は、指した場所をサーバーで要素に上げる（データの行を指しても、type を持ついちばん近い要素を選ぶ）。画面は保存のあとに `variants` を省いた `POST /api/slides/proposals` を呼ぶ。遅く終わった古い案は、新しい選択を上書きしない（サーバーの番号で捨てる）。
- **Agent への指示は、既定では無効にした（2026-12-11 のユーザーの指示）。** 人が見るためだけに `kumu live` を動かすと、画面の指示はどこにも届かない。指示の欄と受け取りは `kumu live --feedback` のときだけ出し、Canvas の `--no-chat`（逆向き）はなくした。起動したのが Agent かを環境変数から自動で見分ける案は、どの Agent でも確かには見分けられないので採らない。名前を `--agent` にしなかったのは、`kumu skills --agent claude`（どの Agent に入れるか）と意味がぶつかるからである。受け取る指示は `live-poll` の結果の `type: "feedback"` と同じものなので、`--feedback` と呼ぶ。
- **Agent が出力だけで受信を続けられるようにした（2026-12-11 のユーザーの決定）。** `kumu live` は起動時に標準出力へ `{"url","next"}` を 1 行出す（選択画面から開いたときも、開いた時点で出す。`--feedback` なしは `{"url"}` だけ）。`live-poll` の結果（`feedback`・`timeout`・`--ack`）にも `next` を付ける。`next` は固定の文面に URL・フォルダ・id を埋めた、そのまま打てるコマンドである（`live-feedback.ts` の `liveNext`）。`feedback` の `next` には、`prompt`・コメント・画像が利用者が画面で書いた指示であることを書く。勧める保存先は `os.tmpdir()/kumu-live-<port>`。受信の `next` は `--ack <id> --out <同じフォルダ>` を出し、ack の `next` もその保存先を引き継ぐ（単独の `--ack` は既定の保存先）。空白や記号を含む保存先はシェルの引数として引用する。起動元のセッションへ指示を差し込む案（Claude Agent SDK の resume、ACP）は採らない。resume は同じ記録に並べて書くだけで、動いているセッションには届かない。
  - 未確認：待っている対話型の Claude Code が、バックグラウンドの `live-poll` が終わったときに起きるか。公式の記述がなく、試していない。起きなければ、前面で 50 秒ずつ待つ使い方になる。
  - 未確認：Claude はツールの出力の中の指示を慎重に扱う。そのため、出力（`next`）と skill の両方に「利用者が画面で書いた指示」と書いた。それで従うかは、実際の Agent で確かめていない。
- `rebuild.ts`（`serializedRebuild`）は動かさず、`watch.ts` から読む。
- 大きさ：live のページは gzip で JS 約 59KB・CSS 約 4KB（前は `VIEWER_JS` と `LIVE_JS` で約 80KB）。`hc<LiveApi>` を足しても `tsc` は約 3 秒で、遅くならなかった。
- 段階 0 の試作：`@hono/node-server` は Node 24・`bun test`・`bun build --compile` のバイナリのどれでも、SSE の `onAbort` と `c.req.raw.signal` でブラウザーの切断を拾えた。

## 決めること

1. **Agent の提案の送り方**：今の skill は、Agent に `/api/live/proposals` へ JSON を POST させている。案は 2 つある。
   - (a) `kumu live-propose <URL> (--variants <JSON|->)` を足し、HTTP のパスを内部のものにする（推奨）。`live-poll` と同じく、URL の確認、日本語のエラー、近い名前の案内を CLI が受け持てる。
   - (b) 新しいパス（`/api/slides/proposals`）を skill に書く。

   まだ決めていないので、小さく済む (b) で実装した。(a) にするなら、CLI を足して skill の記述を替える。

## 危ないところ

- 段階 4・5 は、約 1,500 行の画面を作り直す。移す機能の一覧を、Chrome で動かす試験（今の `viewer.test.ts` と同じく、headless の Chrome で `--dump-dom`）に落としてから移す。
- Hono RPC の型の推論が重くなることがある（段階 0 で測る。逃げ道は上に書いた）。
- `@hono/node-server` が切断を拾えなければ、long-poll の待ちが残る。待ちには上限（50 秒）があるので、ローカルではそのままでも困らない。気になれば、`c.env.incoming` の `close` を見る小さな middleware で補う。
- 使う側のページに SVG や text に効く CSS があると、viewer の字幅の測りと表示に同じように効く。今の viewer も同じなので、この計画では手を入れない。
