# 調査結果と画像を再利用する

資料があるフォルダーで検索します。結果はファイルのパスと抜粋を含む JSON です。2 行目は出典と事実の台帳に絞ります。

```sh
kumu search "注文" --root-dir .
kumu search "注文" --kind refs --root-dir .
```

## 原稿に根拠を紐付ける

[台帳](../../kumu-core/references/ledger.md)は出典と事実を `refs.json` に記録します。ボードには未確認の問いも書けます。資料で事実として述べる前に、原文と照合して根拠を記録します。ID が一致しても、記述の正確さまでは保証されません。

- スライドでは資料の設定に `"refs": "refs.json"`、該当する本文ページに `"factIds": ["F1"]` を加えます。
- 文書では同じ設定を使い、該当する見出しの下に `<!-- facts: F1 -->` と書きます。

`F1` は[台帳の形式](../../kumu-core/references/ledger-format.md)に沿って登録した実際の ID に置き換えます。資料を移動するときは台帳も一緒に移します。

## ロゴを再利用する

画像を取得する前に `~/.kumu/assets` または `$KUMU_HOME/assets` を確認します。ホーム配下の `assets/team/logo.png` は `asset:team/logo.png` として参照できます。別の環境で編集する場合は同じ場所に画像を置くか、資料に同梱して相対パスで指定します。詳細は英語の[共有画像](../../kumu-core/references/shared-images.md)と[検索オプション](../../kumu-core/references/search.md)にあります。
