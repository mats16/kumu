# Google スライドとドキュメントへの公開

[手元で確認](preview.md)した後、Drive に実際のファイルを作成・更新します。保存先、ファイル名、アカウント、著作権表記を確認してください。`FOLDER_ID` は書き込み可能なフォルダーの ID に、著作権表記は自分のものに差し替えます。

## 認証する

`GOOGLE_OAUTH_ACCESS_TOKEN`、`GOOGLE_APPLICATION_CREDENTIALS` が指すユーザー認証情報、gcloud のアプリケーションデフォルト認証情報の順で探します。gcloud で設定する場合は次を実行し、ブラウザーでログインします。

```sh
gcloud auth application-default login --scopes="https://www.googleapis.com/auth/drive,https://www.googleapis.com/auth/presentations,https://www.googleapis.com/auth/documents,https://www.googleapis.com/auth/cloud-platform"
```

## 初回だけ新規作成する

形式に合うコマンドを一つ選びます。`new` は実行のたびにファイルを作成し、URL を返して原稿の設定ファイルに Google のファイル ID を書き戻します。この変更を保存し、共有範囲は Drive で別途確認します。

```sh
kumu new FOLDER_ID "20261216_注文処理の説明" deck.json --copyright "© Example"
```

```sh
kumu new FOLDER_ID "20261216_注文確認の手順" doc.md --copyright "© Example"
```

## スライドを更新する

```sh
kumu plan deck.json --copyright "© Example"
```

対象の URL と変更ページを確認します。置き換えるページではコメントの位置情報が失われます。オンラインでの編集を原稿に反映し、プレビューと同じテーマ、著者、コンポーザーを使ってください。更新後は `SLIDES_URL` を実際の URL に差し替えて画像を確認します。

```sh
kumu apply deck.json --copyright "© Example"
kumu thumbnails SLIDES_URL --out google-images
```

## 文書を更新する

`apply` は本文全体を置き換える場合があります。オンラインでの変更を先に Markdown に取り込み、`doc.md` の更新先を確認します。`DOC_URL` は作成時の URL に置き換えます。

```sh
kumu apply doc.md --copyright "© Example"
kumu check DOC_URL doc.md --out google-check
```

PDF で改ページを確認します。検査や復旧については英語の [Google スライド](../../kumu-slides/references/google-slides.md)と[文書ガイド](../../kumu-docs/SKILL.md)に詳細があります。
