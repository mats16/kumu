# 調査結果と画像を再利用する

資料があるフォルダーで検索します。結果はファイルのパスと抜粋を含む JSON です。2 行目は出典と事実の台帳に絞ります。

```sh
kumu search "注文" --root-dir .
kumu search "注文" --kind refs --root-dir .
```

## 原稿に根拠を紐付ける

[台帳](../../kumu-core/references/ledger.md)は出典と事実を `refs.json` に記録します。ボードには未確認の問いも書けます。資料で事実として述べる前に、原文と照合して根拠を記録します。ID が一致しても、記述の正確さまでは保証されません。

- スライドは `kumu refs-dump refs.json` と HTML を照合し、出典をページ内に書きます。
- 文書はフロントマターに `refs: refs.json`、該当する見出しの下に `<!-- facts: F1 -->` と書きます。

`F1` は[台帳の形式](../../kumu-core/references/ledger-format.md)に沿って登録した実際の ID に置き換えます。資料を移動するときは台帳も一緒に移します。

## ロゴを再利用する

スライドは[共有画像](../../kumu-core/references/shared-images.md)を HTML のあるフォルダー配下にコピーし、相対パスを指定します。
