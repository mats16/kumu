// 塊を Docs API の要求にする。位置は UTF-16 の単位（JS の length）。
import { roundHalfEven } from "@kumu/core/py";
import { paragraphStyle, type Block, type Run } from "@kumu/docs-core/doc";
import { CODE_LS, CODE_PT, COVER_PT, SMALL_PT, TIGHT, type StyleName, type Theme } from "@kumu/docs-core/theme";

export type Req = Record<string, any>;
export const P_FIELDS = "namedStyleType,alignment,indentStart,indentFirstLine,indentEnd,shading,borderTop,borderBottom,borderLeft,borderRight,"
  + "spaceAbove,spaceBelow,lineSpacing,keepWithNext";
export const T_FIELDS = "bold,italic,underline,strikethrough,link,weightedFontFamily,fontSize,foregroundColor,backgroundColor"; // 書かない項目は、名前付きスタイルに戻す
const ASCII = /[ -~]+/g;

export const color = (h: string) => ({ color: { rgbColor: { red: parseInt(h.slice(0, 2), 16) / 255, green: parseInt(h.slice(2, 4), 16) / 255, blue: parseInt(h.slice(4, 6), 16) / 255 } } });
export const pt = (v: number) => ({ magnitude: v, unit: "PT" });
export const mm = (v: number) => pt(roundHalfEven((v * 72) / 25.4, 2));
export const font = (name: string, bold = false) => ({ weightedFontFamily: { fontFamily: name, weight: bold ? 700 : 400 } });

/** 用紙・余白と、名前付きスタイル（書体・大きさ・色・空き）。見出しは次の段落と同じページに置く。 */
export function styleReqs(t: Theme): Req[] {
  const r: Req[] = [{
    updateDocumentStyle: {
      documentStyle: {
        pageSize: { width: mm(t.page[0]), height: mm(t.page[1]) }, marginTop: mm(t.marginTb), marginBottom: mm(t.marginTb),
        marginLeft: mm(t.marginLr), marginRight: mm(t.marginLr), documentFormat: { documentMode: "PAGES" },
      },
      fields: "pageSize,marginTop,marginBottom,marginLeft,marginRight,documentFormat",
    },
  }];
  for (const [name, [size, bold, c, above, below, spacing]] of Object.entries(t.styles)) {
    r.push({
      updateNamedStyle: {
        namedStyle: {
          namedStyleType: name,
          textStyle: { ...font(t.font, bold), fontSize: pt(size), bold, foregroundColor: color(c) },
          paragraphStyle: { spaceAbove: pt(above), spaceBelow: pt(below), lineSpacing: spacing, keepWithNext: name !== "NORMAL_TEXT" },
        },
        fields: "namedStyleType,textStyle.weightedFontFamily,textStyle.fontSize,textStyle.bold,textStyle.foregroundColor,"
          + "paragraphStyle.spaceAbove,paragraphStyle.spaceBelow,paragraphStyle.lineSpacing,paragraphStyle.keepWithNext",
      },
    });
  }
  return r;
}

/** 本文の末尾（cur）に塊を足していく要求を作る。要求は前から順に効くので、足すたびに cur を進める。 */
export class Writer {
  reqs: Req[] = [];
  readonly t: Theme;
  cur: number;
  constructor(t: Theme, cur: number) {
    this.t = t;
    this.cur = cur;
  }

  /** 1 段落を足す。pstyle・tstyle は段落全体の書式（P_FIELDS・T_FIELDS の中のもの）。 */
  text(rs: Run[], style: StyleName = "NORMAL_TEXT", pstyle?: Req, tstyle?: Req, size?: number): number {
    const text = rs.map(([t]) => t).join("") + "\n";
    const s = this.cur, n = text.length;
    const range = { startIndex: s, endIndex: s + n };
    this.reqs.push({ insertText: { location: { index: s }, text } },
      { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: style, ...pstyle }, fields: P_FIELDS } },
      { updateTextStyle: { range, textStyle: { ...tstyle, ...(size ? { fontSize: pt(size) } : {}) }, fields: T_FIELDS } });
    this.styles(s, rs, size);
    this.cur += n;
    return s;
  }

  styles(s: number, rs: Run[], size?: number): void {
    for (const [t, st] of rs) {
      if (st.code) this.mono(s, t, size || CODE_PT);
      const ts: Req = {};
      if (st.bold) ts.bold = st.bold;
      if (st.link) ts.link = st.link;
      if (st.red) ts.foregroundColor = color(this.t.red);
      if (Object.keys(ts).length) this.reqs.push({ updateTextStyle: { range: { startIndex: s, endIndex: s + t.length }, textStyle: ts, fields: Object.keys(ts).join(",") } });
      s += t.length;
    }
  }

  /** 英数字の続きだけ mono にする（和文は本文の書体のまま）。 */
  mono(s: number, t: string, size: number): void {
    for (const m of t.matchAll(ASCII)) {
      const a = s + m.index;
      this.reqs.push({ updateTextStyle: { range: { startIndex: a, endIndex: a + m[0].length }, textStyle: { ...font(this.t.mono), fontSize: pt(size) }, fields: "weightedFontFamily,fontSize" } });
    }
  }

  /** 表のほかの塊。uri は画像の src → Google が読める URL。 */
  block(b: Block, uri: Record<string, string>): void {
    const t = this.t;
    if ("runs" in b) {
      const style = paragraphStyle(b), rs = b.runs;
      if (b.kind === "quote") {
        // 線は文字の左端から内側の余白と線の太さだけ左に描かれる。字下げをその分にすると、線が本文の左端に来る。1 行目は indentFirstLine なので両方に入れる
        const ind = pt(8 + 3);
        this.text(rs, "NORMAL_TEXT", { indentStart: ind, indentFirstLine: ind, borderLeft: { color: color(t.rule), width: pt(3), padding: pt(8), dashStyle: "SOLID" } }, { foregroundColor: color(t.sub) });
      } else if (b.kind === "citation") this.text(rs, "NORMAL_TEXT", { spaceBelow: pt(10), lineSpacing: TIGHT }, { foregroundColor: color(t.sub) }, SMALL_PT);
      else this.text(rs, style, b.kind === "paragraph" && b.keepWithNext ? { keepWithNext: true } : undefined);
    } else if (b.kind === "list") {
      const numbered = b.ordered, items = b.items.map((item): Run[] => item.level === 2 ? item.runs.length ? [["\t" + item.runs[0]![0], item.runs[0]![1]], ...item.runs.slice(1)] : [["\t", {}]] : item.runs);
      const s = this.cur;
      items.forEach((rs, i) => this.text(rs, "NORMAL_TEXT", i < items.length - 1 ? { spaceBelow: pt(3) } : undefined)); // 項目の間は詰め、最後の項目のあとは本文と同じだけ空ける
      this.reqs.push({ createParagraphBullets: { range: { startIndex: s, endIndex: this.cur }, bulletPreset: numbered ? "NUMBERED_DECIMAL_ALPHA_ROMAN" : "BULLET_DISC_CIRCLE_SQUARE" } });
      for (const rs of items) if (rs.length) this.cur -= rs[0]![0].length - rs[0]![0].replace(/^\t+/, "").length; // 段を決めた頭のタブは、API が消す
    } else if (b.kind === "code") { // 1 つの段落にし、行は段落の中の改行（\v）でつなぐ（塗りが行の間で切れない）
      // 塗りには内側の余白がないので、塗りと同じ色の枠線の padding で取る。枠は字下げの分だけ外に出るので、その分を字下げして本文の端にそろえる
      const edge = { color: color(t.panel), width: pt(0.75), padding: pt(6), dashStyle: "SOLID" }, ind = pt(6 + 0.75);
      const code = b.text.replaceAll("\n", "\v");
      const s = this.text([[code, {}]], "NORMAL_TEXT", {
        shading: { backgroundColor: color(t.panel) }, lineSpacing: CODE_LS, spaceAbove: pt(10), spaceBelow: pt(14),
        indentStart: ind, indentFirstLine: ind, indentEnd: ind, borderTop: edge, borderBottom: edge, borderLeft: edge, borderRight: edge,
      }, undefined, CODE_PT);
      this.mono(s, code, CODE_PT);
    } else if (b.kind === "image") {
      const { src, caption, widthMm: width } = b;
      const s = this.cur;
      this.reqs.push({ insertText: { location: { index: s }, text: "\n" } },
        { insertInlineImage: { location: { index: s }, uri: uri[src], objectSize: { width: mm(width) } } },
        { updateParagraphStyle: { range: { startIndex: s, endIndex: s + 2 }, paragraphStyle: { namedStyleType: "NORMAL_TEXT", alignment: "CENTER", keepWithNext: !!caption, spaceAbove: pt(6) }, fields: P_FIELDS } });
      this.cur += 2;
      if (caption) this.text([[caption, {}]], "NORMAL_TEXT", { alignment: "CENTER", spaceBelow: pt(12), lineSpacing: TIGHT }, { foregroundColor: color(t.sub) }, SMALL_PT);
    } else if (b.kind === "cover") { // 上に空きを取り、題を中央に。左の語とロゴは 1 つの段落に並べる（表を使わない）
      const { lines, left, logo } = b;
      lines.forEach((x, i) => this.text([[x, {}]], "TITLE", { alignment: "CENTER", spaceAbove: pt(i === 0 ? 120 : 0), spaceBelow: pt(8) }, undefined, COVER_PT));
      const s = this.cur;
      const lead = (left ?? "") + (left && logo ? "　".repeat(6) : ""); // 左の語とロゴの間
      const img = logo ? 1 : 0;
      this.reqs.push({ insertText: { location: { index: s }, text: lead + "\n" } });
      if (logo) this.reqs.push({ insertInlineImage: { location: { index: s + lead.length }, uri: uri[logo], objectSize: { width: mm(70) } } });
      this.reqs.push({ updateParagraphStyle: { range: { startIndex: s, endIndex: s + lead.length + 1 + img }, paragraphStyle: { namedStyleType: "NORMAL_TEXT", alignment: "CENTER", spaceAbove: pt(90) }, fields: P_FIELDS } },
        { updateTextStyle: { range: { startIndex: s, endIndex: s + lead.length + 1 }, textStyle: { fontSize: pt(20) }, fields: T_FIELDS } });
      this.cur += lead.length + 1 + img;
    } else if (b.kind === "pageBreak") {
      this.reqs.push({ insertPageBreak: { location: { index: this.cur } } });
      this.cur += 2; // 改ページと、そのあとの改行
    }
  }
}

/** 表を cur に入れる 1 回目の要求。API は表の前に改行を 1 つ入れるので、その段落を表の題にする（題がなければ空の段落のまま）。 */
export function tableReqs(t: Theme, cur: number, nr: number, nc: number, caption: string | null): Req[] {
  const r: Req[] = [{ insertTable: { rows: nr, columns: nc, location: { index: cur } } }];
  if (caption) r.push({ insertText: { location: { index: cur }, text: caption } },
    { updateParagraphStyle: { range: { startIndex: cur, endIndex: cur + caption.length + 1 }, paragraphStyle: { namedStyleType: "NORMAL_TEXT", alignment: "CENTER", keepWithNext: true, spaceAbove: pt(6), lineSpacing: TIGHT }, fields: P_FIELDS } },
    { updateTextStyle: { range: { startIndex: cur, endIndex: cur + caption.length }, textStyle: { foregroundColor: color(t.sub), fontSize: pt(SMALL_PT) }, fields: T_FIELDS } });
  return r;
}

/** 表のセルを埋め、罫線・地・見出しの行の固定・列の幅を入れる 2 回目の要求。at は表の位置、cellAt(r, c) はセルの中の段落の先頭（入れたあとの JSON から）。
 * 後ろのセルから埋める（前のセルの位置がずれない）。 */
export function cellReqs(t: Theme, at: number, rows: Run[][][], widths: number[] | null, cellAt: (r: number, c: number) => number): Req[] {
  const nr = rows.length, nc = rows[0]!.length;
  const w = new Writer(t, 0);
  for (let r = nr - 1; r >= 0; r--) {
    for (let c = nc - 1; c >= 0; c--) {
      const rs = rows[r]![c]!;
      if (!rs.length) continue;
      w.cur = cellAt(r, c);
      const text = rs.map(([x]) => x).join("");
      const range = { startIndex: w.cur, endIndex: w.cur + text.length };
      w.reqs.push({ insertText: { location: { index: w.cur }, text } },
        { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: "NORMAL_TEXT", lineSpacing: TIGHT, spaceBelow: pt(0) }, fields: P_FIELDS } },
        { updateTextStyle: { range, textStyle: { fontSize: pt(SMALL_PT), ...(r === 0 ? { bold: true, foregroundColor: color(t.tableHead[1]) } : {}) }, fields: T_FIELDS } });
      w.styles(w.cur, rs, SMALL_PT);
    }
  }
  const start = { tableStartLocation: { index: at } };
  const edge = { color: color(t.rule), width: pt(0.75), dashStyle: "SOLID" };
  const sides = ["Top", "Bottom", "Left", "Right"];
  w.reqs.push({
    updateTableCellStyle: {
      tableRange: { tableCellLocation: { ...start, rowIndex: 0, columnIndex: 0 }, rowSpan: nr, columnSpan: nc },
      tableCellStyle: { ...Object.fromEntries(sides.map((s) => [`border${s}`, edge])), ...Object.fromEntries(sides.map((s) => [`padding${s}`, pt(5)])) },
      fields: "borderTop,borderBottom,borderLeft,borderRight,paddingTop,paddingBottom,paddingLeft,paddingRight",
    },
  }, {
    updateTableCellStyle: { tableRange: { tableCellLocation: { ...start, rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: nc }, tableCellStyle: { backgroundColor: color(t.tableHead[0]) }, fields: "backgroundColor" },
  }, { pinTableHeaderRows: { tableStartLocation: start.tableStartLocation, pinnedHeaderRowsCount: 1 } });
  if (widths) w.reqs.push(...widths.map((x, i) => ({ updateTableColumnProperties: { tableStartLocation: start.tableStartLocation, columnIndices: [i], tableColumnProperties: { widthType: "FIXED_WIDTH", width: mm(x) }, fields: "widthType,width" } })));
  return w.reqs;
}

export { footerText } from "@kumu/docs-core/format";
