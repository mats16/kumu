# Google スライドとの表示比較

Google の画像と同じ寸法で SVG を描き、拡大縮小せず画素を比較します。図形の位置と寸法はポイント単位で比較し、既定の許容差はページ幅と高さのそれぞれ 0.25% です。幅 960 pt では 2.4 pt、800 px なら 2 px に相当します。

## 比較を再現する

[Google からの取得](../../packages/slides-google/src/google/reference.ts)と[保存済みデータの読み込み](../../packages/slides-google/src/compare/reference.ts)は同じ形式の参照データを返します。手元の見本を使うと Google に接続せずに比較できます。

```sh
bun run kumu compare fixtures/parity/deck.json --google fixtures/compare/parity/medium --out cmp --copyright "© Example" --company Example --assets fixtures/assets
```

## 結果を読む

[比較処理](../../packages/slides-google/src/compare/)のうち、座標と寸法は `structure.ts`、画素は `pixels.ts`、行の位置は `text-lines.ts` が担当します。行単位の比較には large の見本を使います。測定不能な枠を一致として数えないようにします。

まず文字の折り返しが変わった行を探します。次に図形の位置、文字のベースライン、文字以外の画素を区別します。同じ SVG を Chrome でも描くと、ラスタライズの差を調べられます。

## 調整用と評価用の見本

`fixtures/fit/` は Google が改行するまでに許容する幅を測るための見本です。調整後の評価には `fixtures/corpus/` を使います。評価用の結果に合わせて定数を選ぶと、未知の文章に対する精度を測れなくなります。過去の比較表と計測条件は[英語の記録](https://mats16.github.io/kumu/compare.html)にあります。
