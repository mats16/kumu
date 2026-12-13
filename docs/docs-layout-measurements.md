# Line pitch and paragraph spacing in Docs

On December 8, 2026, we created a Google Doc and examined the PDF using `pdftotext -bbox`. For each font we set two consecutive paragraphs at 10.5 pt with 100% line spacing and zero paragraph margins, then measured the distance between the tops of their glyphs. Ascents and descents came from the Google Fonts TTF `hhea` table. We moved the test document to trash afterward.

| Font | Ascent + descent (em) | Google PDF pitch (pt) | (Ascent + descent) × 10.5 × 1.3 |
|---|---:|---:|---:|
| Noto Sans JP | 1.448 | 19.765198 | 19.765200 |
| BIZ UDPGothic | 1 | 13.649993 | 13.650000 |
| BIZ UDGothic | 1 | 13.650009 | 13.650000 |
| Noto Serif JP | 1.437 | 19.615048 | 19.615050 |

For the same 10.5 pt Noto Sans JP paragraphs, setting `spaceBelow=20pt` on the first and `spaceAbove=30pt` on the second gave 49.765199 pt. This equals the normal pitch of 19.7652 pt plus **max(20, 30) = 30 pt**.

`paginateDocument` uses this formula and the larger of the two margins. It measures widths from real TTFs. Offline lint uses embedded width estimates. Table cells have 5 pt padding. These measurements leave exact page breaks, covers and image paragraphs unverified. Layout lint gives warnings. Check the final layout in Google's PDF.
