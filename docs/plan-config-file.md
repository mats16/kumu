# CLI のユーザー設定ファイル `$KUMU_HOME/config.json`（計画）

状態: 実装・検証済み（2026-12-10）。[PR #147](https://github.com/mats16/kumu/pull/147)、[issue #146](https://github.com/mats16/kumu/issues/146)（issue #12 に追記済み）。

検証: Bun 1.4.5 の `bun test --timeout 30000` は 1,390 成功・12 skip・失敗なし（Chrome とローカルポートを使用できる環境で実行）。`bunx tsc --noEmit -p .` と `bun run test:node` も成功。Google 実機の opt-in テストは未実施。

実装では `runDoctor` 自身が共通の設定解決を呼ぶ。CLI のフラグをそのまま受け取って解決するため、値と出どころを別の引数で渡す必要がなく、直接呼び出す診断も同じ設定を使う。`readConfig` は `errors` の配列を返し、doctor は正常な値を使いながら複数の設定エラーを表示する。

## 1. 目的と背景

ビルド設定は、今はコマンドのオプションと環境変数で渡している（`packages/cli/src/slides.ts:109` と `packages/cli/src/docs.ts:70` の `ENV`）。この渡し方には、次の問題がある。

- **エージェントのシェルでは環境変数が残らないことがある。** 呼び出しごとにシェルが新しくなると `KUMU_COPYRIGHT` や `KUMU_COMPANY` が消え、著作権表示が空のデッキや、表紙に会社名のないデッキを、そうと気づかないまま組んでしまう（スキルの `kumu-slides/SKILL.md` は「同じシェルで export する」ことを前提に書かれている）。
- **値が 11 個あり、環境変数で持つには多い。** シェルの起動ファイルに書くと、kumu の設定がほかの設定に混ざって見つけにくくなる。
- **何がどこから来たかを確かめにくい。** `kumu doctor` は環境変数を一部しか見ていない。

[plan-kumu-home.md](plan-kumu-home.md) の §3.2 で、`~/.kumu` の直下（`cache/` と `state/` の外）に将来、設定ファイルを置くことにしてある。本計画はその設定ファイルを決める。

## 2. 対象にする値・しない値

### 2.1 対象（今 `ENV` で環境変数から読んでいる値）

| 設定ファイルのキー | オプション | 環境変数 | 使うコマンド |
|---|---|---|---|
| `copyright` | `--copyright` | `KUMU_COPYRIGHT` | スライドと文書 |
| `company` | `--company` | `KUMU_COMPANY` | スライド |
| `theme_dir`（配列） | `--theme-dir` | `KUMU_THEME_DIR` | スライド |
| `assets`（配列） | `--assets` | `KUMU_ASSETS` | スライドと文書 |
| `browser` | `--browser` | `KUMU_BROWSER` | スライド（`compare`・`doctor`） |
| `composer` | `--composer` | `KUMU_COMPOSER` | スライド |
| `external`（真偽値） | `--external` | `KUMU_EXTERNAL` | スライドの `lint` |
| `docs.theme_file`（配列） | `--theme-file` | `KUMU_DOCS_THEME_FILE` | 文書 |
| `docs.default_theme` | `--default-theme` | `KUMU_DOCS_DEFAULT_THEME` | 文書 |
| `docs.logo` | `--logo` | `KUMU_DOCS_LOGO` | 文書 |
| `docs.lang` | `--lang` | `KUMU_DOCS_LANG` | 文書 |

キーは環境変数と 1 対 1 で対応させる（`KUMU_<名前>` → `<名前>`、`KUMU_DOCS_<名前>` → `docs.<名前>`）。[agent-first.md](agent-first.md) の「同じものはどこでも同じ名前で呼ぶ」「スライドと文書で形が違う値は `KUMU_DOCS_` で分ける」をそのまま当てはめた。綴りは deck.json の `theme_file` に合わせて snake_case にする。

### 2.2 対象にしない値

| 値 | 理由 |
|---|---|
| `KUMU_HOME` | 設定ファイルの置き場所そのもの |
| `GOOGLE_APPLICATION_CREDENTIALS`・`GOOGLE_CLOUD_QUOTA_PROJECT`・`GOOGLE_OAUTH_ACCESS_TOKEN` | gcloud と Google の慣例どおり環境変数に任せる。認証情報を kumu のファイルに写させない |
| `KUMU_INSTALL_DIR`・`KUMU_VERSION` | インストールスクリプトだけが読む値 |
| `--out`・`--pages`・`--size`・`--port`・`--presentation` など | 1 回の実行ごとに変わる値。ファイルに残すと、ほかのデッキの出力を上書きする（agent-first.md「出力先は明示する」） |
| 測った値（`compare.ts` の `TOLERANCE`、改行の値、`raster.ts` の `SIZES`、`EMU`） | Google の描画に合わせて決めた値。変えるとページのハッシュと `fixtures/` の期待値がずれ、lint の警告を値の調整で消せてしまう |
| 通信の値（`net.ts` の `TIMEOUT`・`SLOW`、サムネイル取得の 61 秒の間隔、API のエンドポイントと OAuth のスコープ） | Google API の仕様と制限で決まり、利用者が選ぶ値ではない |
| `wsrv.nl`・Iconify の URL | Google Slides 自身がこの URL から画像を取得する。差し替えると Google の画像と手元の画像がずれる |
| 色・角丸などの見た目の値 | テーマ JSON の役割 |

## 3. ファイル形式の比較（TOML・YAML・JSON）

### 3.1 前提

- npm パッケージは Node（`engines: node >=24`、`tools/build_npm.ts:55`）で動き、Node の API に対して書く決まりがある（AGENTS.md）。**Node には TOML と YAML のパーサーが組み込まれていない**（`node:toml` や `util.parseYAML` はない）。`Bun.TOML.parse`・`Bun.YAML.parse` は Bun だけの API なので、npm 版では使えない。
- 実行時の依存は今、`budoux`・`saxes`・`pptxgenjs`・`@jsquash/webp`・`@resvg/resvg-wasm` だけで、どれも描画か出力に要るものである。
- ユーザーが書く入力は、すべて JSON にそろっている（deck.json、doc.json、テーマ JSON、`fixtures/slides/schema.json`）。`packages/slides-core/src/spec/json.ts` の `parseJson` は、実行環境ごとに違う `JSON.parse` の誤りの文を避け、日本語で「何行何字目」を出すための自前のパーサーである。
- 主な利用者は AI エージェントで、ファイルは Write や Edit のツールで丸ごと書く（agent-first.md）。

### 3.2 OSS の慣例（参考。結論はこの表に依らない）

| 形式 | ユーザー単位の設定ファイルの例 |
|---|---|
| TOML | Cargo `~/.cargo/config.toml`、Codex `~/.codex/config.toml` |
| YAML | GitHub CLI `~/.config/gh/config.yml` |
| JSON | Claude Code `~/.claude/settings.json`、Gemini CLI `~/.gemini/settings.json` |

一次資料での裏取りはしていない（2026-12-10 時点、記憶による）。プロジェクト単位の設定（`ruff.toml`・`tsconfig.json` など）と JSONC は、性質が違うため除いた。どの形式にも広く使われている例があり、慣例だけでは決まらない。

### 3.3 比較

| 観点 | TOML | YAML | JSON |
|---|---|---|---|
| Node での読み込み | パーサーの依存を足す（`smol-toml` など、依存のない小さな実装はある） | パーサーの依存を足す（`yaml` など） | 組み込み。自前の `parseJson` もある |
| 誤りの日本語化（AGENTS.md: `KumuError` は日本語） | パーサーの英語の文から行と列を取り出して訳す | 同じ | `parseJson` が日本語で行と字を出す（実装済み） |
| 暗黙の型付け | ない（文字列は引用符で囲む） | 仕様の版による。YAML 1.1 では `lang: no` が `false` になるが、`yaml` パッケージの既定の 1.2 core schema では文字列のまま。ほかの道具やエージェントの知識が 1.1 を前提にしていると、読み方が食い違う | ない |
| 構造の誤り | 表の見出しの書き損じで、別の表に入りうる | 字下げのずれで、黙って別の入れ子になりうる | 括弧の閉じ忘れは止まる。ただし、正しい JSON のまま違う入れ子や型を書くことはできる |
| コメント | 書ける | 書ける | 書けない（JSONC にすると `jq` などの道具で読めなくなる） |
| 人が手で書きやすいか | 書きやすい | 書きやすい | 括弧と引用符が多い |
| kumu の中でそろうか | 設定ファイルだけ別の形式になる | 同じ | deck.json・doc.json・テーマと同じ |

どの形式でも、読んだ後のオブジェクトに対するキーと型の検査（§4.4）は欠かせない。構文が違っても、この検査は同じものになる。

### 3.4 結論: JSON（`config.json`）にする

1. **依存が要らない。** 設定ファイルを読むためだけに、パーサーを 1 つ足さずに済む。AGENTS.md の「Node の API に対して書く」は依存を禁じる決まりではないので、これはコストの差であって、決まりで決まるのではない。
2. **日本語の誤りの文をそのまま使える。** `parseJson` の「3 行 7 字目: …」を流用でき、英語の誤りの文を訳す層が要らない。
3. **入力の形式が 1 つで済む。** エージェントは deck.json やテーマと同じ形式で書けばよく、「この kumu のファイルは TOML か JSON か」で迷わない。

JSON の弱点はコメントが書けないことである。値の意味はスキルと `kumu doctor` の出力で示す。キーは環境変数と 1 対 1 なので、キー名だけで意味が分かる。JSONC は、ほかの道具で読めなくなるため採らない。

人が手で頻繁に書き換えるようになったり、コメントで経緯を残したくなったりしたら見直す。そのときの次の候補は TOML である。

## 4. 仕様

### 4.1 場所と読み込み

- 場所は `$KUMU_HOME/config.json`（既定 `~/.kumu/config.json`）だけにする。新しい環境変数（`KUMU_CONFIG` など）は足さない。別の設定を使いたいときは `KUMU_HOME` を変える。
- ファイルがなければ、何もしない（今と同じ動き）。
- 読むのは CLI（`kumu` と `kumu-docs`）だけ。ライブラリ（`@mats16/kumu`、`/compile`、`/viewer`）は今までどおり引数だけを受け取る（AGENTS.md「The library never reads `desk.toml` or host-specific settings」）。
- 作業場所ごとの設定ファイル（cwd から上へ探す `kumu.json` など）は、今回は作らない（§6）。

### 4.2 優先順位と値の有無

コマンドのオプション > 環境変数 > `config.json` > 既定値

- **値を持つ層のうち、いちばん上の層の値を使う。** 配列（`theme_dir` など）も丸ごと置き換え、連結はしない（連結すると、どのフォルダから引いたかが読みにくくなる）。
- **テーマ JSON の `copyright`・`company` は今までどおり、すべての層に優先する**（`kumu-slides/SKILL.md`）。
- **層が「値を持つ」とは:**

| 層 | 値を持つ | 値を持たない（下の層へ進む） |
|---|---|---|
| オプション | 書いてある（`--external` は書いてあれば `true`） | 書いていない |
| 環境変数 | 空でない文字列（`KUMU_EXTERNAL` は `true`・`false`） | ない、または空文字（今と同じ） |
| `config.json` | キーがある | キーがない |

  `config.json` では `null`・空文字・空配列を書けない。書くと「使わないならキーを消す」と言って止める。環境変数の空文字は「ない」と同じ扱いなのに、ファイルの空文字を「空の値」として通すと、2 つの層で意味が変わってしまうためである。

- **`external` の意味は今と同じにする。** 今の CLI は `--external` か `KUMU_EXTERNAL=true` のとき lint に `true` を渡し、それ以外は `undefined` を渡して deck.json の `external` に任せている（`slides.ts:153-155,289`、`lint.ts:862`）。設定ファイルの `false` もこれと同じく「CLI からは決めない」の意味で、deck.json の `external: true` を打ち消さない。

| オプション | 環境変数 | config.json | lint に渡す値 |
|---|---|---|---|
| `--external` | なし | `false` | `true`（オプションが勝つ） |
| なし | `false` | `true` | `undefined`（環境変数が勝つ。今の `false` の意味のまま） |
| なし | なし | `true` | `true` |
| なし | なし | `false` | `undefined`（deck.json の `external: true` はそのまま効く） |

  `false` で deck.json の `true` を打ち消せるようにすると、今の `KUMU_EXTERNAL=false` の意味が変わる。今回は変えない。

### 4.3 形

```json
{
  "copyright": "© 2026 Example, Inc. All rights reserved.",
  "company": "Example, Inc.",
  "theme_dir": ["./themes"],
  "composer": "sharp",
  "external": true,
  "docs": { "default_theme": "navy", "lang": "ja", "logo": "https://example.com/logo.png" }
}
```

- **設定ファイルに書いたパスだけを、`config.json` のあるフォルダから解いて絶対パスにしてから渡す。** そうしないと、コマンドを実行した場所によって参照先が変わってしまう。オプションと環境変数のパスは、オプションごとの今の解き方のままにする（`--theme-dir` は cwd から解く（`slides.ts:245`）。スライドの `--assets`・`KUMU_ASSETS` は、文字列のまま渡り、deck.json のフォルダから解く（`compile-scene.ts:79-80`））。絶対パスにしてから渡せば、その先の解き方に触れずに済む。解くのは次の値だけで、もとから絶対パスのものはそのまま使う。

| キー | 解かないもの |
|---|---|
| `theme_dir`・`assets`・`browser`・`docs.theme_file` | — |
| `composer` | 組み込みの名前（`composerModulePath` が `null` を返すもの。`sharp` など） |
| `docs.logo` | `http://`・`https://` の URL（`docs-core/src/doc.ts:76` の `URLISH` と同じ判定。`cover` が URL とパスを分けて扱っている） |

- 配列のキー（`theme_dir`・`assets`・`docs.theme_file`）には配列だけを渡せる。文字列を渡すと「配列で書く（例: `"theme_dir": ["./themes"]`）」と言って止める。
- `external` は真偽値だけを渡せる。

### 4.4 検査と誤り（agent-first.md）

検査は 2 段に分ける。

1. **ファイル全体の検査**（ファイルを読むコマンドなら毎回行う）: JSON の構文、知らないキー、`docs` がオブジェクトであること。
   - 構文の誤りは、`parseJson` の行と字にファイルのパスを添えて止める。
   - 知らないキーは、`nearKey` でいちばん近いキーを示して止める（`"theme-dir"` なら `theme_dir`、環境変数の名前 `KUMU_COPYRIGHT` なら `copyright`）。ファイルのどのキーを書き損じたかは分からないので、ファイルを読むコマンドはすべて止める。
2. **キーごとの検査**（そのコマンドが受け取るキーだけ）: 型、`null`・空の値、パスの解決。上の層で上書きされていても、受け取るキーは検査する。上書きで隠れた誤りが、上書きをやめたときに初めて出てくることがないようにするため。

使わないコマンドは止めない。`pages`・`thumbnails`・`inspect`・`skills`・`update` はファイルを開かない。`docs.lang` が壊れていても、スライドの `render` は止めない。

誤りには `KumuError`（日本語）を使い、`SourceOrigin`（`file` は config.json のパス、`pointer` は `/docs/lang` など）と直し方の例を付ける。`parseJson` は読んだ値の行の位置を残さないので、型の誤りには行と字ではなく JSON Pointer を出す。それで直す場所は特定できる。組むコマンドの終了コードは 2（実行環境の誤り）にする。

### 4.5 `kumu doctor`

- doctor は設定ファイルの既知の全キーの型・空値を検査する。通常コマンドの検査範囲は、そのコマンドが受け取るキーのままにする。

- `doctor` も今は `fillEnv` の後に呼ばれる（`slides.ts:421,432`）。このまま設定ファイルの誤りで止めると、壊れた設定を診断として見せられない。そこで `doctor` だけは、設定の読み込み・構文・検査の誤りを止めずに `config` の診断項目（`status: "error"`、直し方付き）にして、残りの点検を続ける。値の読めたキーはそのまま使い、読めなかったキーは無いものとして扱う。
- 終了コードは診断の決まりどおり 1 にする（`slides.ts:443`。組むコマンドの 2 とは分ける）。
- 値の出どころを出すには、`a.flags` に値だけを詰めた後では、オプション・環境変数・ファイルのどれから来たかが分からない。そこで解決の結果を `{ value, source: "flag" | "env" | "config" | "default" }` で持ち、`runDoctor` に渡す。今 `env` を直接見ている値（`doctor.ts:553-557`。`theme_dir`・`docs.theme_file`・`composer`・`browser`）も、同じ解決結果から取る。

## 5. 実装

1. **`packages/cli/src/config.ts`（新規）**:
   - `readConfig(env)` → `{ path, raw?, error? }`。ファイル全体の検査（§4.4 の 1）だけを行い、例外は投げない。
   - `resolveSettings(args, keys, env, config)` → オプション名ごとの `{ value, source }` と、キーごとの検査の誤り。`keys` はそのコマンドが受け取るオプションで、`COMMANDS[cmd]` か `DOCS_COMMANDS[cmd]` から渡す。
   - 組むコマンドは、誤りがあれば最初の 1 つを `KumuError` にして投げる。`doctor` は誤りを診断項目に変える。
   - キーとオプションの対応は `slides.ts` と `docs.ts` の `ENV` から導き、表を二重に持たない（`ENV` を 1 か所にまとめ、両方から import する）。
2. **`packages/cli/src/slides.ts`**: `fillEnv` を `resolveSettings` に置き換え、その結果から `a.flags`・`a.bools` を埋める。`external` は §4.2 の表どおりにする。
3. **`packages/cli/src/docs.ts`**: `parse` で環境変数を埋めているループを、同じ関数に置き換える。
4. **`packages/cli/src/doctor.ts`**: §4.5。`DoctorOptions` に解決結果と、設定の誤りを受け取る欄を足す。
5. **テスト**（`packages/cli/test/`。`KUMU_HOME` を一時フォルダに向ける）。受け入れ条件:
   - 優先順位: オプション > 環境変数 > ファイル。環境変数の空文字はファイルの値を通す。
   - `external`: §4.2 の表の 4 通り。
   - パス: cwd・deck.json・config.json がそれぞれ別のフォルダにあるとき、設定ファイルの相対パスは config.json のフォルダから解け、`--assets`・`KUMU_ASSETS` の相対パスは今までどおり deck.json のフォルダから解ける。絶対パス、組み込みの `composer` 名、`docs.logo` の `https://` URL はそのまま使う。
   - 止まり方: 知らないキーは近い名前を示す。型の誤り・`null`・空文字・空配列・配列のキーへの文字列は、JSON Pointer と直し方を示す。構文の誤りは行と字を示す。
   - 使わないコマンドは止めない: 壊れたファイルでも `pages`・`thumbnails`・`inspect` が動く。`docs.lang` の誤りでスライドの `render` が止まらない（`cli-args.test.ts:74-115` の `KUMU_COMPOSER` のテストと同じ形）。
   - `doctor`: 構文の誤り・知らないキー・型の誤りのそれぞれで、`config` の項目が `error` になり、ほかの項目も出て、終了コードが 1 になる。JSON の出力と `--brief` の両方で確かめる。値の出どころ（`flag`・`env`・`config`・`default`）が出る。
6. **スキル**（AGENTS.md: 使い方は `skills/` だけに書く）: `kumu-slides/SKILL.md` の 46-52 行目と 93 行目、`kumu-docs/SKILL.md`、`*/references/install.md`、`kumu-slides/references/themes.md` に設定ファイルを書き足す。「同じシェルで export する」の前提は、設定ファイルでも渡せるように書き換える。スキルには渡し方ごとに何が起きるか（ファイルの値はシェルが変わっても残る、環境変数とオプションはそのシェルとその実行だけに効く、テーマの `copyright` はすべてに優先する、`external: false` は deck.json を打ち消さない）を並べ、どれを使うかは指示しない（agent-first.md）。編集後に `bun packages/cli/tools/gen_skills.ts` を実行する。
7. **リリースノート**（`docs/release.md` の手順）: 新しい機能として載せる。既存の環境変数とオプションの意味は変えないので、壊れる変更はない。
8. **確認**: `bun test`、`bunx tsc --noEmit -p .`。CLI の入口に触れるので `bun run test:node` も。

`fixtures/` の期待値とページのハッシュは変わらない。組む値の渡し方が増えるだけで、値そのものは変わらないためである。

## 6. 今回はやらないこと

| 見送るもの | 理由 | やるとき |
|---|---|---|
| 作業場所ごとの設定ファイル（cwd から上へ探す `kumu.json`） | `composer` は `.ts` のモジュールを実行するため、取ってきたリポジトリの中の設定で任意のコードが動く（direnv の「許可するまで読まない」のような仕組みが要る）。会社ごとの固定の値は、すでにテーマの `copyright`・`company` で持てる | 顧客ごとに作業場所を分ける運用で、`KUMU_HOME` の切り替えでは足りないと分かったとき |
| `kumu config set` などの書き込みコマンド | エージェントは JSON をツールで直接書ける | 手で書いた誤りが多いと分かったとき |
| `config.json` の JSON スキーマの公開 | 値が 11 個で、キーは環境変数と 1 対 1 | エディターの補完を求められたとき |
| `KUMU_CONFIG`（設定ファイルのパスを変える環境変数） | `KUMU_HOME` で足りる | — |

## 7. 推奨案と未決の点

次の点は推奨案のまま進める。変えたい場合だけ言ってほしい。

- 形式は JSON にする（§3.4。次の候補は TOML）。
- 作業場所ごとの設定ファイルは見送る（§6）。
- 配列の値は上の層で丸ごと置き換え、連結しない（§4.2）。
- `external: false` は「CLI からは決めない」の意味にし、deck.json の `true` を打ち消さない（§4.2。今の `KUMU_EXTERNAL=false` と同じ）。

未決の点はない。

## PR レビューで補った境界

- `init` のテンプレート複製では、設定ファイル・環境変数・引数の既定ロゴを読み込みと複製先検証の両方から除く。既定ロゴは後のビルドで補い、テンプレートに明示された画像の閉包検査は維持する。
- doctor の検証対象を、既存の点検で消費する 5 項目から設定ファイルの全 11 項目へ広げた。設定に由来するエラーと既存の環境変数エラーの診断を分ける。

- 利用者の指定により書体キャッシュの設定は削除し、CLI は `$KUMU_HOME/cache/fonts` に固定する。`fonts`・`KUMU_FONTS`・`--fonts` は提供しない。
