# CLI の出力をエージェント向けに見直す（計画）

kumu の CLI を主に打つのは AI エージェント（[agent-first.md](agent-first.md)）。この計画は、`render` の画像の返し方と、エージェントが打ったときに迷う・読み違える CLI の振る舞いを見直す。全体を 1 つの issue・1 つの PR でまとめて入れる（項目ごとに分けない）。

## 1. `render` の既定を base64 の標準出力にするか

**結論: base64 は既定にしない。代わりに既定の書き出し先もやめ、`--out <フォルダ>` か `--base64` のどちらかを必ず渡させる（2-5）。** ライブラリ（`renderImages`）は、すでに `out` を渡さなければ base64 を返すので、変えない。

### 理由

- **エージェントは標準出力の base64 を画像として見られない。** Claude Code の Bash・Codex の shell は、標準出力を文字として渡す。base64 の文字列は、画像としてモデルに届かず、意味のない字として文脈を食う。画像を見るには、ファイルのパスを Read（Claude Code）・view_image（Codex）に渡す。今の `render --out` が返すパスの並びが、そのまま次の一手になる。
- **大きい。** gallery の 2 ページ（p2・p5）で、`render --base64` の出力は small 2.3 KB・medium 17 KB・large 42 KB。medium で 1 ページ約 8.5 KB なので、20 ページのデッキで約 170 KB になる。Claude Code は大きな出力（今回の調べで 36 KB）をファイルに逃がしてプレビューしか返さないので、数ページで全体が読めなくなる。
- **`--changed` と両立しない。** 変わったページだけを描くには、前の画像と印（`.kumu-render.json`）を置くフォルダが要る。既定を base64 にすると、直すたびに描き直して見るループ（kumu-slides スキルの手順）が、既定では使えなくなる。

### base64 が合う場面

画像をそのまま content block として返せる経路（MCP のツール、Agent SDK のカスタムツール、ブラウザー）。ここでは `renderImages(p, { fonts })` の戻り値 `{ page, mimeType, data }` が、MCP の画像の形（`{ type: "image", mimeType, data }`）にそのまま写せる。CLI でこの経路に渡すときだけ `--base64` を使う。kumu を MCP サーバーとして出すなら、そのときに既定を決め直す（今回はしない）。

### すること

- スキル（kumu-slides の render の節）に、「画像を見るときは `--out` のパスを Read に渡す。`--base64` は画像を content block で返せる経路（MCP・SDK のツール）に渡すときだけ」と 1 行足す。エージェントが `--base64` を「エージェント向け」と読んで選ばないように。

## 2. ほかに直すもの（優先順）

調べた振る舞いは、`bun packages/slides/src/cli.ts` で打って確かめた。

### 2-1. `--help`・`-h`・`help` で USAGE を出し、0 で終わる

- 今: `kumu --help` は `--help の値がない` で止まる（`--` で始まるので値を取るオプションとして読む）。`kumu -h`・`kumu help` は USAGE を出すが、エラーとして 1 で終わる。エージェントは最初に `--help` を打つことが多く、最初の一手で誤ったエラーを読む。
- 直す: `parse` の前に `--help`・`-h`・`help` を見て、USAGE を標準出力に出し 0 で終わる。引数なしの `kumu` は、USAGE を標準エラーに出し、動かせなかったものとして扱う（2-4 の 2 で終わる）。
- 箇所: `packages/slides/src/cli.ts`（`main` の頭）、`packages/docs/src/cli.ts`（同じ扱い）。`cli-args.test.ts` に 3 つの形を足す。

### 2-2. 知らないコマンドは近い名前で止め、足りない引数はそのコマンドの行だけ出す

- 今: `kumu rendr deck.json` も `kumu render`（引数なし）も、USAGE の全体（約 40 行）を出して 1 で終わる。何が誤りかを書かない。agent-first.md の「知らないものは近い名前を添えて止める」に合っていない。
- 直す: 知らないコマンドは `nearKey` で `知らないコマンド: rendr（render のことなら、そう書く）` にする。`need` で足りないときは、USAGE からそのコマンドの行（と続く説明の行）だけを抜いて出す。
- 箇所: `cli.ts` の `default:` と `need`。USAGE の行を引く小さな関数を 1 つ足し、テストで全コマンドの行が引けることを確かめる。

### 2-3. コマンドに関係ないオプションで止める

- 今: `checkFlags` は全コマンドの和集合で見るだけ（`// shortcut:` のとおり）。`kumu render deck.json --lossless --tolerance 3` も `kumu html deck.json --base64` も、黙って捨てて 0 で終わる。エージェントは渡したつもりのまま進む（例: thumbnails の `--lossless` を render に渡し、可逆の画像だと思う）。
- 直す: コマンドごとに受け取るオプションの一覧を持ち、ほかは `--lossless は thumbnails のオプション（render では使えない）` で止める。組むときの値（`--copyright` など、環境変数でも渡すもの）は、組むコマンドすべてで受ける。環境変数から埋めた値は止めない（agent-first.md の「環境変数は使わないコマンドを止めない」）。今の `--changed` の個別の検査は、この一覧に吸わせて消す。
- 引数と環境変数を分ける: 今の `parse` は、引数で渡した値と環境変数から埋めた値を同じ `flags` に入れるので、`checkFlags` では見分けられない。`parse` は argv だけを読むようにし、環境変数で埋めるのは `checkFlags` の後に回す（docs に渡す経路は argv を読み直すので変わらない）。
- 箇所: `cli.ts` の `BOOLS`・`VALUES`・`parse`・`checkFlags`。`cli-args.test.ts` で、一覧と USAGE の各コマンドの行を照らす。同じ値で両方の向きを確かめる: `KUMU_COPYRIGHT` を入れたまま `kumu schema` は通り、`kumu schema --copyright x` は止まる。
- USAGE とスキルの説明: 組むときの値を、どのコマンドが受けるかを書く。今の USAGE の「組むときの値」の節は、受けるコマンドを書いていない。スキルは「すべてのコマンドに渡す」と書いており、変えた後はその通りに打つと止まる:
  - kumu-slides の SKILL.md（「pass the same `--components` to every command」）: `--components` を受けるコマンド（`schema`・`lint`・`requests`・`render`・`html`・`serve`・`upgrade`・`new`・`plan`・`build`・`compare`）を並べ、`pages`・`thumbnails`・`inspect` には渡さないと書く。`KUMU_COMPONENTS` を 1 度入れる道は、環境変数を止めないので、そのまま残す。
  - kumu-slides-custom-components の SKILL.md は、すでにコマンドを並べているので、一覧が CLI とそろっているかだけ確かめる。
  - `--copyright`・`--company` の節（「Every render command」と、そろえるコマンドの並び）も、受けるコマンドの一覧と照らす。
  - 例のコマンドを打つだけでは、説明の文の誤りは見つからない。スキルの中の `every command`・`all commands` などの言い回しを grep し、1 つずつ直す。

### 2-4. 終了コードを「点検で問題が出た」と「動かせなかった」で分ける

- 今: `lint` の要修正も、JSON が読めない・ファイルがない・トークンがないも、すべて 1。エージェントは終了コードだけでは「直す対象がデッキの中身か、コマンドの打ち方か」を分けられない。
- 直す: 0 = 成功（`--help`・`-h`・`help` を含む）、1 = 点検の結果に要修正がある（`lint`・docs の `check`・`lint`）、2 = 動かせなかった（`OdError`・`ApiError`・想定外の例外。引数なし・知らないコマンド・足りない引数・知らないオプションもここ）。0 以外で止めるスクリプトは変わらない。
- 箇所: 両 CLI の末尾の `catch`。スキル（kumu-slides・kumu-docs）の「exit code 1」の記述に 2 を足す。
- テスト: 終了コードを決めるのは `main` の外の `catch` なので、`main` を呼ぶ今のテストでは見えない。`spawnSync` で CLI のプロセスを起こし（docs の `cli.test.ts` と同じやり方）、0・1・2 のそれぞれを 1 つずつ確かめる。

### 2-5. ファイルを書くコマンドは `--out` を必須にする

- 今: `--out` を省くと、打った場所（cwd）の決まった名前に書く。`render` は `render/`、`thumbnails` は `thumbnails/`、`compare` は `compare/`、`html` は `./index.html`。`inspect` だけが `--out` を求める。
- 困ること:
  - **別のデッキの画像を壊す。** 同じ場所で 2 つのデッキを `--out` なしで描くと、同じ `render/` に書く。27 ページのデッキ A の後に 3 ページのデッキ B を `--changed` で描くと、印にある A の p-04 以降を「ページが減って余った画像」として消す（`renderChanged`）。前に描いた画像を、エージェントは自分のデッキのものと思って見る。
  - **利用者のファイルを上書きする。** `html` は cwd の `index.html` を黙って上書きする。エージェントの cwd は、たいていリポジトリの頭。
  - **cwd が変わると黙って別の場所になる。** `--changed` の印が見つからず全ページを描き、古い画像が前の場所に残る。
- 直す: `render`・`thumbnails`・`html`・`compare` は、`--out` がなければ止める。`render`・`thumbnails` は `--out` か `--base64` のちょうど 1 つを求め、両方あっても止める（今は `--base64` が勝って `--out` を黙って捨てるので、保存したつもりで画像のファイルがない）。メッセージは直し方まで書く: `render は書き出すフォルダを --out <フォルダ> で渡す（例: --out render。前に描いたときから変わったページだけを描くなら --out render --changed。画像を MCP・SDK のツールで返すなら --out を外して --base64）`。`inspect` の今のメッセージも同じ形にそろえる。
- 止める時点: custom components・デッキ・書体・画像を読む前と、Google を呼ぶ前に止める。今の既定値の箇所（`renderChanged` に渡すところ）で止めると、デッキと書体を読んだ後になり、書体を取れない環境では `--out` の案内に届かない。各 `case` の頭でも遅い。`--components`（`KUMU_COMPONENTS` を含む）のモジュールは `switch` の前の `componentsArg()` で読むので、`KUMU_COMPONENTS` に壊れたパスがあると、`--out` の案内より先にモジュールの誤りが出る。出力先の検査は、`checkFlags` の直後、`componentsArg()` より前に置く。今の `--changed` と `--base64` の組み合わせの検査も、同じ関数に入れる。
- 打つ手間は 1 つ増えるが、スキルの例はすでに `--out` を毎回書いており、USAGE も `(--out <フォルダ> [--changed] | --base64)` と必須に読める形で書いている。
- 箇所: `cli.ts` の `?? "render"`・`?? "thumbnails"`・`?? "compare"`・`?? "."` と、render の `--changed`・`--base64` の検査を、出力先を確かめる 1 つの関数に替える。スキルの例で `--out` を省いているものがないか確かめる。
- テスト: `--out` なし・`--out` と `--base64` の両方で止まること。止まるのが先であることは、次の 3 つで `--out` の誤りが出ること、フォルダを作っていないことで確かめる: ないデッキのファイル（`kumu render missing.json`）、トークンのない `thumbnails`、`KUMU_COMPONENTS` にないモジュールのパスを入れた `kumu render missing.json`。

### 2-6. `render` の出力の形をそろえ、パスを絶対にする

- 今: `render --out` は `--changed` があれば `{rendered, unchanged, removed}`、なければパスの並び。フラグで形が変わるので、スキルに 2 つの形を書いている。パスは `--out` に渡した形のまま（相対）で、Claude Code の Read は絶対パスを求める。
- 直す: `render --out` は常に `{rendered, unchanged, removed}` を返す（`--changed` なしでは後ろの 2 つが空）。CLI で `--out` を `resolve` してから渡し、`render`・`thumbnails`・`html`・`compare`・`inspect` が出すパスを絶対にする。`.kumu-render.json` の印はファイル名だけを鍵にしているので、相対から絶対に替えても描き直しは起きない。
- 箇所: `cli.ts` の各 `case`。`render.test.ts` など、出力のパスを見るテスト。スキルの例（`render/p-01.webp` → 絶対パス）。出力の形を変えるので、リリースノートに書く。

## 3. しないこと

- `--out` を省いたときの既定を、デッキごとの一時フォルダ（`<OS の一時フォルダ>/kumu/<deck.json のハッシュ>/…`）にする: デッキ同士の衝突と cwd への書き込みは防げるが、エージェントの作業フォルダの外になり、読み書きに許可を求められたり sandbox で書けなかったりする。利用者が `html` の結果や `compare` の保存を探す手がかりも応答の中だけになる。2-5 で `--out` を必須にする。
- `serve` を画面のない環境で開かないようにする: エージェントが `serve` を打つと、止まらずにツールの呼び出しを塞ぐ。スキルは、利用者に渡すコマンドとして書いているので、CLI は変えない。
- エラーの JSON 出力（`--json` で `{error, hint}`）: 今の `OdError` の日本語は直し方まで書いており、2-4 の終了コードで十分に分けられる。困る例が出たら考える。
- `compare` の許容超えで 0 以外で終わる: 描画の調整に使う道具で、出力の JSON を読む前提。

## 4. 進め方

- 全体を 1 つの PR にする。項目の間に依存があるので、ばらばらに入れると途中の版でスキルと CLI が食い違う（2-3・2-5 はスキルの説明と同時に変える必要があり、1 のスキルの 1 行は 2-6 で render の節を書き直すときに入れる）。
- PR の中のコミットは、2-4 → 2-1 → 2-2 → 2-3 → 2-5 → 2-6 → スキルと agent-first.md の順に分ける。2-1・2-2 は 2-4 の終了コード 2 を使うので、2-4 を先にする。レビューしやすくするためで、途中のコミットで `bun test` が通らなくてもよい。PR の最後で `bun test`・`bunx tsc --noEmit -p .` を通し、出力の形と入口を変えるので `bun run test:node` も通す。
- 入れる前に、スキル（kumu-slides・kumu-slides-custom-components・kumu-docs）と README の例のコマンドを全部打って確かめる。2-3・2-5 は、今は通る打ち方を止めるので、説明の文（どのコマンドに何を渡すか）も直す。
- 2-3・2-5・2-6 は、打てていた形を止めるか、出力の形を変えるので、リリースノートに書く。
- 名前・メッセージは [agent-first.md](agent-first.md) に照らす。2-4 の終了コードと、1 の「画像はファイルで返す」は、agent-first.md の「エラーと出力」に決まりとして足す。
