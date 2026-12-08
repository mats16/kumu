// 組んだ文書を確かめる。
// doc.json（組む前の Doc）と組んだ文書（documents.get の JSON）を、1 行 1 要素の同じ形にして比べる。
import { codePoints, roundHalfEven, strip } from "@kumu/core/py";
import { paragraphStyle, type DocumentIR, type Run, type RunStyle } from "@kumu/docs-core/doc";
import { SMALL_PT, type StyleName, type Theme } from "@kumu/docs-core/theme";
import { mm } from "./write.ts";

type J = Record<string, any>;
import { render, visibleText } from "@kumu/docs-core/format";
export { render } from "@kumu/docs-core/format";
export { conform } from "@kumu/docs-core/conform";
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join("");
const HEAD_TAG: Record<string, string> = { TITLE: "TITLE", SUBTITLE: "SUBTITLE", HEADING_1: "H1", HEADING_2: "H2", HEADING_3: "H3" };

/** 段落の文字。リンクは [文字](URL) にする（レビューで出典を確かめられるように）。 */
export function mdText(p: J): string {
  return (p.elements ?? []).map((x: J) => {
    const t = x.textRun ?? {};
    const c: string = (t.content ?? "").replaceAll("\v", "\n"), url = t.textStyle?.link?.url;
    return url && c.trim() ? `[${c.replace(/\n+$/, "")}](${url})` + "\n".repeat(+c.endsWith("\n")) : c;
  }).join("");
}

/** レビューに渡すテキスト。見出しは #、表は 1 行を「 | 」でつなぎ、画像は［画像］、リンクは [文字](URL)。 */
export function textOf(doc: J): string {
  const out: string[] = [];
  for (const e of doc.body.content) {
    if (e.paragraph) {
      const p = e.paragraph, t = mdText(p);
      const head = ({ TITLE: "# ", SUBTITLE: "", HEADING_1: "## ", HEADING_2: "### ", HEADING_3: "#### " } as Record<string, string>)[p.paragraphStyle.namedStyleType ?? ""] ?? (p.bullet ? "- " : "");
      if (p.elements.some((x: J) => x.inlineObjectElement)) out.push("［画像］");
      if (strip(t)) out.push(head + strip(t));
    } else if (e.table) {
      for (const row of e.table.tableRows) out.push(row.tableCells.map((c: J) => c.content.filter((x: J) => x.paragraph).map((x: J) => strip(mdText(x.paragraph))).join(" ")).join(" | "));
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}


const plain = (rs: Run[]): Run[] => rs.map(([t]) => [t, {}]);
const literal = (s: string): string => render([[s, {}]]);
const g = (x: number) => String(Number(x.toPrecision(6))); // 有効 6 桁
const styleLine = (name: string, fontName: string | undefined, size: number, bold: boolean, c: string) => `STYLE ${name} ${fontName ?? "None"} ${g(size)}pt${bold ? " 太字" : ""} ${c}`;
const mmr = (v: number) => roundHalfEven((v * 25.4) / 72);
/** 幅は pt の整数で比べる（mm の 0.5 の丸めが両側で割れる） */
export const ptr = (v: number) => roundHalfEven(mm(v).magnitude);
const hexc = (c: J | undefined) => ["red", "green", "blue"].map((k) => roundHalfEven((c?.color?.rgbColor?.[k] ?? 0) * 255).toString(16).toUpperCase().padStart(2, "0")).join("");

/** 組む前の Doc を、比べる形（1 行 1 要素）にする。 */
export function canonDoc(d: DocumentIR): string[] {
  const t = d.theme;
  const out = [`PAGE ${roundHalfEven(t.page[0])}x${roundHalfEven(t.page[1])} 余白 ${roundHalfEven(t.marginTb)}/${roundHalfEven(t.marginLr)}`];
  for (const [n, [size, bold, c]] of Object.entries(t.styles)) out.push(styleLine(n, t.font, size, bold, c));
  for (const b of d.blocks) {
    if ("runs" in b) {
      const style = paragraphStyle(b), rs = b.runs;
      out.push(`${HEAD_TAG[style] ?? (b.kind === "quote" ? "QUOTE" : b.kind === "source" ? "SRC" : "P")} ${render(rs)}`);
    } else if (b.kind === "list") {
      for (const { runs: rs, level: lvl } of b.items) {
        out.push(`${b.ordered ? "OL" : "UL"}${lvl} ${render(rs.length ? [[rs[0]![0].replace(/^\t+/, ""), rs[0]![1]], ...rs.slice(1)] : rs)}`);
      }
    } else if (b.kind === "code") out.push("CODE " + literal(b.text.replaceAll("\n", "⏎")));
    else if (b.kind === "image") out.push(`IMG ${ptr(b.widthMm)}pt`, ...(b.caption ? [`CAPTION ${literal(b.caption)}`] : []));
    else if (b.kind === "table") {
      const { rows, caption: cap, widths } = b;
      if (cap) out.push(`CAPTION ${literal(cap)}`);
      out.push(`TABLE ${rows.length}x${rows[0]!.length} ` + (widths ? widths.map(ptr).join("/") : "均等"));
      rows.forEach((row, r) => out.push("ROW " + row.map((c) => render(r === 0 ? plain(c) : c)).join(" | "))); // 見出しの行の太字は表が付ける
    } else if (b.kind === "pageBreak") out.push("BREAK");
    else if (b.kind === "cover") {
      out.push(...b.lines.map((x) => `TITLE ${literal(x)}`));
      const left = literal(b.left ?? "");
      if (b.logo) out.push(left ? `COVER ${left} IMG ${ptr(70)}pt` : `IMG ${ptr(70)}pt`);
      else if (left) out.push(`CAPTION ${left}`); // ロゴがなければ、左の語は中央寄せの段落
    }
  }
  return out;
}

/** 組んだ文書の段落の文字を (文字, 書式) の並びにする。書式は太字・赤（テーマの赤の太字）・リンク・mono だけ見る（render と同じ）。 */
export function runsOf(p: J, t: Theme, flat = false): Run[] {
  const rs: Run[] = [];
  for (const x of p.elements ?? []) {
    const text: string | undefined = x.textRun?.content.replaceAll("\n", "");
    if (!text) continue;
    const ts = x.textRun.textStyle ?? {}, st: RunStyle = {};
    if (!flat) {
      if (ts.bold === true) {
        st.bold = true;
        if (hexc(ts.foregroundColor) === t.red) st.red = true;
      }
      if (ts.link?.url) st.link = { url: ts.link.url };
      if (ts.weightedFontFamily?.fontFamily === t.mono) st.code = true;
    }
    const last = rs.at(-1);
    if (last && JSON.stringify(last[1]) === JSON.stringify(st)) last[0] += text;
    else rs.push([text, st]);
  }
  return rs;
}

/** 組んだ文書（documents.get の JSON）を、canonDoc と同じ形にする。書式で塊の種類を見分ける（引用は左の線、コードは塗り、題は中央）。t は doc.json のテーマ。 */
export function canonJson(doc: J, t: Theme): string[] {
  const st = doc.documentStyle, objs = doc.inlineObjects ?? {}, lists = doc.lists ?? {};
  const m = (k: string) => st[k]?.magnitude ?? 72;
  const out = [`PAGE ${mmr(st.pageSize.width.magnitude)}x${mmr(st.pageSize.height.magnitude)} 余白 ${mmr(m("marginTop"))}/${mmr(m("marginLeft"))}`];
  const ns: Record<string, J> = Object.fromEntries(doc.namedStyles.styles.map((x: J) => [x.namedStyleType, x.textStyle ?? {}]));
  for (const n of Object.keys(t.styles) as StyleName[]) {
    const ts = ns[n] ?? {};
    out.push(styleLine(n, ts.weightedFontFamily?.fontFamily, ts.fontSize?.magnitude ?? 0, ts.bold === true, hexc(ts.foregroundColor)));
  }
  for (const e of doc.body.content) {
    if (e.table) {
      const tb = e.table, cps: J[] = tb.tableStyle?.tableColumnProperties ?? [];
      const fixed = cps.length && cps.every((c) => c.widthType === "FIXED_WIDTH");
      out.push(`TABLE ${tb.rows}x${tb.columns} ` + (fixed ? cps.map((c) => roundHalfEven(c.width.magnitude)).join("/") : "均等"));
      tb.tableRows.forEach((row: J, r: number) => out.push("ROW " + row.tableCells.map((c: J) => strip(c.content.filter((x: J) => x.paragraph).map((x: J) => render(runsOf(x.paragraph, t, r === 0))).join(" "))).join(" | ")));
      continue;
    }
    const p = e.paragraph;
    if (!p) continue;
    if (p.elements.some((x: J) => x.pageBreak)) out.push("BREAK");
    const text = render(runsOf(p, t));
    const img = p.elements.find((x: J) => x.inlineObjectElement)?.inlineObjectElement.inlineObjectId;
    if (img) {
      const w = roundHalfEven(objs[img].inlineObjectProperties.embeddedObject.size.width.magnitude);
      out.push(text ? `COVER ${text} IMG ${w}pt` : `IMG ${w}pt`);
      continue;
    }
    if (!text) continue;
    const ps = p.paragraphStyle, nst = ps.namedStyleType ?? "NORMAL_TEXT";
    const small = p.elements.some((x: J) => x.textRun?.textStyle?.fontSize?.magnitude === SMALL_PT);
    if (p.bullet) {
      const lvl = p.bullet.nestingLevel ?? 0;
      const gl = (lists[p.bullet.listId]?.listProperties?.nestingLevels ?? Array(lvl + 1).fill({}))[lvl] ?? {};
      out.push(`${![undefined, "GLYPH_TYPE_UNSPECIFIED", "NONE"].includes(gl.glyphType) ? "OL" : "UL"}${lvl + 1} ${text}`);
    } else if (HEAD_TAG[nst]) out.push(`${HEAD_TAG[nst]} ${text}`);
    else if (ps.shading?.backgroundColor?.color) out.push("CODE " + render(runsOf(p, t, true)));
    else if (ps.borderLeft?.width?.magnitude) out.push(`QUOTE ${text}`);
    else if (ps.alignment === "CENTER") out.push(`CAPTION ${text}`);
    else out.push(`${small ? "SRC" : "P"} ${text}`);
  }
  return out;
}

/** difflib.unified_diff(a, b, n=0) の @@ と -・+ の行（--- と +++ の頭は付けない）。 */
export function unifiedDiff(a: string[], b: string[]): string[] {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1)); // a[i:] と b[j:] の最長の共通部分の長さ
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const range = (s: number, len: number) => (len === 1 ? `${s + 1}` : `${len ? s + 1 : s},${len}`);
  const out: string[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { i++; j++; continue; }
    const i0 = i, j0 = j;
    while ((i < n || j < m) && !(i < n && j < m && a[i] === b[j])) {
      if (j >= m || (i < n && L[i + 1]![j]! >= L[i]![j + 1]!)) i++;
      else j++;
    }
    out.push(`@@ -${range(i0, i - i0)} +${range(j0, j - j0)} @@`, ...a.slice(i0, i).map((x) => "-" + x), ...b.slice(j0, j).map((x) => "+" + x));
  }
  return out;
}

/** doc.json（組む前の Doc）と組んだ文書の差。- は doc.json、+ は組んだ文書。 */
export const fidelity = (d: DocumentIR, doc: J): string[] => unifiedDiff(canonDoc(d), canonJson(doc, d.theme));

/** 節ごとの骨組み（箇条書きの段ごとの項目の数、表の大きさ、図の数）。言葉の違う版どうしを比べる。節は、文字のある見出しのうち、いちばん上の段で分ける。先頭は表紙。 */
export function skeleton(doc: J, t: Theme): [string, string][] {
  const heads = doc.body.content.map((e: J) => e.paragraph).filter((p: J | undefined) => p && (p.paragraphStyle.namedStyleType ?? "").startsWith("HEADING_") && visibleText(runsOf(p, t, true)))
    .map((p: J) => p.paragraphStyle.namedStyleType as string);
  const top = heads.length ? heads.sort()[0] : "HEADING_1";
  const secs: [string, Map<string, number>][] = [["（表紙）", new Map()]];
  const add = (k: string) => secs.at(-1)![1].set(k, (secs.at(-1)![1].get(k) ?? 0) + 1);
  for (const e of doc.body.content) {
    if (e.table) add(`表 ${e.table.rows}×${e.table.columns}`);
    else if (e.paragraph) {
      const p = e.paragraph, text = visibleText(runsOf(p, t, true));
      if (p.paragraphStyle.namedStyleType === top && text) secs.push([text, new Map()]);
      else if (p.bullet) add(`箇条書き ${(p.bullet.nestingLevel ?? 0) + 1} 段目`);
      if (p.elements.some((x: J) => x.inlineObjectElement)) add("図");
    }
  }
  return secs.map(([n, c]) => [n, [...c].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k} ${v}`).join("、") || "なし"]);
}

type SkeletonDifference = { section: string; accepted: boolean; message: string };

/** 元（a）と組んだ文書（b）の骨組みを、節の順に並べて違うところを出す。節名は承認との照合用に省略せず残す。 */
export function compareSkeleton(a: [string, string][], b: [string, string][], approvals: string[] = []): SkeletonDifference[] {
  // 差のない節も含めて承認先を一度だけ決め、接頭辞が同じ短い節へ承認を広げない。
  const names = [...new Set([...b.map(([name]) => name), "（なし）"])].sort((x, y) => codePoints(y).length - codePoints(x).length);
  const approved = new Set(approvals.map((entry) => names.find((name) => entry.startsWith(`${name}: `))).filter((name) => name !== undefined));
  const out: SkeletonDifference[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x && y && x[1] === y[1]) continue;
    const section = y?.[0] ?? "（なし）";
    out.push({ section, accepted: approved.has(section), message: `節 ${i}: 元「${x ? cut(x[0], 24) : "（なし）"}」${x ? x[1] : ""} ／ 組んだ文書「${y ? cut(y[0], 24) : "（なし）"}」${y ? y[1] : ""}` });
  }
  return out;
}
