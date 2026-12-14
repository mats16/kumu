// Google Docs API の形式と実際の書体・用紙の点検。
import { FONT, JA, MONO_DEFAULT } from "@kumu/core/brand";
import { roundHalfEven } from "@kumu/core/py";
import { lintParagraphs, RULES, type Diagnostic, type LintOptions, type LintParagraph, type LintResult } from "@kumu/docs-core/lint";
type J = Record<string, any>;
const f0 = (n: number) => roundHalfEven(n).toFixed(0);
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join("");
const DOC_MIN_PT = 9;
const gdocText = (p: J): string => (p.elements ?? []).map((x: J) => x.textRun?.content ?? "").join("").replaceAll("\v", "\n");

/** 本文の段落を順に: [番号, 段落, 表の番号か null, 表の前の段落か]。表の中の段落も、その表の位置に入れる。 */
function gdocParas(doc: J): [number, J, number | null, boolean][] {
  const out: [number, J, number | null, boolean][] = [], content = doc.body.content;
  let n = 0, t = 0;
  content.forEach((e: J, i: number) => {
    if (e.paragraph) out.push([++n, e.paragraph, null, !!content[i + 1]?.table]);
    else if (e.table) {
      t++;
      for (const row of e.table.tableRows) for (const c of row.tableCells) for (const x of c.content) if (x.paragraph) out.push([++n, x.paragraph, t, false]);
    }
  });
  return out;
}

export function lintGoogle(doc: J, o: LintOptions = {}): Diagnostic[] { return googleInput(doc, o).diagnostics; }
function googleInput(doc: J, o: LintOptions) {
  const font = o.font ?? FONT, mono = o.mono ?? MONO_DEFAULT, out: Diagnostic[] = [];
  const hit = (rule: string, message: string) => out.push({ rule, severity: RULES[rule]!.severity, label: RULES[rule]!.label, message });
  const ns: Record<string, J> = Object.fromEntries((doc.namedStyles?.styles ?? []).map((s: J) => [s.namedStyleType, s]));
  const base = ns.NORMAL_TEXT?.textStyle ?? {};
  const eff = (p: J, st: J, key: string): J => st[key] || ns[p.paragraphStyle.namedStyleType ?? "NORMAL_TEXT"]?.textStyle?.[key] || base[key] || {}; // run → 段落の名前付きスタイル → 本文
  const runsOf = (p: J): J[] => (p.elements ?? []).filter((x: J) => x.textRun && x.textRun.content.trim()).map((x: J) => x.textRun);
  const ds = doc.documentStyle, pw = ds.pageSize.width.magnitude, ph = ds.pageSize.height.magnitude;
  const width = pw - ["Left", "Right"].reduce((a, s) => a + (ds[`margin${s}`]?.magnitude ?? 72), 0);
  const a4 = Math.abs(pw - 595.28) <= 1 && Math.abs(ph - 841.89) <= 1;
  const themed = !a4 && (o.themePages ?? []).some(([w, h]) => Math.abs(pw - w) <= 1 && Math.abs(ph - h) <= 1);
  if (!a4 && !themed) hit("layout/not-a4", `Page size ${f0(pw)} × ${f0(ph)}pt. Rebuild with A4 (595 × 842pt) or a page size defined in the theme's page field.`);


  const images: Record<string, J> = Object.fromEntries(Object.entries(doc.inlineObjects ?? {}).map(([k, v]: [string, any]) => [k, v.inlineObjectProperties.embeddedObject]));
  const raw = gdocParas(doc);
  const paras: LintParagraph[] = raw.map(([n, p, tab, beforeTable], k) => {
    const rs = runsOf(p), where = `Paragraph ${n}` + (tab ? ` (table ${tab})` : "");
    for (const x of rs) {
      const st = x.textStyle ?? {}, t = x.content.trim();
      const f: string = eff(p, st, "weightedFontFamily").fontFamily ?? "", size: number = eff(p, st, "fontSize").magnitude ?? 11;
      if (f === mono && new RegExp(`[${JA}]`, "u").test(t)) hit("layout/mono-ja", `${where}: "${cut(t, 20)}"`);
      else if (f !== font && f !== mono) hit("layout/font", `${where}: ${f || "(default)"} "${cut(t, 20)}"`);
      if (size < DOC_MIN_PT) hit("layout/min-size", `${where}: ${size}pt "${cut(t, 20)}"`);
    }
    const img = (p.elements ?? []).find((x: J) => x.inlineObjectElement)?.inlineObjectElement;
    const next = raw[k + 1]?.[1];
    return { style: p.paragraphStyle.namedStyleType ?? "NORMAL_TEXT", table: tab ?? undefined, beforeTable,
      runs: (p.elements ?? []).filter((x: J) => x.textRun).map((x: J) => ({ text: x.textRun.content, bold: x.textRun.textStyle?.bold, link: x.textRun.textStyle?.link?.url })),
      list: p.bullet?.listId, quoteOrCode: "borderLeft" in p.paragraphStyle || "shading" in p.paragraphStyle,
      ...(img ? { image: { width: images[img.inlineObjectId]?.size?.width?.magnitude ?? 0, caption: next ? gdocText(next).trim() : "", cover: !!next?.elements?.some((x: J) => x.pageBreak) } } : {}),
    };
  });
  return { paras, width, size: base.fontSize?.magnitude ?? 11, themed, diagnostics: out };
}
export function lintDoc(doc: J, o: LintOptions = {}): LintResult {
  const input = googleInput(doc, o);
  const r = lintParagraphs(input.paras, input.width, input.size, o, input.themed);
  return { ...r, diagnostics: [...input.diagnostics, ...r.diagnostics] };
}
