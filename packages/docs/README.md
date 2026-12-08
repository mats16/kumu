# kumu-docs

markdown で書いた文書（`doc.md`）を Google Docs に組み、組んだ文書を点検して doc.md と照らすパッケージ。ai-desktools の `build-docs`（`docs.py`・`doc_lint.py`）を移して始めた。npm にはまだ公開しない。スライドは [kumu](https://www.npmjs.com/package/kumu)。

この checkout で `bun install` してから、Bun 1.4.5 で実行する（`bun run kumu-docs <コマンド>`。以下は `node_modules/.bin` を PATH に入れた例）。Node 向けの配布物はまだ作らない。doc.md の頭に `apiVersion: docs/v1` と書けば、`kumu new`・`build`・`check`・`init` に doc.md を渡しても kumu-docs として動く（`themes`・`lint`・`export` と、doc.md を省いたときは kumu-docs で）。

```sh
kumu-docs new <Drive のフォルダ> 20261204_<名前> doc.md --copyright "© 2026 Example, Inc. All rights reserved."   # 空の Google Doc を作って組む
kumu-docs build <文書の URL> doc.md --copyright …       # 組み直す（URL は変わらない。画面で直されているか、未解決のコメントがあれば止まる。--force）
kumu-docs check <文書の URL> doc.md                       # JSON・テキスト・lint・PDF・ページの画像（pdftoppm があれば）と、doc.md との照合
kumu-docs lint doc.json                                   # documents.get の JSON だけを点検する（Google を呼ばない）
kumu-docs export <文書の URL> out.docx                    # Word か PDF で書き出す
kumu-docs themes --theme-file themes/docs/acme.json      # テーマの名前と説明
kumu-docs init recipes/poc/templates/poc_plan/doc.md      # テンプレートを写して ./doc.md を作る
```

doc.md の書き方・テーマのファイルの形は、ai-desktools の `skills/build-docs/`（SKILL.md・themes.md）にある。設定のファイルは読まないので、著作権表示（`--copyright`・`KUMU_COPYRIGHT`）、テーマのファイル（`--theme-file`）、既定のテーマ（`--default-theme`）、表紙のロゴ（`--logo`）、画像のフォルダ（`--assets`）、言語（`--lang`）は引数で渡す。

## テスト

`fixtures/docs/samples/*.md` を読んで組んだ結果（塊・警告・送る要求）を、`packages/docs/test/build.test.ts` が期待値（`fixtures/docs/expected/`）と値で比べる。Google と mermaid-cli は呼ばない（決まった返事を返す偽物にする）。意図して出力を変えたら `KUMU_WRITE_FIXTURES=1 bun test packages/docs` で書き直し、PR に理由を書く。

lint と照合は `check.test.ts` で確かめる。決まりの ID（`doc/…`・`text/…`）と指摘の頭の名前（`label`）は `RULES` が持つ。Python 版に合わせない。本文の指紋はキーを並べた JSON（`canonJson`）の sha1 で、appProperties の `kumu_doc_body` に、書体は `kumu_doc_fonts` に残す。本物の Google での確認は `KUMU_TEST_DRIVE_FOLDER_ID=<テスト専用の Drive のフォルダの ID> bun test packages/docs/test/live.test.ts`（組んだ文書は終わりにゴミ箱に移す）。

## まだないもの

| ai-desktools の build-docs | 理由・代わり |
|---|---|
| `docs.py wording`・`wording.py`・yomiyasu の言い回し | 判断をワークスペースのファイルに残す仕組みなので ai-desktools に残す（docs/lint.md） |
| 出典の表にない数字（`refs.py`）・ワークスペースの点検（`checks.py`）・`lint_runs.jsonl` | 資料のフォルダとワークスペースを読むので ai-desktools に残す |
| `doc_layout.py`（PDF の行の位置で測る、ページの末尾の見出し・余白へのはみ出し・下の空き） | Pillow と `pdftotext -bbox-layout` が要る。check は PDF とページの画像までを作る |
| `docs_doctor.py`・desk.toml の `[docs]`・`recipes/` からテンプレートを名前で探す | ライブラリはワークスペースを読まない。テンプレートは `check --template <doc.md>`・`init <doc.md>` でパスを渡す |
| 組んだ doc.md のフォルダ（appProperties の `docs_py_src`） | 書かない。check には doc.md のパスを渡す |
| `seen.json`（wording が check を見たかの印） | wording を移していないので書かない |
