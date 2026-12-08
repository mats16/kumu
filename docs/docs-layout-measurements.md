# Docs の行送りと段落間余白

2026-12-08 に Google Docs を作り、PDF を `pdftotext -bbox` で読み取った。各書体で 10.5pt、行間 100%、段落の上下余白 0 の段落を 2 つ並べ、同じ書体の文字上端の差を測った。書体の ascent/descent は Google Fonts の TTF の hhea を読んだ。測定用文書は終了時にゴミ箱へ移動した。

| 書体 | ascent + descent (em) | Google PDF の行送り (pt) | (ascent + descent) × 10.5 × 1.3 |
|---|---:|---:|---:|
| Noto Sans JP | 1.448 | 19.765198 | 19.765200 |
| BIZ UDPGothic | 1 | 13.649993 | 13.650000 |
| BIZ UDGothic | 1 | 13.650009 | 13.650000 |
| Noto Serif JP | 1.437 | 19.615048 | 19.615050 |

Noto Sans JP の同じ 10.5pt の段落に対し、前の `spaceBelow=20pt`、次の `spaceAbove=30pt` とした。文字上端の差は 49.765199pt で、通常の行送り 19.7652pt に **max(20, 30)=30pt** を足した値だった。

`paginateDocument` はこの行送り式と余白の max を使う。字幅は実 TTF、オフライン lint では埋め込み済みの見積もり表を使う。表セルは 5pt。改ページ位置・表紙・画像段落の細部まで Google と一致するとの検証ではないので、レイアウト lint は warn とし、最終レイアウトは Google PDF で確認する。
