import { strip } from "@kumu/core/py";
import type { Run } from "./doc.ts";
const ASCII = /[ -~]+/g;
/** (文字, 書式) の並びを、比べる形の 1 行にする（**太字**・<mark>強調の色の太字</mark>・[リンク](URL)・`コード`、段落の中の改行は ⏎）。 */
export function render(rs: Run[]): string {
  return strip(rs.map(([t0, st]) => {
    // 直前のバックスラッシュも符号化し、文字としてのタグと書式のタグを区別する。
    let t = t0.replaceAll("\v", "⏎").replace(/(\\*)(<\/?mark(?=[>\s/]))/giu, (_, slashes: string, tag: string) => "\\".repeat(slashes.length * 2 + 1) + tag);
    if (st.code) t = t.replace(ASCII, (m) => `\`${m}\``); // コードは英数字だけが mono になる
    if (st.link) t = `[${t}](${st.link.url})`;
    return st.red ? `<mark>${t}</mark>` : st.bold ? `**${t}**` : t;
  }).join(""));
}


/** スライドと同じ著作権表示と、名前の末尾の秘密区分。資料名は出さない。 */
export function footerText(name: string, copyright: string): string {
  const c = /(?:^|[｜|])\s*(Internal Only|Confidential)\s*$/i.exec(name);
  return copyright + (c ? `｜${c[1]}` : "");
}
