import { strip } from "@kumu/core/py";
import type { Run } from "./doc.ts";
const ASCII = /[ -~]+/g;
const escapeInline = (s: string): string => s.replace(/[\\*`[\]<>()]/gu, "\\$&");

/** 比較用の符号化や書式を含まない、表示上の段落の文字。 */
export const visibleText = (rs: Run[]): string => strip(rs.map(([text]) => text).join("").replaceAll("\v", "\n"));

/** (文字, 書式) の並びを、比べる形の 1 行にする（**太字**・<mark>強調の色の太字</mark>・[リンク](URL)・`コード`、段落の中の改行は ⏎）。 */
export function render(rs: Run[]): string {
  return strip(rs.map(([t0, st]) => {
    // 生の記号をすべて符号化してから、書式の区切りを加える（隣の run に依存させない）。
    let t = escapeInline(t0.replaceAll("\v", "⏎"));
    if (st.code) t = t.replace(ASCII, (m) => `\`${m}\``); // コードは英数字だけが mono になる
    if (st.link) t = `[${t}](${escapeInline(st.link.url)})`;
    return st.red ? `<mark>${t}</mark>` : st.bold ? `**${t}**` : t;
  }).join(""));
}


/** スライドと同じ著作権表示と、名前の末尾の秘密区分。資料名は出さない。 */
export function footerText(name: string, copyright: string): string {
  const c = /(?:^|[｜|])\s*(Internal Only|Confidential)\s*$/i.exec(name);
  return copyright + (c ? `｜${c[1]}` : "");
}
