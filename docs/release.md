# リリース（#8）

## 次回のリリースノート

- 非互換（live）　ファイルを省略した `kumu live` は選択画面を `/` に残す。スライド、Canvas、文書の URL は順に `/slides`、`/canvas`、`/docs`。イベントと指示の API も形式ごとに分けた。外部 Agent の `live-poll` には形式を含む URL が必要になる。
- スライドの編集画面は明るい配色に変わり、サイドバーの開閉と一覧表示に対応した。チャットではデッキ内の複数ページをまとめて編集し、1 回で元に戻せる。送信時に全ページの原稿と表示中のページ番号を Claude に渡す。
- 空のフォルダでもスライドと Canvas を新規作成できる。スライドはツールバーから右側にチャットを開き、Canvas は左上のタイトルの下に表示する。チャットの入力枠でモデルと、対応するモデルでは思考量を選択できる。既定では送信時に原稿と指示を Claude Agent SDK に渡す。調べ物には Claude に設定済みのユーザー・ローカルスコープの MCP と Web 検索を使える。SDK が確認を求める操作は、チャットで引数を見て個別に許可・拒否できる。`--feedback` は引き続き外部 Agent 用。詳しくは [Slides](../skills/kumu-slides/SKILL.md)・[Canvas](../skills/kumu-canvas/SKILL.md) を参照。

- Canvas は文字の折り返し、箱の寸法、表やグラフの描画をホワイトボード専用にした。同じ原稿でも配置が変わる。ライブ更新では、移動だけの箱は中身を描き直さない。印や文字が収まらない幅や列を超える固定幅にはエラーを返す。
- 非互換（Canvas ライブラリ）　`CanvasScene` はビューアー用の描画データになり、`CANVAS_FORMAT`、`format`、`textLayout` とコンパイル設定の `company`・`logWarnings` を削除した。独自の composer が展開できるのは 7 種類の箱と箱内の `text`・`tag`・`row`・`stack`・`grid`。原稿は引き続き `canvas/v1` で書く。

- Slides・Docs の `new` と `apply` で、原稿の `description` を Google Drive のファイルの説明に反映し、`properties` に `kumu_api_version` と `kumu_revision` を記録する。Docs は `kumu_source_hash` も記録し、原稿と文書の本文が一致して説明だけを変えた場合は本文を組み直さない。公開プロパティの更新が失敗しても編集検知用の記録を残す。ページハッシュと編集検知用の `appProperties` のキーは変わらない。詳しくは [Slides](../skills/kumu-slides/references/google-slides.md#drive-metadata)・[Docs](../skills/kumu-docs/references/doc-json.md) を参照。

- Google の既存ファイルを更新する `kumu build` を `kumu apply`、`kumu-docs build` を `kumu-docs apply` に改めた（非互換）。旧名は新しい名前を案内して止まる。スライドの `plan` は書き込まずに変更予定を示し、`apply` は実行時の差分を反映する。文書の `apply` は通常、本文を置き換える。新規作成は従来どおり `new`。この改名で共有設定や画面での修正・コメントの確認方法は変わらない。

- 非互換（Google への書き出し先）: deck.json・doc.json に書き出し先 `"remote": {"google": {"fileId": "<ID>"}}` を足し、`kumu plan`・`kumu apply`・`kumu-docs apply` はデッキ・文書の ID をここから読むようにした。従来の `publish.google.fileId` を書いた原稿では、ID を保ったまま最上位のキーを `remote` に変更する。旧キーのままでは止まる。
  - `<デッキ>`・`<文書>` の位置引数をなくした。`kumu plan|build <デッキ> deck.json` は `kumu plan|apply deck.json`、`kumu-docs build <文書> [doc.json]` は `kumu-docs apply [doc.json]` になった。`plan`・`apply` に ID・URL を渡すと、deck.json・doc.json に書く `"fileId"` の値（URL なら取り出した ID）を示して止まる。`remote.google` がなければ、`kumu new` で作るか ID を書くように示して止まる。
  - `kumu new`・`kumu-docs new` は、作ったデッキ・文書の ID を `remote.google.fileId` に書き戻す（書く直前に読み直し、ほかのキー・字下げ・末尾の改行を保つ。書けなければ作ったものは残して、手で足す値を警告に出す）。`remote.google` がすでにあれば、作る前に止まる。`kumu new`・`plan`・`apply` は deck.json（`kind: deck`）だけを受ける（ページのファイル 1 つは deck.json の `pages` に並べる）。読むのは一番外の deck.json の `remote` だけ。
  - `plan`・`apply` は Google Slides の読み込み中に `remote.google.fileId` が変わると更新前に止まる。Slides・Docs の `new` は、書き戻す時点で `remote` が編集中で形式が合わない場合も、その内容を保ち、作成済みの ID を警告に出す。
  - スライドの組むページの選び方を、ページ・入れ子のデッキ・テーマ・要素のファイルの位置引数から、`--pages <番号>,…`（`kumu pages`・`lint`・`render` と同じ番号）に変えた。ファイルでは選べなくなった。元のページを選ぶと、それを base にした spotlight のページも今と同じく自動で入り、plan・apply の出力の `selected` に `spotlightOf` として出る。base がデッキに並んでいない spotlight は、spotlight のページの番号で選ぶ。plan・apply の出力に、書き換えるデッキの `title`・`url` と、`--pages` なら選んだページの番号・ファイル・題（`selected`）を足した。
  - `kumu init`（文書）は `remote` を写さない（写すと、新しい文書の apply がテンプレートの文書を書き換える）。手でフォルダを複製したときは `fileId` も付いてくるので、`new` の前に `remote.google` を消す。
  - 書き出し用の入力ファイルは、大文字・小文字を問わず `.json` の拡張子を必要とする。`new` でも Google に作る前に確かめる。`--pages` の書式と範囲も、Google に接続する前に確かめる。
  - `fileId()`（URL から ID を取り出す）は `@kumu/google` から `@kumu/core/remote` に移した（内部のパッケージだけ。公開の入口は変わらない）。
  - ページハッシュと appProperties のキーは変わらない（`remote` はページの要求に入らない）。`docs/architecture/` はコマンドの例と説明を直したページのハッシュが変わる。

- 非互換（出典と事実の台帳）: 台帳の説明を kumu-slides から新しいスキル [kumu-refs](../skills/kumu-refs/SKILL.md) に移し、Docs でも台帳を読めるようにした。調べ物の段階で kumu-refs だけを読んで台帳を書き、資料は台帳を指す 1 行を足すだけで点検と照合を受け継ぐ。移行のコードは置かない（古い名前は新しい名前を示して止まる）。変更は次のとおり。
  - 台帳の形: `apiVersion: "references/v1"`・`kind: "references"` を `refs/v1`・`refs` に、出典のキー `references` を `sources` に変えた。事実の `status`（`unverified`・`checked`・`verified`）をやめ、照合した日 `verifiedAt` にした（無ければ未照合。`verifiedAt` が根拠の出典の `checkedAt` より古ければ `ref/unverified-fact`）。根拠の原文を出典ごとに写す `basis.quotes` を足した（キーは `basis.refs` の ID だけ）。
  - 資料から台帳を指すキーを `refs`（台帳ファイル 1 つへの相対パス）にした。deck.json の `references_file` と、deck.json に直接書く `references`・`facts` はなくした。直接書いていた分は台帳ファイルに移す。
  - ページの出典の行 `source` を `citation` に、テーマの版面のかたまり `source` を `citation` に、doc.json の雛形照合の元文書 `source` を `original` に変えた。lint の `ref/no-source` を `ref/no-citation` に、`ref/source-link` を `ref/citation-link` に改名した（suppress に書いた規則 ID も直す）。
  - 新しい規則 `ref/no-facts`（warn）: 台帳を指す資料で、数字のあるページ・節に事実の紐付けがない。`ref/unbacked-number` とともに、その数字を claim に持つ事実を候補として出す（ID・claim・出典の題。数字ごとに 3 件まで）。これまで `factIds` のないページは台帳の全事実と数字を照らすだけで、照合の規則を飛ばしていた。
  - Docs: doc.json の `refs` と、見出しのすぐ下の `<!-- facts: F1 F2 -->` で節に事実を紐付け、`kumu lint doc.json [--external]` が Slides と同じ ref 規則を節ごとに出す。`kumu check` は照合に使った doc.json から出し、照合しなかったときは「事実の検査をしなかった」と出す。`kumu refs-dump doc.json` で節の本文を並べる。文書の IR のブロック `source` は `citation` になった。
  - `kumu refs-merge <台帳>… --out refs.json` を足した（同じ ID で中身が違えば何も書かずに止まる。相対パスの location を出力先から見た形に書き直す）。`kumu refs-dump` は台帳だけ・doc.json も受け取り、`basis.quotes` を出す。`kumu refs-search` は refs/v1 のファイルだけを読む。`kumu schema refs` で台帳の JSON Schema を出す。
  - ページの見た目と要求は変わらない（ページハッシュと appProperties のキーは同じ）。どの事実も使わない出典の警告（直接書いた台帳だけに出ていたもの）はなくなった。

- スライドの lint に `text/halfwidth-paren`（和文に接するか和文を囲む半角の括弧。`len(x)` のような語の直後の括弧は数えない）を足し、`text/punct-space` が「・」の前後のスペースも出すようにした（kumu-docs と Canvas の lint も同じ `text/punct-space` を使う）。kumu-slides スキルの [design-principles.md](../skills/kumu-slides/references/design-principles.md) に、意味の違う線を見分けられるように描くこと（例: データを写す線と問い合わせる線）、比べる図の骨組み、流れの向きと番号の矢印、ロゴと接続の書き方、提供ステージの札の置き場所、囲みとコードの見出し、グラフの尺度、日本語の改行と表記を足した。前の版で warn のなかったデッキにも warn が出ることがある（exit code は変わらない）。ページハッシュと appProperties のキーは変わらない。
- スライドの表紙（`type: "cover"`）の `kicker` を省けるようにした（これまでは必須）。省いた表紙は `"kicker": ""` と同じ要求になり、枠を組まない。既存のデッキのページハッシュと appProperties のキーは変わらない。
- スライドの lint に、ai-desktools の旧 lint にあった見た目の点検を移した（warn）。`structure/kicker-overuse`（章の名前でないキッカーが本文の半分を超える）、`structure/panel-band-overuse`（本文の下の淡色の帯が本文の半分を超える）、`layout/bottom-gap`（本文の下の 1.0 in 以上の空き）、`layout/box-bottom-gap`（塗りの箱の中の下の 0.6 in 以上の空き）、`layout/column-misalign`（隣り合う列の箱の上端・下端の 0.03〜1.0 in のずれ）、`layout/line-grid`（線で組んだ格子）。`structure/takeaway-repeat` はリードの言い直しも出す。あわせて、`layout/size-step`（太さと色の同じ文字の 1.25 倍未満の大きさ。ページの中とページをまたいで）、`layout/line-length`（全角 40 字を超える行）、`layout/large-text-wrap`（20pt 以上の文字が 2 行以上）、`text/repeated-label`（同じ文がページに 3 か所以上）、`structure/kicker-repeat`（見出しの語をくり返すキッカー）を足した。kumu-slides スキルに、指示で上書きできるデザインの原則 [design-principles.md](../skills/kumu-slides/references/design-principles.md) と、文字の大きさの段・数字・キッカーと結論バンド・列のそろえ方の [visual-design.md](../skills/kumu-slides/references/visual-design.md) を足した。前の版で warn のなかったデッキにも warn が出ることがある（exit code は変わらない）。ページハッシュと appProperties のキーは変わらない。
- 非互換（live）: `kumu live`・`kumu-docs serve` のサーバーを Hono（`@hono/node-server`）に、画面を Preact に作り直した。保存してもページを読み直さず、SSE の `session`（表示のデータ）と `state`（選択・開いている案・元に戻せる変更・指示の状態）を接続のたびに丸ごと受け取って描き直す。Host と Origin の確認をページ・SSE を含むすべてのルートにかけ、`kumu-docs serve` にもかける。API のパスは `/api/live/*` から、スライドと Canvas で分けた形に変えた（旧パスの別名は置かない）。スライドは `/api/slides/inspect`・`/api/slides/proposals`（`POST /api/live/variants` は、`variants` を省いた `POST /api/slides/proposals` になった）・`/api/slides/proposals/<id>`・`/api/slides/selection`（保存は `PUT`）・`/api/slides/apply`・`/api/slides/undo`・`/api/slides/feedback`、Canvas は `/api/canvas/feedback`。どちらにも共通なのは、SSE の `/api/events` と、`live-poll` が使う `/api/feedback/next`・`/api/feedback/<id>`（状態は `PATCH`）である。`/api/live/state`・`/events`・`/reload.js`・`/live.js` はなくした。`live-poll` は新しいパスを使うので、同じ版の `kumu live` と使う。開いている案と選択は、その原稿のファイルが保存で変わると閉じる。ファイルなしの `kumu live` の選択画面は、選んだあとポートを開き直さずに本来の live に替わる。Agent への指示（スライドの指示の欄・コメント・手書き、Canvas のチャット欄と箱の選択、`live-poll` が読む受け取り）は、既定では出さず、`--feedback` を付けたときだけ有効にする。Canvas の `--no-chat` はなくした（付けなければ同じ動き）。`--feedback` で起動すると、標準出力に `{"url","next"}` を 1 行出し、`live-poll` の結果にも、次に打つコマンドを埋めた `next` を付ける。使い方は [Live Mode](../skills/kumu-slides/references/live.md)。ページハッシュと appProperties のキーは変わらない。
- 非互換（viewer）: `mountViewer(root, scene, { diagnostics, suppressed, ... })` を `mountViewer(root, { deck, images?, diagnostics?, suppressed?, webFonts? }, { renderer?, start?, onPage?, onDiagnostics? })` に、`viewer.update(scene, diagnostics?, suppressed?)` を `viewer.update(input)` に、`mountCanvasViewer(el, canvas, options)` を `mountCanvasViewer(el, { canvas, images? }, options)` に変えた。入力は `kumu html` の index.html が埋め込む JSON と同じ形である。`renderer` を渡さないと入力の `images` で描き、`update` で画像が替われば描く部品を作り直す（同じ参照のまま中身だけが替わっても古い SVG を出さない）。`update` は入力を丸ごと置き換えるので、点検の結果も渡し直す。使い方は [frontend](../skills/kumu-slides/references/frontend.md#viewer-and-renderer)・[Canvas](../skills/kumu-canvas/SKILL.md)。
- 非互換（viewer の見た目）: `mountViewer`・`mountCanvasViewer` の操作の部品（ページ送りと番号、メニュー、ノートと点検の欄、全画面、レーザーとペンと色、Canvas の倍率とオプション）を Preact と `@kumu/ui` の部品で作り直し、見た目を `@mats16/kumu/viewer.css` に移した。SDK を使うページは JS と一緒にこの CSS を読む（読まないと操作の部品に見た目が付かず、viewer が親を満たさない）。CSS はファイルで読むので、使う側の CSP に `'unsafe-inline'` は要らない。`kumu html` の index.html は同じ CSS を `<style>` に入れ、CSP は今と同じく sha256 にする。root には `kumu-viewer`（Canvas は中に `kumu-canvas`）の class を付け、高さの 100% も CSS で付けるので、root に直接書いた高さが勝つ。Canvas の縮小・拡大は文字から線のアイコンに替えた。操作・キー・払い・`onPage` の時機は変わらない。viewer の JS と CSS の大きさは gzip で約 40.6KB から約 47.8KB になった。使い方は [frontend](../skills/kumu-slides/references/frontend.md)。ページハッシュと appProperties のキーは変わらない。
- `kumu variants` の比較 HTML の中の JSON の要素を `#kumu-compare-data` から `#kumu-boot` に、描く先を `#kumu-root` から `#app` に変えた（比べ方とキーは変わらない）。
- 同梱する依存に `hono`・`@hono/node-server`・`preact`（どれも MIT）を足した。
- 非互換: v0.6.0 の `kumu fact-dump` を `kumu refs-dump` に、`kumu fact-search` を `kumu refs-search` に改名した。旧名の別名は置かない（旧名は知らないコマンドとして止まる）。`refs` は台帳（`references/v1` の出典と事実）の略で、`ref/*` の規則と同じ範囲を指す。照合や検索の手順（ai-desktools の子のプロンプトなど）は書き換えが要る。`refs-search` は、同じ手元のファイル（絶対パス・`~/`・`file://`、台帳のフォルダから在る相対パス）を出典にした記録も台帳をまたいで 1 行にまとめる。使い方は [kumu-refs](../skills/kumu-refs/SKILL.md) を参照。ページハッシュと appProperties のキーは変わらない。
- 非互換（スライド）: `kumu serve deck.json` を `kumu live` に統合した。`live` は左にページの一覧、中央に選んだページ、右に案・指示・点検の欄を置くスライドの編集画面になり、要素をクリックで選ぶ（`V` の選択モードはなくした）。案は右の欄に並び、選んだ案を中央のページで見比べて採用・元に戻す・コメント・手書き・Agent への指示ができる。選んだ要素の枠は塗らない（案の本来の色を見せる）。live の画面は書体を埋め込まず Google Fonts から読む（オフラインでは代わりの書体。行は手元の書体のファイルで決める）。案を出す時間はデッキ 46 ページで約 3.8 秒から約 1 秒になった。`serve` で見ていたビューアーは「▶ スライドショー」（⌘/Ctrl+Enter）でウィンドウの中に、横の ▾ の「全画面で開始」で全画面に開き、Esc で編集画面に戻る。文書の `kumu serve doc.json` は変わらない。使い方は [Slides](../skills/kumu-slides/SKILL.md)。ページハッシュと appProperties のキーは変わらない。
- 非互換（Canvas）: `serve` を `live` に置き換え、画面から選択した箱と指示を `live-poll` で受け取れるようにした。node の組み込み部品を card・stat・code・table・image・gantt・bars に絞り、幅を省いた card は文字に合わせる（画像付きは既定幅を維持）。HTML は画像を埋め込み、書体を Google Fonts から読み込むため、オフラインでは代替書体になる。`htmlCanvas` の `fontsDir` オプションを削除した。使い方は [Canvas](../skills/kumu-canvas/SKILL.md) を参照。Slides の要求・ページハッシュ・appProperties は変わらない。

- 非互換（スライドの見た目）: テーマの角丸半径 `cornerRadius` の既定値は 0.1 in（7.2 pt）。半径を指定していないカード・塗りのある箱などに反映され、明示した半径・四角・ピルは変わらない。影響するページの要求とハッシュが変わるため、apply が進むと該当ページを 1 度組み直し、そのページのコメントは付け先を失う。通常の apply は未解決コメントや手動編集を検出すると置き換える前に停止する。appProperties のキーは変わらない。
- CLI のユーザー設定ファイル `$KUMU_HOME/config.json`（既定 `~/.kumu/config.json`）を追加した。優先順位は引数・環境変数・設定ファイル・既定値。doctor は設定の誤りと値の出どころを診断する。使い方は [user settings](../skills/kumu-slides/references/install.md#user-settings)。ライブラリ・ページハッシュ・appProperties のキーは変わらない。

- 非互換: キャッシュと実行状態を `KUMU_HOME`（既定 `~/.kumu`）へ集約した（#137）。フォントは `cache/fonts`、Iconify PNG と確認済み一覧は `cache/icons`、仮 PNG は `cache/fit`、配置済み画像 URL は `cache/slides/<プレゼンテーション ID>/images.json`、サムネイル取得の待機記録は `state/thumbnails-pace` に置く。旧 `~/.cache/kumu/fonts` は読まず、最初の描画で再取得する（旧フォルダは削除可）。`/tmp/slides_*` の `changed.json` 出力・`shots.json` 削除と Python 版とのファイル共有を廃止した。キャッシュを消すときは `~/.kumu/cache`（独自ルートなら `$KUMU_HOME/cache`）だけを削除できる。Iconify の図柄更新も `cache/icons` の削除で再取得する。使い方は [Slides](../skills/kumu-slides/SKILL.md)・[Docs](../skills/kumu-docs/SKILL.md) を参照。ページハッシュと Google の appProperties キーは変わらない。

- curl で入れるインストーラー `install.sh` をリリースに付けた（[使い方](../skills/kumu-slides/references/install.md#standalone-installer)）。OS・CPU を見て単体バイナリを選び、`SHA256SUMS` で確かめてから `~/.local/bin/kumu`（`KUMU_INSTALL_DIR`）に置く。版は `KUMU_VERSION` で選べる。
- `kumu update` を足した。入れた経路を実行ファイルの場所から見分け、単体バイナリは GitHub Releases の最新の正式な版を `SHA256SUMS` で確かめて置き換え、npm・bun・uv・pipx・venv の pip はそのコマンドを動かす。npx・bunx・uvx・プロジェクトの依存では直し方を示して止める。
- `kumu update` は、venv の外に pip で入れた wheel を、実行ファイルの prefix の `lib`・`lib64` 内にある Python の `RECORD` が実行ファイルを指すかで見分け、置き換えずに止める（#134）。所有する Python と、pip の更新・削除の対象がその配布物だけになることの確認を求め、未確認の更新コマンドは示さない（`--prefix` だけでは別のインストールが削除され得る）。これまでは単体バイナリとして置き換え、pip の記録の版が古いまま残っていた。同じフォルダの単体バイナリは、そのファイルを指す RECORD がなければこれまでどおり置き換える。
- スライドにデッキ単位の参照管理と事実台帳を追加した。出典・導出元・公開可否・確認状態を明示入力から検証し、lint と HTML プレビューに 7 規則を追加する。使い方は [kumu-refs](../skills/kumu-refs/SKILL.md) を参照。既存の文字列 source のページ要求・ハッシュと appProperties は変わらない。`docs/architecture/` はラベル統一と補足の整理で 10 ページのハッシュが変わり、次回の apply でそのページのコメント位置が外れる。
- 結論バンド（`takeaway`）の帯と文字をグループにまとめ、Google Slides で一緒に動くようにした。あわせて、行間 115% の増分を最終行の下にも足す Google の中央寄せで字が約 1〜1.5 pt 上に寄っていたのを、文字の枠の上端をその分下げて帯の中央にそろえた。結論バンドのあるページの要求とハッシュが変わり、既存 Google デッキでは次の apply で該当ページを 1 度組み直す（コメントの位置は外れる）。appProperties のキーは変わらない。
- Slides・Docs 共通の数値検出を修正し、`M2M` 内の `2M` を除外する。和文直後の数字と全角数字は維持し、通貨は小数・複数桁をまとめて検出し、文末の約物を除外する。事実照合では符号と通貨の桁・単位を保持する。

- slides・docs のインライン強調は `<mark>…</mark>`（地に合う強調色＋太字、背景塗りなし）で書く。不正な強調タグ、未対応の HTML 装飾タグは修正方法を示して止める。見出しなど記法を読まないスライドの欄も強調記法を拒否する。強調の描画・ページハッシュ・Google への出力要求・appProperties は変わらない。書き方は [slides](../skills/kumu-slides/references/authoring.md#markup)・[docs](../skills/kumu-docs/references/doc-json.md#body) を参照。
- 非互換（スライドのみ）: デッキのテーマ指定を用途別の排他キー `theme`（直書き）・`theme_name`（名前）・`theme_file`（パス）に分けた。旧 `theme: "navy"` は `theme_name: "navy"` に変更する。複数キーは内側のデッキでもエラーにする。API も `theme`（直書き）・`themeName`・`themeFile` のうち 1 つだけを受ける。ファイルのパスは deck.json 基準、直書き内の画像も deck.json 基準（値渡しは fs.cwd() 基準）。`inline` は直書き専用の予約名。既存 Google デッキは同じ URL のままテーマを切り替えられ、名前だけの変更も目印を同期する。組み込みテーマのページ要求・ハッシュは変わらない。
- 非互換（スライドのみ）: `--theme-file`・`KUMU_THEME_FILE`・`LoadOptions.themeFiles` を削除し、探索フォルダの `--theme-dir`・`KUMU_THEME_DIR`・`LoadOptions.themeDirs` に改めた。相対フォルダは cwd 基準。単独ファイルは `theme_file` に書く。旧環境変数を検出・移行する処理はない。文書（kumu-docs）の `--theme-file`・`KUMU_DOCS_THEME_FILE` は引き続き使う。書式は [themes.md](../skills/kumu-slides/references/themes.md)。
- Google 出力で 100% 未満の行間と段落ごとの行間をそのまま保つ。Google の状態から描くときは、画像の切り抜きと、グループ内も含めた図形・文字の回転・反転・せん断を保つ。
- Google に書けない読み込み済みの状態（画像の切り抜き、平行移動以外の表の変形、複数の子を持つグループ内の表）は、再エンコードで要求を返す前に対処方法付きで止める。子が 1 つのグループは展開し、表への平行移動も受け付ける。これらの手元での描画は維持する。
- 存在しないページへの内部リンクは、ブラウザー向けのコンパイルでも元の JSON の場所を示して止める。
- 非互換（型だけ）: composer の `BuiltinElementJson` が入れ子の値（card の items、table の rows、flow の nodes など）の型も確かめるようになった。型の検査を通していた composer に、tsc の誤りが出ることがある。組む結果は変わらない。
- 非互換: Node の入口（`@mats16/kumu`）は組む・描く・HTML・Google の要求への変換（`compileDeck`・`htmlSlides`・`createRenderer`・`renderImages`・`encodeGoogleSlides` など）だけを出す。`loadDeck`・`lint`・`createDeck`・`build` などの Google の操作と点検は CLI（`kumu`）だけで行う。
- 非互換: 色を中でも役割の名前（JSON に書く名前）のまま持つようにした。テーマの目印（`kumu theme=` のあとの JSON）の色のキーも役割の名前（`HEADING`・`ACCENT_SOFT` など）になり、前の版で作ったデッキは、次の apply でテーマの色を 1 度書き直す（ページの中身とハッシュは変わらない）。古い色の名前（`NAVY` など）の案内はなくし、役割の名前を並べて止める。
- 非互換: Google のデッキに書くテーマの目印を `ai-deck-factory theme=…` から `kumu theme=…` に、グラフの棒の目印を `ai-deck-factory bar` から `kumu bar` に改めた。前の目印は読まないので、v0.3.x で作った Google Slides のデッキは `kumu new` で作り直す。
- 非互換: 組み方の中を `SceneDeck`（`format: "kumu-scene/1"`。座標は pt、ページ・要素ごとに書いた JSON の場所 `origin`）に一本化した。`compileDeck` は `{ scene, diagnostics }` を返し（`presentation` はない）、`mountViewer`・`createRenderer`・`renderImages`・`toHtml` は `SceneDeck` を受ける。`createRenderer` の `masters`・`layouts` はなくした。アイコンは名前と色のまま `resolveIcon` に渡る。保存した `SceneDeck` を別の版の viewer に渡すと、版をそろえるように言って止まる。
- 非互換: Google に送る要求の並べ方が変わり（同じ書式の範囲をまとめ、要らない書式を送らない）、ページのハッシュが変わった。今までに組んだデッキは、次の apply で全ページを 1 度組み直す（コメントの位置は外れる）。Google に描かれる中身は変わらない（172 ページで、組んだあとの Google の状態を前の版と比べた。ピルの角の重なった円が 1 つ減るだけ）。
- 非互換: Google のデッキの appProperties の composer のキーを `kumu_composer` から `kumu_slide_composer` に改めた。前のキーは読まないので、`--composer` を付けて組んだデッキは、次の apply で同じ composer を渡す。
- 非互換: `OdError` を `KumuError` に、`LoadOpts.deck` の案内と 0.1.x の古いキー名の案内（`corner`・`edge`・`text` など）をなくした。古い名前は知らないキーとして止まる。
- 非互換: 部品の地の色のキー `fill` を `backgroundColor` に、表の `fills` を `backgroundColors` に改め、list の `markFill`（番号の丸の色）を `markColor`（アイコンの色と合わせた「印の色」）にまとめた。名前を React・CSS（`backgroundColor`・`borderColor`・`borderWidth`・`color`）にそろえる。古い名前は知らないキーとして止まる（近い名前を示す）。あわせて、地の色のある `text`・`tag` と、地のある表のセル（セルの `backgroundColor`、表の `backgroundColors`、見出しの行）には `color` を書けなくした。文字の色は地の色から決まり、`STAGE_GA`・`STAGE_PREVIEW`・`STAGE_PUBLIC_PREVIEW` の地では `ON_STAGE` になる。一部の強調は `<mark>…</mark>` で書く。名前を替えただけのページは、要求もページのハッシュも変わらない。番号とアイコンを交ぜた list で `markColor` を書いたページは、番号の丸もその色になり、ハッシュが変わる。
- ページの右上に札を並べる `badges`（`[{"text": "Beta", "backgroundColor": "STAGE_PREVIEW"}, {"text": "Confidential"}]`。`page`・`cover`・`divider`・`blank`）。置き場所はテーマの `badgeSlot`（既定は本文のページのキッカーの行の右端）。札のないページの出力は変わらない。
- 非互換: デッキの `name` の末尾（`｜Internal Only`・`｜Confidential`）を著作権表示の後ろに付けるのをやめた（slides だけ。kumu-docs の `name:` は今までどおり）。機密区分は、そのページの `badges` に書く。名前の末尾にこれを書いていたデッキは、どのページもフッターの文字が変わるので、ページのハッシュが変わり、次の apply で 1 度組み直す（コメントの位置は外れる）。lint は、前の版で組んだデッキのフッターの付記も今までどおり読む。
- 非互換: `kumu new` はテンプレートを複製せず、白紙の pptx（13.333 × 7.5 in）を Google Slides に変換して上げ、deck.json のテーマ（`theme`、なければ navy）の配色・書体・目印にしてから組む。引数は `kumu new <Drive のフォルダ> <YYYYMMDD_名前> <deck.json>`（kumu-docs の `new` と同じ並び）になり、前の `new <テンプレート> …` は受け付けない。Slides API ではページの大きさを決められないため（`presentations.create` は `pageSize` を無視し、作ったあとにも変えられない）。
- 非互換: `kumu template`（`--from-base`・`--presentation`・`audit`・`save`）と、`--template <フォルダ>`（`LoadOpts.template`）を消した。既存のデッキを読むのは `kumu inspect <デッキ> --out <フォルダ>`（presentation.json に pageSize・masters・layouts・slides、画像、ページの画像）。公開 API の `template`・`audit` を消し、`saveTemplate` を `inspect` にした。Google のデッキを作る関数は `createDeck(folder, title, loaded)`（`loaded` は `loadDeck` の戻りを `fixLines` に渡したもの）。配色は、そのデッキを組んだときのテーマから取り、別のテーマの値は受け取らない。
- 非互換: `LoadOpts.deck`（`CompileOptions.deck`）を `themeFromDeck` に改めた。Google のデッキの masters・layouts からテーマを取り出して組む値で、ページの中身は `loadDeck`・`compileDeck` の第 1 引数のまま。`{ deck: { masters, layouts } }` は `{ themeFromDeck: { masters, layouts } }` と書く（`deck` を渡すと止まる）。
- 非互換: テーマの `cover`・`divider` は、会社のテンプレートのレイアウトの名前でなく、表紙・扉のパターンの定義（`pageLayout`・`tone`・`backgroundColor`）の並びになった。`layout`・`w`・文字列の形は書けない。どのパターンも Blank のレイアウトで作り、地の色を塗る。レイアウトの目印（`ai-deck-factory layout=…`）は書かず、読まない。
- テーマの版面の領域に既定の中身（`areas` の `content`。どの表紙にも出るロゴなど）を書ける。画像のパスはテーマのファイルから。書かなければ出力は変わらない。組み込みのテーマのデッキは、要求もページのハッシュも変わらない。
- 非互換: custom components を **composer** に改め、組み込みの角張った composer `sharp`（`--composer sharp`）と、ページの装飾を書き換える `page.expand`・章の情報 `ctx.chapter` を足した（skills/kumu-slides-composers）。CLI は `--composer`・`KUMU_COMPOSER`、API は `composer`・`defineComposer`、appProperties のキーは `kumu_composer` に変わった（旧キー `kumu_components` は読まない。v0.3.x で `--components` を使って組んだデッキは、組み直すときに同じ composer を `--composer` で渡す）。`default` での出力・ページのハッシュは変わらない。あわせて、`kicker` のオブジェクト形式（`{"text", "num", "placement": "title" | "corner"}`）、`badgePlacement`（`"slot" | "corner"`）、`takeaway`・`code`・`stat`・`gantt` の `shape` を JSON に足した。
- 非互換: 要素 1 つのファイルの `"kind": "component"` を `"kind": "element"` に改めた。ファイルでは kind が要るので、v0.2.1 までに書いた要素 1 つのファイルは、どれも kind を直す（`apiVersion`・`kind` のないオブジェクトを API に直接渡すときは変わらない）。
- 非互換: CLI は知らないオプションで止まる（`知らないオプション: --x`。近い名前があれば示す）。今までは黙って捨てていたので、書き損じたオプションのまま組んでいた。
- CLI のテーマ探索先は `$KUMU_HOME/theme`、共有素材探索先は `$KUMU_HOME/assets` を既定とする。探索先は引数 → 環境変数 → 固定先の順に追加し、最初に見つかったファイルを使う。追加先は `--theme-dir`・`KUMU_THEME_DIR` と `--assets`・`KUMU_ASSETS` で渡す。config.json は探索先の指定を受け取らない。素材は `assets`、スキルの描画見本は `previews` に統一した。
- 非互換: compare の画素差は resvg を共通の比較基準とし、`pixels.local` を `pixels.gslides`（Google Slides ↔ resvg）に改めた。`pixels.browser` は Google ↔ Chrome から Chrome ↔ resvg の差に変更した。`drift`（Chrome の実測幅 − engine の幅、pt）は維持する。
- ブラウザー比較は `compare --browser <Chrome のパス>` で実行ごとに追加する。ユーザー設定には保存せず、環境変数でも指定しない。doctor は Chrome の自動検出だけを行う。
- 非互換: deck.json の `external` を廃止。社外向け lint は実行ごとに `--external` で指定し、省略時は社内向けとして点検する。ユーザー設定には保存せず、環境変数でも指定しない。出典ごとの `references.<id>.external` は維持する。ページの描画・ハッシュは変わらない。
- 非互換: CLI の書体キャッシュは `$KUMU_HOME/cache/fonts`（既定 `~/.kumu/cache/fonts`）に固定した。`--fonts`・`KUMU_FONTS`・設定ファイルの `fonts` は削除。
- CLI の組むときの値を環境変数でも渡せる（`KUMU_THEME_DIR`・`KUMU_ASSETS`・`KUMU_COMPOSER`、文書は `KUMU_DOCS_THEME_FILE`・`KUMU_DOCS_DEFAULT_THEME`・`KUMU_DOCS_LOGO`・`KUMU_DOCS_LANG`）。探索先は引数と環境変数を両方使い、それ以外の値は引数が勝つ。
- npm のパッケージ名を `@mats16/kumu` にする（`kumu` は既存のパッケージと似すぎるとして npm に拒まれ、0.2.0 は npm に出ていない）。CLI のコマンド名は `kumu` のまま。PyPI・単体バイナリは `kumu` のまま。
- 非互換: ブラウザーの入口 `@mats16/kumu/browser` を `@mats16/kumu/compile`（`compileDeck`）に改めた。`createRenderer` と描く型（`Presentation`・`Renderer`・`RenderedPage`・`ResolveImage`）は `@mats16/kumu/viewer` から出す。組んだデッキを見せるだけのページは `@mats16/kumu/viewer` だけを読めばよく、組む部品を読み込まない。
- 非互換: 環境変数の頭を `OD_` から `KUMU_` に改めた（`KUMU_COPYRIGHT`・`KUMU_COMPANY`。開発用の `KUMU_WRITE_FIXTURES`・`KUMU_UPDATE_COMPARE`・`KUMU_TEST_DRIVE_FOLDER_ID`・`KUMU_CHROME` も）。`OD_` の名前は読まない。
- 非互換: appProperties のキーを `dslides_slide_revision`・`dslides_doc_body`・`dslides_doc_fonts` から `kumu_slide_revision`・`kumu_doc_body`・`kumu_doc_fonts` に改めた。古いキーは読まないので、0.2 までに組んだデッキ・文書の次の apply は、画面での修正を確かめない（画面で直したものは先に原稿へ戻す）。Python 版のキー（`slides_py_revision`・`docs_py_body`・`docs_py_fonts`）を見て止める処理と、それを読む処理も外した。
- 非互換: SVG の属性 `data-od-*`（`data-od-id`・`data-od-path`・`data-od-file`・`data-od-w`・`data-od-max`・`data-od-font`・`data-od-state`）を `data-kumu-*` に改めた。SVG の要素から JSON に戻るアプリは、読む属性の名前を変える。`kumu html` のページの `#od-root`・`#od-data` も `#kumu-root`・`#kumu-data` に、ブラウザーで組むときの `fit: cover` の仮の画像のパス `/od-slides-fit/` も `/kumu-slides-fit/` に変わった。
- 表の空のセルの高さを、Google と同じく既定の 14 pt の 1 行として見込む（#29）。行より長い英単語は新しい行から折り返し、セルの上下の余白と最終行の高さも描画に合わせる。ガントの見出し行が見込みより伸び、バー・節目・今日の線が表の行とずれていた。影響する表とガントのページは、ページのハッシュが変わり、次の apply で 1 度組み直す（コメントの位置は外れる）。
- 非互換: `code` の中身のキー `text` を `code` に改めた（`{"type": "code", "code": "…"}`）。ほかの部品の `text` は記法つきの文字で、code の中身は記法なしなので、1 つの名前に 2 つの意味を持たせない。`text` を書くと知らないキーとして止まる。要求もページのハッシュも変わらない。
- `code` の中身をファイルから読める（`src` と、見せる行の `lines: [始め, 終わり]`。#100）。パスは image の `src` と同じく、そのページの JSON のフォルダから解き、デッキのフォルダの外も読める。`json` に書いた値は 2 字下げの JSON にして見せる。中身は `code`・`src`・`json` のどれか 1 つ。`src` のファイルを直すと、ページの JSON を変えていなくても、そのページは次の apply で組み直す（ページのハッシュが読んだ文で決まるため）。`serve` は読んだファイルも見張る。
- 非互換: ファイルを書くコマンド（`render`・`thumbnails`・`html`・`compare`）は `--out <フォルダ>` を求める（`inspect` と同じ）。今までは打った場所の `render/`・`thumbnails/`・`compare/`・`index.html` に書き、同じ場所で描いた別のデッキの画像を `--changed` が消したり、利用者の `index.html` を上書きしたりした。`render`・`thumbnails` は `--out` か `--base64` のちょうど 1 つを渡す（両方では止まる。今までは `--base64` が勝ち、`--out` を黙って捨てていた）。
- 非互換: CLI はコマンドが受け取らないオプションで止まる（`--lossless は thumbnails のオプション（render では使えない）`）。組むときの値（`--copyright`・`--company`・`--theme-dir`・`--assets`・`--composer`）は組むコマンド（`lint`・`requests`・`render`・`html`・`serve`・`upgrade`・`new`・`plan`・`apply`・`compare`。`schema` は `--composer` だけ）が受け、`pages`・`thumbnails`・`inspect` には渡せない。環境変数（`KUMU_*`）で入れた値は、使わないコマンドを止めない。
- 非互換: `render --out` は、`--changed` がなくても `{rendered, unchanged, removed}` を返す（今まではパスの並び）。`render`・`thumbnails`・`html`・`compare`・`inspect` が返すパスは絶対パスになった。`.kumu-render.json` の印はファイル名で引くので、描き直しは起きない。
- 非互換: `compare --google` は明示した `--size` を黙って無視せず、読み込み前に止める。保存画像の幅・高さで比べるので、必要な大きさの画像のフォルダを渡す。`--presentation --size` は引き続き使える。オプションの値として渡した `-h` はヘルプとして扱わない。
- 非互換: CLI の終了コードを分けた。0 = 成功、1 = 点検で要修正（`lint`、文書の `check`・`lint`）、2 = 動かせなかった（引数の誤り・ファイルがない・書体や Google の誤り。今までは 1）。`kumu --help`・`-h`・`help` は使い方を標準出力に出して 0 で終わり（今までは `--help の値がない` か 1）、`kumu <コマンド> --help` はそのコマンドの行だけを出す。知らないコマンドは近い名前を添えて止め（`知らないコマンド: rendr（render のことなら、そう書く）`）、引数が足りないときは USAGE の全体でなく、そのコマンドの行を出す。
- 書体を置く既定のフォルダを `~/.cache/d2slides/fonts` から `~/.cache/kumu/fonts` に移した。古いフォルダは読まないので、初めの描画で書体を取り直す（古いフォルダは消してよい）。

同じタグから、単体バイナリ（GitHub Releases）と npm の `@mats16/kumu`、PyPI の `kumu`（wheel）を出す。バイナリはスキルにも git にも入れない。

GitHub のリポジトリは `mats16/kumu`。リンク・npm の repository・Trusted Publisher のリポジトリ指定にはこの名前を使う。npm の provenance は repository と公開元のリポジトリが一致しないと止まる。

## 出すもの

| ファイル | 中身 |
|---|---|
| `kumu-darwin-arm64`・`-linux-x64`・`-linux-arm64` | `bun build --compile` の単体バイナリ（Node も Bun も要らない。darwin-arm64 で約 94 MB） |
| `kumu-<版>-py3-none-<タグ>.whl`（3 つ） | 単体バイナリを OS・CPU ごとの wheel に詰めたもの。版は PEP 440（`0.1.0-rc.1` → `0.1.0rc1`）。prerelease は TestPyPI、正式な版は PyPI に出す（変数 `PYPI_PUBLISH` を入れるまでは出さない） |
| `mats16-kumu-<版>.tgz` | npm に出す tarball（`dist/npm` を `npm pack` したもの） |
| `slides-v1.schema.json` | `kumu schema` の JSON Schema |
| `install.sh` | curl で入れるインストーラー（`tools/install.sh` の写し。`kumu update` も同じ資産を取る） |
| `SHA256SUMS` | 上の全部の SHA-256 |
| `THIRD_PARTY_LICENSES.md` | 単体バイナリに同梱した依存と Bun の許諾、target ごとの SPDX の式、LGPL の部品を組み直す手順（wheel にも入れる。npm の tarball には Bun を除いた版を入れる。[licenses.md](licenses.md)） |
| `bun-runtime-<target>.txt` | バイナリに埋め込んだ Bun の `--revision` と SHA-256 |

npm の tarball は Claude Agent SDK を optionalDependencies に持つ。SDK と OS 別の実行ファイルはバンドルせず、モデル一覧の取得時かチャットの送信時に読み込む。非公開の `@kumu/core` も、pptxgenjs・resvg・jSquash・BudouX も JS にまとめ、wasm・白紙の pptx は隣のファイルにする（組み込みのテーマは JS に入る）。まとめた依存の許諾は `THIRD_PARTY_LICENSES.md` に書く。入口は `@mats16/kumu`（Node）、`@mats16/kumu/compile`（組む）、`@mats16/kumu/viewer`（描く） と CLI の `kumu`。型の宣言も入れる。組むのは `tools/build_npm.ts`、`packages/cli/package.json` の版・説明・repository を写す（名前は `@mats16/kumu`。npm が `kumu` を拒んだため）。

Windows は、使う人が出てから足す。

## 手元で確かめる

```sh
bun run test:node                      # dist/npm を組み、pack した tarball を空のフォルダに入れて、Node の import・型・npx・bunx を通す
node tools/smoke_node.mjs dist/release # tarball を dist/release に残す（中身は npm pack --dry-run dist/npm でも見られる）
bun run build:bin && sh tools/smoke_bin.sh dist/kumu   # 手元の OS・CPU のバイナリを、PATH に Node・Bun のない状態で動かす
# wheel（darwin-arm64 の例）。check_wheel.sh はタグがバイナリの要求を満たすかを見る
bun tools/licenses.ts dist/THIRD_PARTY_LICENSES.md --binary
python3 tools/build_wheel.py dist/kumu darwin-arm64 "$(jq -r .version packages/cli/package.json)" dist
sh tools/check_wheel.sh dist/kumu-*.whl && uvx --no-index --from dist/kumu-*.whl kumu --version
uvx twine check --strict dist/kumu-*.whl   # PyPI が受け付ける METADATA か（twine を取るのでネットワークが要る）
```

どちらの点検もレジストリに繋がない（Claude Agent SDK がなくても `npm install --offline` で入る）。点検はシェルの `KUMU_HOME` にかかわらずリポジトリの `tmp/kumu-home` で分離し、書体をその `cache/fonts` から読み、なければ Google Fonts から取る。

## 出す手順

1. `packages/cli/package.json` の `version` を上げて main に入れる。Bun か `@resvg/resvg-wasm`・`@jsquash/webp` を上げたときは、先に `gen_notices.ts` の固定情報を更新し、`bun tools/gen_notices.ts` で許諾の補いを組み直す。`tools/licenses/sources.json` の `release` が変わったら、main で Actions の Sources を回し、対応するソースの写しを置く（[licenses.md](licenses.md)）。
2. `v<版>` のタグを付けて push する。`.github/workflows/release.yml` が、Bun 1.4.5 でテスト・型・npm の tarball の点検をし、3 つの OS・CPU の runner でバイナリを組んで動かす。同じジョブで wheel に詰め、タグと `twine check --strict` で点検し、pip で入れたものと uvx でも動かす（Linux はタグと同じ下限の manylinux のコンテナでも動かす）。タグと版が違えば止まる。
3. 全部通り、対応するソースの写しのリリース（`sources.json` の `release`）があると、成果物と `SHA256SUMS` を付けた下書きのリリースができる。版に `-` があれば（`1.0.0-rc.1`）GitHub でも prerelease にする。中身を確かめて公開する。
4. 公開すると `.github/workflows/publish.yml` が、リリースの tarball を `SHA256SUMS` と版で確かめてから `npm publish` する。版に `-` があれば（`1.0.0-rc.1`）dist-tag を `next` にする。
5. 同じ `publish.yml` の `pypi` のジョブが、npm とは別に（片方が落ちてももう片方は止まらない）wheel を出す。リリースの wheel がちょうど 3 つで、名前・WHEEL のタグ・METADATA の版がタグを PEP 440 にした版（`v1.0.0-rc.1` → `1.0.0rc1`）と合い、`SHA256SUMS` に wheel ごとの行があって値が合うことを `tools/check_release_wheels.py` で確かめる。GitHub の prerelease の印と版（`-` の有無）が食い違えば止める。prerelease は TestPyPI、正式な版は PyPI に Trusted Publishing で出す。続く `pypi-install` が、3 つの OS・CPU の runner で、出した版を `uvx` と空の venv の `pip` で索引から入れ、`--version` を確かめる。

PR と main への push でも、`release.yml` の点検とバイナリの組み立てまでは回る（リリースは作らない）。

### 初回だけ（npm 側の設定）

Trusted Publishing は、npm にパッケージがあってから登録する。初回は npm のトークンで、同じ `publish.yml` から出す。手元からは出さない（社用の端末では hosts で registry.npmjs.org が 127.0.0.1 を向き、`npm login` も `npm publish` もできない）。npm 側の作業は、権限のある人がブラウザーで行う（開けなければスマホなど別の端末）。

1. npmjs.com で 2FA を有効にし、Granular Access Token を作る。権限は Read and write、対象は All packages（まだパッケージがない）、期限は最短、Bypass 2FA を付ける。
2. GitHub の environment `npm` に、secret `NPM_TOKEN` として登録する。`publish.yml` の `npm publish` は、この secret を `NODE_AUTH_TOKEN` で渡す。
3. 最初の版を「出す手順」どおりにリリースする。Actions がトークンで出す（`--provenance` を付けるので、初回から出どころの証明が付く）。
4. npmjs.com の `@mats16/kumu` → Settings → Trusted Publisher に、GitHub Actions・`mats16/kumu`・workflow `publish.yml`・environment `npm` を登録する。登録から 2 日以内に OIDC で 1 度も出さないと失効するので、続けて次の版を出す。npm 11.5.1 以上が要る（`node-version: 24` は最新の 24.x を使い、v24.5.0 から 11.5.1 以上が入っている）。
5. 次の版を出す前に、npm のトークンと GitHub の secret `NPM_TOKEN` を消し、`publish.yml` の `NODE_AUTH_TOKEN` の行を外して main に入れる。その状態で次の版を出し、OIDC で公開できることを確かめる。必要なら `@mats16/kumu` の Publishing access を「Require 2FA and disallow tokens」にする。

その後は、リリースの公開で npm に出る（トークンを置かない）。GitHub の environment `npm` に承認者を付ければ、出す前に止められる。

### 初回だけ（PyPI・TestPyPI 側の設定）

PyPI と TestPyPI は、パッケージがまだなくても pending publisher を登録でき、初回からトークンが要らない。ただし pending publisher は名前を押さえない。最初に上げるまでに他の人が `kumu` を取れば失敗するので、登録したら間を空けずに出す。

1. [同梱物の許諾](licenses.md)を確認する。`tools/build_wheel.py` は、生成した `THIRD_PARTY_LICENSES.md` の対象 target の SPDX の式を wheel の `METADATA` の `License-Expression` に写す。「手元で確かめる」の手順で wheel を組み、この値が一致することと、許諾ファイルが同梱されていることを確かめてから進む。
2. https://pypi.org/simple/kumu/ と https://test.pypi.org/simple/kumu/ で既存の配布物を下調べする。404 でも、予約名や類似名などの制限で登録できないことがある。手順 4 の pending publisher 登録で名前の受理を確かめる（登録しても名前は予約されない）。
3. GitHub に environment `testpypi` と `pypi` を作る（`pypi` には承認者を付けるとよい）。
4. test.pypi.org と pypi.org の Your projects → Publishing → Add a new pending publisher で、GitHub・owner `mats16`・repository `kumu`・workflow `publish.yml`・environment（TestPyPI は `testpypi`、PyPI は `pypi`）を、権限のある人がブラウザーで登録する。プロジェクト名は `kumu`。
5. リポジトリの変数（Settings → Secrets and variables → Actions → Variables）`PYPI_PUBLISH` を小文字の `true` にする。`pypi-gate` が shell で大文字小文字を区別して比べ、合うときだけ `pypi` が environment に入る。
6. 先に rc を出し、TestPyPI に上がって `pypi-install` が 3 つとも通ることを確かめる。手元でも `uvx --default-index https://test.pypi.org/simple/ --from kumu==<版> kumu --version` で入れられる。それから正式な版を出す（PyPI の最初の版になる）。

### wheel が一部だけ公開された場合

PyPI・TestPyPI は同じファイル名を上書きできない。単にジョブを再実行すると、既に出た wheel で止まる。

1. 対象リリースの wheel 3 つと `SHA256SUMS` を空のフォルダへ取り、`python3 tools/check_release_wheels.py <フォルダ> <タグ> <true|false>` で確かめる（最後は GitHub の prerelease の印）。
2. 対象の索引の版別 JSON（PyPI は `https://pypi.org/pypi/kumu/<PEP440の版>/json`、TestPyPI はホストを `test.pypi.org` にする）の `urls` で、公開済みの `filename` と `digests.sha256` を `SHA256SUMS` と照合する。違えば復旧を止めて調べる。同じ版の差し替えはせず、修正は新しい版で出す。
3. 公開済みのファイルと SHA が一致していれば、未公開の wheel **だけ**を別の空フォルダへコピーする。対象プロジェクトのアップロード権限を持つ人が、`uvx twine upload --repository-url <URL> <未公開フォルダ>/*.whl` で残りを出す。URL は TestPyPI が `https://test.pypi.org/legacy/`、PyPI が `https://upload.pypi.org/legacy/`。これはローカルからの手動復旧なので、GitHub の Trusted Publisher では認証できず、対象索引の API トークンなどの認証が別途必要。
4. 版別 JSON に 3 つとも同じ SHA で揃ったことを再確認する。`pypi-install` は失敗した `pypi` に依存してスキップされるので、workflow と同じ `uvx`・空の venv の `pip` の点検を 3 つの OS・CPU で行い、対象タグの版が動くことを確認して復旧を記録する。

Docs は非公開の `@kumu/docs-core`（原稿のコンパイル・オフライン lint・ページ分割）と `@kumu/docs-google`（Google Docs・Mermaid CLI）に分かれる。コマンド処理は `packages/cli` にあり、npm の `kumu` と `kumu-docs`、単体バイナリ、wheel にまとめる。内部パッケージを個別には公開しない。

Docs 入力は `doc.json` + Markdown 本文列へ変わった。旧 front matter 付き単一 `doc.md` の互換経路はない。`check` の Google API ダンプは `document.json` になり、`lint` には原稿を渡す（実物は `--document`）。Slides のページハッシュと Google の appProperties キーは変更していない。

## macOS でのダウンロード

バイナリは Bun が付ける ad-hoc 署名だけで、Developer ID の署名と公証はしていない。ブラウザーで落とすと検疫の属性が付き、Gatekeeper に止められることがある。`install.sh`・`kumu update`・`curl -LO` で落とすか、`xattr -d com.apple.quarantine kumu-darwin-arm64` で属性を外す。どちらの場合も、ダウンロード後に `chmod +x kumu-darwin-arm64` で実行権限を付けてから `./kumu-darwin-arm64 --version` で確かめる。Intel の Mac 向けは出さない。公証は Apple Developer Program のアカウントを用意してから足す。

手元の確認（2026-12-03、macOS 26.7、社用の端末）では、検疫の属性を付けたバイナリが 1 度目は終了コード 137 で止められて消え、2 度目は動いた。端末の保護ソフトの影響を切り分けていないので、利用者の環境での結果とはみなさない。
