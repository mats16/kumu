// 組んだ文書（documents.get の JSON）の点検。表記の決まりはスライドと同じ kumu-core/textlint。
// 言い回し（yomiyasu）・出典の表にない数字・ワークスペースの点検（checks.py）・記録（lint_runs.jsonl）は ai-desktools に残す（docs/lint.md）。
import { FONT, JA, MONO_DEFAULT } from "@kumu/core/brand";
import { codePoints, roundHalfEven } from "@kumu/core/py";
import { FEED, NUM, POLITE_END, scan, TEXT_RULES } from "@kumu/core/textlint";

type J = Record<string, any>;

/** 決まりの台帳。ID はこのリポジトリが持ち、一度出したら変えない。label は指摘の頭の [名前] に出す短い名前。 */
export const RULES = {
  ...Object.fromEntries(TEXT_RULES.map((r) => [`text/${r.id}`, { severity: r.hard ? "error" : "warn", label: r.label }])),
  "doc/font": { severity: "error", label: `書体が ${FONT} でない` },
  "doc/mono-ja": { severity: "error", label: `等幅の ${MONO_DEFAULT} に和文` },
  "doc/not-a4": { severity: "error", label: "用紙が A4 でない" },
  "doc/utm-link": { severity: "error", label: "追跡の印の付いたリンク" },
  "doc/head-period": { severity: "error", label: "見出しの句点" },
  "doc/head-polite": { severity: "error", label: "見出しが「ください・します」で終わる" },
  "doc/min-size": { severity: "warn", label: "9pt 未満の文字" },
  "doc/source-link": { severity: "warn", label: "出典の行にリンクがない" },
  "doc/feed-link": { severity: "warn", label: "人の読むページでないリンク", cite: "deck-lint-029" },
  "doc/mixed-style": { severity: "warn", label: "文体の混在" },
  "doc/long-sentence": { severity: "warn", label: "一文が長い" },
  "doc/many-sentences": { severity: "warn", label: "段落の文が多い" },
  "doc/line-chars": { severity: "warn", label: "1 行の字数が多い", cite: "docs-lint-019" },
  "doc/head-skip": { severity: "warn", label: "見出しの段の飛び" },
  "doc/head-deep": { severity: "warn", label: "見出しの段が深い" },
  "doc/only-child": { severity: "warn", label: "子が 1 つだけの見出し" },
  "doc/head-dup": { severity: "warn", label: "見出しの重複" },
  "doc/head-bold": { severity: "warn", label: "見出しの中の太字" },
  "doc/empty-head": { severity: "warn", label: "中身のない見出し" },
  "doc/bold-head": { severity: "warn", label: "太字の段落を見出しにしている" },
  "doc/title-about": { severity: "warn", label: "題が「について」で終わる" },
  "doc/no-summary": { severity: "warn", label: "冒頭に要旨がない" },
  "doc/summary-end": { severity: "warn", label: "末尾の「まとめ」" },
  "doc/empty-paras": { severity: "warn", label: "空の段落の連続" },
  "doc/no-table-title": { severity: "warn", label: "表の題がない" },
  "doc/no-figure-title": { severity: "warn", label: "図の題がない" },
  "doc/no-source": { severity: "warn", label: "数字に出典のリンクがない" },
  "doc/bold-many": { severity: "warn", label: "太字が多い" },
  "doc/bold-colon": { severity: "warn", label: "太字とコロンで始まる箇条書き" },
  "doc/colon-end": { severity: "warn", label: "コロンで終わる文" },
  "doc/one-item": { severity: "warn", label: "1 項目だけの箇条書き" },
  "doc/bullet-period": { severity: "warn", label: "箇条書きの句点の混在" },
  "doc/wide-figure": { severity: "warn", label: "本文の幅を超える図" },
} as Record<string, { severity: "error" | "warn"; label: string; cite?: string }>;

export type Diagnostic = { rule: string; severity: "error" | "warn"; label: string; message: string };
export type LintResult = {
  diagnostics: Diagnostic[];
  /** 見出しと段落の 1 文目（見出しだけで話が通るか、1 文目を順に読んで要約になるか） */
  outline: string[];
  /** 本文の字数（見出し・表・図表の題・出典・引用を除く）と、1 行の字数 */
  bodyChars: number;
  perLine: number;
};
export type LintOptions = {
  /** テンプレートから書いた文書（doc.md の template: か source:）。節の順はテンプレートが決めるので、冒頭の要旨を見ない */
  template?: boolean;
  /** 組んだときの本文と等幅の書体（build が残したもの） */
  font?: string;
  mono?: string;
  /** テーマの用紙（pt の幅・高さ）。会社のテンプレートに合わせた版面なので、A4 でなくても、1 行の字数が多くても通す */
  themePages?: [number, number][];
};

const FIG_HEAD = "図 ?\\d+|Figure \\d+\\.", TAB_HEAD = "表 ?\\d+|Table \\d+\\."; // 図表の題の先頭（build が付ける）。英語は「Table 3 shows …」の文と分けるため「.」まで見る
const DOC_MIN_PT = 9, SENTENCE_MAX = 100, PARA_SENT_MAX = 8, LINE_MAX = 40, BOLD_PER_1000 = 3;
const DESU = /(です|ます|でした|ました|ません|でしょう|ください)$/u;
const DEARU = /(だ|である|だった|であった|する|した|しない|ない|なかった|ある|あった|いる|いた|できる|なる|なった)$/u;
const SOURCE = /^(出典|Sources?)[：:]/iu;
const CAPTION_LIKE = new RegExp(`^(?:(出典|Sources?|図|表) ?[：:\\d]|${FIG_HEAD}|${TAB_HEAD})`, "u");
const cut = (s: string, n: number) => codePoints(s).slice(0, n).join("");
const len = (s: string) => codePoints(s).length;
const f0 = (x: number) => roundHalfEven(x).toFixed(0); // 偶数への丸め

/** 段落の文字（段落の中の改行 \v は改行にする）。 */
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

/** 組んだ文書を点検する。 */
export function lintDoc(doc: J, o: LintOptions = {}): LintResult {
  const font = o.font ?? FONT, mono = o.mono ?? MONO_DEFAULT;
  const out: Diagnostic[] = [];
  const hit = (rule: string, message: string) => out.push({ rule, severity: RULES[rule]!.severity, label: RULES[rule]!.label, message });
  const ns: Record<string, J> = Object.fromEntries((doc.namedStyles?.styles ?? []).map((s: J) => [s.namedStyleType, s]));
  const base = ns.NORMAL_TEXT?.textStyle ?? {};
  const eff = (p: J, st: J, key: string): J => st[key] || ns[p.paragraphStyle.namedStyleType ?? "NORMAL_TEXT"]?.textStyle?.[key] || base[key] || {}; // run → 段落の名前付きスタイル → 本文
  const runsOf = (p: J): J[] => (p.elements ?? []).filter((x: J) => x.textRun && x.textRun.content.trim()).map((x: J) => x.textRun);
  const linksOf = (p: J): string[] => runsOf(p).filter((x) => "link" in (x.textStyle ?? {})).map((x) => x.textStyle.link.url ?? "");
  const ds = doc.documentStyle, pw = ds.pageSize.width.magnitude, ph = ds.pageSize.height.magnitude;
  const width = pw - ["Left", "Right"].reduce((a, s) => a + (ds[`margin${s}`]?.magnitude ?? 72), 0);
  const a4 = Math.abs(pw - 595.28) <= 1 && Math.abs(ph - 841.89) <= 1;
  const themed = !a4 && (o.themePages ?? []).some(([w, h]) => Math.abs(pw - w) <= 1 && Math.abs(ph - h) <= 1);
  if (!a4 && !themed) hit("doc/not-a4", `用紙 ${f0(pw)} × ${f0(ph)}pt（A4 は 595 × 842。テーマの用紙はテーマのファイルの page）。組み直す`);
  const perLine = width / (base.fontSize?.magnitude ?? 11);
  if (perLine > LINE_MAX + 1 && !themed) hit("doc/line-chars", `本文の 1 行が約 ${f0(perLine)} 字（${LINE_MAX} 字まで）。余白か本文の大きさを既定の値に戻す`);
  const images: Record<string, J> = Object.fromEntries(Object.entries(doc.inlineObjects ?? {}).map(([k, v]: [string, any]) => [k, v.inlineObjectProperties.embeddedObject]));
  const paras = gdocParas(doc);
  const heads: [number, string, string | null][] = [], firsts: string[] = [], lists = new Map<string, [string, string, J[]][]>();
  const desu: string[] = [], dearu: string[] = [];
  let body = 0, boldSpans = 0, empty = 0, sec = "（冒頭）", secNum: string[] = [], secLink = false;
  const close = () => {
    if (secNum.length && !secLink) hit("doc/no-source", `${sec}: 「${secNum[0]}」ほか。数字の出典を、その節の本文か表の下の出典の行にリンクで書く（deck-content-033、deck-writing）`);
  };
  paras.forEach(([n, p, tab, beforeTable], k) => {
    const text = gdocText(p).replace(/\n+$/, ""), style: string = p.paragraphStyle.namedStyleType ?? "NORMAL_TEXT";
    const where = `段落 ${n}` + (tab ? `（表 ${tab}）` : "");
    const rs = runsOf(p);
    for (const x of rs) {
      const st = x.textStyle ?? {}, t = x.content.trim();
      const f: string = eff(p, st, "weightedFontFamily").fontFamily ?? "", size: number = eff(p, st, "fontSize").magnitude ?? 11;
      if (f === mono && new RegExp(`[${JA}]`, "u").test(t)) hit("doc/mono-ja", `${where}: 「${cut(t, 20)}」`);
      else if (f !== font && f !== mono) hit("doc/font", `${where}: ${f || "（既定）"}「${cut(t, 20)}」`);
      if (size < DOC_MIN_PT) hit("doc/min-size", `${where}: ${size}pt「${cut(t, 20)}」`);
      if (st.bold && style === "NORMAL_TEXT" && !tab) boldSpans++;
      if (st.bold && style.startsWith("HEADING_")) hit("doc/head-bold", `${where}: 「${cut(t, 20)}」。見出しは名前付きスタイルの太さだけにする`);
    }
    for (const u of linksOf(p)) {
      if (u.includes("utm_source=")) hit("doc/utm-link", `${where}: ${cut(u, 80)}。検索の道具が足した印なので消す`);
      if (FEED.test(u)) hit("doc/feed-link", `${where}: ${cut(u, 80)}。フィードやデータでなく、人の読むページにつなぐ`);
    }
    for (const x of p.elements ?? []) {
      if (!x.inlineObjectElement) continue;
      const w = images[x.inlineObjectElement.inlineObjectId]?.size?.width?.magnitude ?? 0;
      if (w > width + 1) hit("doc/wide-figure", `${where}: 幅 ${f0(w)}pt（本文 ${f0(width)}pt）`);
      const nxt = k + 1 < paras.length ? gdocText(paras[k + 1]![1]).trim() : "";
      const cover = k + 1 < paras.length && (paras[k + 1]![1].elements ?? []).some((y: J) => y.pageBreak); // 表紙のロゴ（すぐ後ろが改ページ）
      if (!new RegExp(`^(?:${FIG_HEAD})`, "u").test(nxt) && !cover) hit("doc/no-figure-title", `${where}: 次の段落「${cut(nxt, 20)}」。図の下に「図 N　…」を置く（![題](画像) の題）`);
    }
    if (beforeTable && !new RegExp(`^(?:${TAB_HEAD})`, "u").test(text)) hit("doc/no-table-title", `${where}: 表の上に「表 N　…」を置く（表の前の「表: 題」）`);
    if (!text.trim()) {
      empty = !beforeTable && !(p.elements ?? []).some((x: J) => x.inlineObjectElement) && !tab ? empty + 1 : 0;
      if (empty === 2) hit("doc/empty-paras", `${where}: 空きは段落の書式で取る（空の段落を重ねない）`);
      return;
    }
    empty = 0;
    for (const [rule, m] of scan(text, TEXT_RULES.map((r): [string, RegExp] => [`text/${r.id}`, r.rx]))) hit(rule, `${where}: ${m}`);
    if (SOURCE.test(text) && !linksOf(p).length) hit("doc/source-link", `${where}: 「${cut(text, 24)}」`);
    secLink ||= linksOf(p).length > 0;
    if (style === "TITLE" && text.replace(/。+$/, "").endsWith("について")) hit("doc/title-about", `${where}: 「${cut(text, 30)}」。主題と文書の性格（提案・報告・計画）を入れる（docs-visual-010、deck-design）`);
    if ((style === "TITLE" || style.startsWith("HEADING_")) && POLITE_END.test(text)) hit("doc/head-polite", `${where}: 「${cut(text, 24)}」。頼みごとは段落で言う`);
    if (style.startsWith("HEADING_")) {
      const lv = Number(style.at(-1));
      const last = heads.at(-1);
      if (lv > 3) hit("doc/head-deep", `${where}: H${lv}「${cut(text, 24)}」。3 段までにし、4 段目は箇条書きか表にする`);
      if (last && lv > last[0] + 1) hit("doc/head-skip", `${where}: 「${cut(text, 24)}」（H${last[0]} の次が H${lv}）`);
      else if (!last && lv > 1) hit("doc/head-skip", `${where}: 最初の見出しが H${lv}「${cut(text, 24)}」`);
      if (last && last[2] && last[0] >= lv) hit("doc/empty-head", `${last[2]}: 「${cut(last[1], 24)}」のあとに本文がない`);
      if (text.includes("。")) hit("doc/head-period", `${where}: 「${cut(text, 24)}」`);
      heads.push([lv, text, where]);
      firsts.push("  ".repeat(lv - 1) + `H${lv} ${text}`);
      if (lv <= 2) {
        close();
        sec = `「${cut(text, 20)}」`;
        secNum = [];
        secLink = false;
      }
      return;
    }
    if (heads.at(-1)?.[2]) heads.at(-1)![2] = null; // 本文が来た
    const m = NUM.exec(text);
    if (m && !new RegExp(`^(?:${FIG_HEAD}|${TAB_HEAD})`, "u").test(text)) secNum.push(m[0]);
    if (p.bullet && !tab) {
      const id = p.bullet.listId;
      lists.set(id, [...(lists.get(id) ?? []), [where, text, rs]]);
    }
    const quoteOrCode = "borderLeft" in p.paragraphStyle || "shading" in p.paragraphStyle; // 引用とコードは本文に数えない
    if (style !== "NORMAL_TEXT" || tab || quoteOrCode || CAPTION_LIKE.test(text)) return;
    const nxt = paras[k + 1];
    if (!p.bullet && rs.length && rs.every((x) => x.textStyle?.bold) && len(text) < 40 && nxt && gdocText(nxt[1]).trim() && (nxt[1].paragraphStyle.namedStyleType ?? "NORMAL_TEXT") === "NORMAL_TEXT")
      hit("doc/bold-head", `${where}: 「${cut(text, 24)}」。見出しのスタイル（## ・###）にする（アウトラインに出ない）`);
    if (/[:：]$/u.test(text) && !p.bullet) hit("doc/colon-end", `${where}: 「…${codePoints(text).slice(-16).join("")}」。文で言い切ってから箇条書きや表に続ける`);
    body += len(text);
    const sents = [...text.matchAll(/[^。！？\n]+[。！？]?/gu)].map((x) => x[0].trim()).filter(Boolean);
    if (!p.bullet) {
      firsts.push("  ".repeat(heads.at(-1)?.[0] ?? 0) + "・" + cut(sents[0] ?? text, 60));
      if (sents.length > PARA_SENT_MAX) hit("doc/many-sentences", `${where}: ${sents.length} 文「${cut(text, 16)}…」。話題が 2 つ混ざっていないか`);
    }
    for (const sent of sents) {
      const core = sent.replace(/[。！？」』）\s]+$/u, "");
      if (len(sent) > SENTENCE_MAX) hit("doc/long-sentence", `${where}: ${len(sent)} 字「${cut(sent, 16)}…」`);
      if (!p.bullet && sent.endsWith("。")) (DESU.test(core) ? desu : DEARU.test(core) ? dearu : []).push(`${where}: 「…${codePoints(core).slice(-14).join("")}。」`);
    }
  });
  close();
  if (heads.at(-1)?.[2]) hit("doc/empty-head", `${heads.at(-1)![2]}: 「${cut(heads.at(-1)![1], 24)}」のあとに本文がない`);
  const bare = (t: string) => t.replace(/^(第?\d+(\.\d+)*[.章節]?|[0-9０-９]+[.．])\s*/u, "");
  const h1 = heads.filter(([lv]) => lv === 1).map(([, t]) => bare(t));
  if (h1.length && !o.template && !/^(要旨|概要|結論|サマリー|エグゼクティブサマリー)/u.test(h1[0]!))
    hit("doc/no-summary", `最初の章「${cut(h1[0]!, 20)}」。結論と読み手に求めることを最初の章で言う（docs-visual-011、deck-design）`);
  if (heads.length && /^(まとめ|おわりに)$/u.test(bare(heads.at(-1)![1]))) hit("doc/summary-end", `${heads.at(-1)![2] || "最後の見出し"}: 「${heads.at(-1)![1]}」。結論は冒頭の要旨で言い、繰り返しの章を作らない`);
  const seen = new Map<string, number>();
  for (const [, t] of heads) seen.set(bare(t), (seen.get(bare(t)) ?? 0) + 1);
  for (const [t, c] of seen) if (c > 1) hit("doc/head-dup", `「${cut(t, 24)}」が ${c} 回`);
  heads.forEach(([lv, t], i) => { // 子が 1 つだけの見出し（2.1 だけで 2.2 がない）
    const below = heads.slice(i + 1);
    const stop = below.findIndex((x) => x[0] <= lv);
    const kids = (stop < 0 ? below : below.slice(0, stop)).filter((x) => x[0] === lv + 1);
    if (kids.length === 1) hit("doc/only-child", `「${cut(t, 20)}」の下に「${cut(kids[0]![1], 20)}」だけ。子をなくすか 2 つ以上にする`);
  });
  for (const items of lists.values()) {
    if (items.length === 1) hit("doc/one-item", `${items[0]![0]}: 「${cut(items[0]![1], 24)}」。文にする`);
    if (new Set(items.map((x) => x[1].endsWith("。"))).size > 1) hit("doc/bullet-period", `${items[0]![0]} から ${items.length} 項目。文なら全部に「。」、語なら全部なし`);
    for (const [where, text, rs] of items) {
      const lead = rs[0], bold = lead?.textStyle?.bold;
      if (bold && (/^\s*[:：]/u.test(text.slice(lead.content.length)) || /[:：]$/u.test(lead.content.trimEnd())))
        hit("doc/bold-colon", `${where}: 「${cut(text, 20)}」。項目の先頭のラベルをやめ、文で書くか表にする`);
    }
  }
  if (desu.length && dearu.length) {
    const [few, many] = desu.length <= dearu.length ? [desu, dearu] : [dearu, desu];
    const kind = few === desu ? "です・ます" : "だ・である";
    for (const x of few) hit("doc/mixed-style", `${x}（${kind}。本文は ${many.length} 文が逆の文体）`);
  }
  if (body && (boldSpans * 1000) / body > BOLD_PER_1000)
    hit("doc/bold-many", `本文 ${body} 字に ${boldSpans} か所（1,000 字に ${((boldSpans * 1000) / body).toFixed(1)}。${BOLD_PER_1000} まで）。結論の語句だけにする`);
  return { diagnostics: out, outline: firsts, bodyChars: body, perLine };
}
