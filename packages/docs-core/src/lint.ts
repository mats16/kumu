// DocumentIR の構造と表記の点検。表記の決まりはスライドと同じ kumu-core/textlint。
// 言い回し（yomiyasu）・出典の表にない数字・ワークスペースの点検（checks.py）・記録（lint_runs.jsonl）は ai-desktools に残す（docs/lint.md）。
import { FONT, MONO_DEFAULT } from "@kumu/core/brand";
import { codePoints, roundHalfEven } from "@kumu/core/py";
import { applySuppressions, unusedSuppressMessage, type SuppressedDiagnostic as CoreSuppressed, type Suppression, type SuppressionEntry } from "@kumu/core/suppress";
import { FEED, NUM, POLITE_END, scan, TEXT_RULES } from "@kumu/core/textlint";

import { formatOrigin, type SourceOrigin } from "@kumu/core/origin";
import { lintReferences } from "@kumu/core/reference-lint";
import { paragraphStyle, type DocumentIR, type Run } from "./doc.ts";
export type LintRun = { text: string; bold?: boolean; link?: string };
export type LintParagraph = {
  runs: LintRun[]; style: string; table?: number; beforeTable?: boolean; list?: string;
  quoteOrCode?: boolean; image?: { width: number; caption: string; cover: boolean };
  origin?: SourceOrigin;
};
const textOf = (p: LintParagraph) => p.runs.map((r) => r.text).join("").replaceAll("\v", "\n");
const linksOf = (p: LintParagraph) => p.runs.flatMap((r) => r.link ? [r.link] : []);

export type DocRule = { readonly severity: "error" | "warn"; readonly label: string; readonly cite?: string; readonly suppressible?: boolean };

/** 決まりの台帳。ID は意味カテゴリ（text・structure・ref・layout・build・google）/<名前>。label は指摘の頭の [名前] に出す短い名前。 */
export const RULES: Record<string, DocRule> = {
  ...Object.fromEntries(TEXT_RULES.map((r) => [`text/${r.id}`, { severity: r.hard ? "error" : "warn", label: r.label }])),
  "text/mixed-style": { severity: "warn", label: "文体の混在" },
  "text/long-sentence": { severity: "warn", label: "一文が長い" },
  "text/many-sentences": { severity: "warn", label: "段落の文が多い" },
  "text/bold-many": { severity: "warn", label: "太字が多い" },
  "text/bold-colon": { severity: "warn", label: "太字とコロンで始まる箇条書き" },
  "text/colon-end": { severity: "warn", label: "コロンで終わる文" },
  "structure/head-period": { severity: "error", label: "見出しの句点" },
  "structure/head-polite": { severity: "error", label: "見出しが「ください・します」で終わる" },
  "structure/head-skip": { severity: "warn", label: "見出しの段の飛び" },
  "structure/head-deep": { severity: "warn", label: "見出しの段が深い" },
  "structure/only-child": { severity: "warn", label: "子が 1 つだけの見出し" },
  "structure/head-dup": { severity: "warn", label: "見出しの重複" },
  "structure/head-bold": { severity: "warn", label: "見出しの中の太字" },
  "structure/empty-head": { severity: "warn", label: "中身のない見出し" },
  "structure/bold-head": { severity: "warn", label: "太字の段落を見出しにしている" },
  "structure/title-about": { severity: "warn", label: "題が「について」で終わる" },
  "structure/no-summary": { severity: "warn", label: "冒頭に要旨がない" },
  "structure/summary-end": { severity: "warn", label: "末尾の「まとめ」" },
  "structure/empty-paras": { severity: "warn", label: "空の段落の連続" },
  "structure/no-table-title": { severity: "warn", label: "表の題がない" },
  "structure/no-figure-title": { severity: "warn", label: "図の題がない" },
  "structure/one-item": { severity: "warn", label: "1 項目だけの箇条書き" },
  "structure/bullet-period": { severity: "warn", label: "箇条書きの句点の混在" },
  "ref/no-citation": { severity: "warn", label: "数字に出典のリンクがない" },
  "ref/citation-link": { severity: "warn", label: "出典の行にリンクがない" },
  "ref/nonpublic-source": { severity: "error", label: "社外向け資料に公開でない出典へのリンク", cite: "deck-content-033" },
  "ref/unbacked-number": { severity: "warn", label: "紐付けた事実にない数字", cite: "deck-lint-026" },
  "ref/no-facts": { severity: "warn", label: "数字のある節に事実の紐付けがない" },
  "ref/weak-source": { severity: "warn", label: "製品事実の出典が弱い", cite: "deck-content-064" },
  "ref/unverified-fact": { severity: "warn", label: "未確認の事実", cite: "deck-content-064" },
  "ref/sourceless-fact": { severity: "warn", label: "出典のない事実", cite: "deck-content-064" },
  "ref/stale-source": { severity: "warn", label: "古い出典", cite: "deck-content-064" },
  "ref/feed-link": { severity: "warn", label: "人の読むページでないリンク", cite: "deck-lint-029" },
  "ref/utm-link": { severity: "error", label: "追跡の印の付いたリンク" },
  "layout/font": { severity: "error", label: `書体が ${FONT} でない` },
  "layout/mono-ja": { severity: "error", label: `等幅の ${MONO_DEFAULT} に和文` },
  "layout/not-a4": { severity: "error", label: "用紙が A4 でない" },
  "layout/min-size": { severity: "warn", label: "9pt 未満の文字" },
  "layout/line-chars": { severity: "warn", label: "1 行の字数が多い", cite: "docs-lint-019" },
  "layout/wide-figure": { severity: "warn", label: "本文の幅を超える図" },
  "layout/page-heading": { severity: "warn", label: "ページ末尾の見出し" },
  "layout/page-overflow": { severity: "warn", label: "本文領域からのはみ出し" },
  "layout/page-gap": { severity: "warn", label: "ページ下の大きな空き" },
  "layout/image-unavailable": { severity: "warn", label: "画像の寸法未確認" },
  "build/warning": { severity: "warn", label: "原稿の警告" },
  "build/diagram-unrendered": { severity: "warn", label: "mermaid の寸法未確認" },
  "build/template": { severity: "warn", label: "テンプレートとの違い" },
  "build/unused-suppress": { severity: "warn", label: "使われていない suppress", suppressible: false },
  "google/fidelity": { severity: "error", label: "組んだ文書との違い" },
  "google/skeleton": { severity: "warn", label: "元の文書との骨組みの違い" },
};

export type Diagnostic = { rule: string; severity: "error" | "warn"; label: string; message: string; origin?: SourceOrigin; page?: number };
export type SuppressedDiagnostic = CoreSuppressed<Diagnostic>;
export type LintResult = {
  diagnostics: Diagnostic[];
  suppressed?: SuppressedDiagnostic[];
  /** 見出しと段落の 1 文目（見出しだけで話が通るか、1 文目を順に読んで要約になるか） */
  outline: string[];
  /** 本文の字数（見出し・表・図表の題・出典・引用を除く）と、1 行の字数 */
  bodyChars: number;
  perLine: number;
};
export type LintOptions = {
  /** テンプレートから書いた文書（doc.json の template: か original:）。節の順はテンプレートが決めるので、冒頭の要旨を見ない */
  template?: boolean;
  /** 組んだときの本文と等幅の書体（build が残したもの） */
  font?: string;
  mono?: string;
  /** テーマの用紙（pt の幅・高さ）。会社のテンプレートに合わせた版面なので、A4 でなくても、1 行の字数が多くても通す */
  themePages?: [number, number][];
};

const FIG_HEAD = "図 ?\\d+|Figure \\d+\\.", TAB_HEAD = "表 ?\\d+|Table \\d+\\."; // 図表の題の先頭（build が付ける）。英語は「Table 3 shows …」の文と分けるため「.」まで見る
const SENTENCE_MAX = 100, PARA_SENT_MAX = 8, LINE_MAX = 40, BOLD_PER_1000 = 3;
const DESU = /(です|ます|でした|ました|ません|でしょう|ください)$/u;
const DEARU = /(だ|である|だった|であった|する|した|しない|ない|なかった|ある|あった|いる|いた|できる|なる|なった)$/u;
const SOURCE = /^(出典|Sources?)[：:]/iu;
const CAPTION_LIKE = new RegExp(`^(?:(出典|Sources?|図|表) ?[：:\\d]|${FIG_HEAD}|${TAB_HEAD})`, "u");
const cut = (s: string, n: number) => codePoints(s).slice(0, n).join("");
const len = (s: string) => codePoints(s).length;
const f0 = (x: number) => roundHalfEven(x).toFixed(0); // 偶数への丸め

/** Google と原稿に共通する、書式から独立した段落列の点検。 */
export function lintParagraphs(paras: readonly LintParagraph[], width: number, size: number, o: LintOptions = {}, themed = false): LintResult {
  const out: Diagnostic[] = [];
  let currentOrigin: SourceOrigin | undefined;
  const hit = (rule: string, message: string) => out.push({ rule, severity: RULES[rule]!.severity, label: RULES[rule]!.label, message, ...(currentOrigin ? { origin: currentOrigin } : {}) });
  const perLine = width / size;
  if (perLine > LINE_MAX + 1 && !themed) hit("layout/line-chars", `本文の 1 行が約 ${f0(perLine)} 字（${LINE_MAX} 字まで）。余白か本文の大きさを既定の値に戻す`);
  const heads: [number, string, string | null][] = [], firsts: string[] = [], lists = new Map<string, [string, string, LintRun[]][]>();
  const desu: string[] = [], dearu: string[] = [];
  let body = 0, boldSpans = 0, empty = 0, sec = "（冒頭）", secNum: string[] = [], secLink = false;
  const close = () => {
    if (secNum.length && !secLink) hit("ref/no-citation", `${sec}: 「${secNum[0]}」ほか。数字の出典を、その節の本文か表の下の出典の行にリンクで書く（deck-content-033、deck-writing）`);
  };
  paras.forEach((p, k) => {
    currentOrigin = p.origin;
    const n = k + 1, tab = p.table, beforeTable = p.beforeTable;
    const text = textOf(p).replace(/\n+$/, ""), style = p.style;
    const where = p.origin ? formatOrigin(p.origin) : `段落 ${n}` + (tab ? `（表 ${tab}）` : "");
    const rs = p.runs.filter((r) => r.text.trim());
    for (const x of rs) {
      if (x.bold && style === "NORMAL_TEXT" && !tab) boldSpans++;
      if (x.bold && style.startsWith("HEADING_")) hit("structure/head-bold", `${where}: 「${cut(x.text.trim(), 20)}」。見出しは名前付きスタイルの太さだけにする`);
    }
    for (const u of linksOf(p)) {
      if (u.includes("utm_source=")) hit("ref/utm-link", `${where}: ${cut(u, 80)}。検索の道具が足した印なので消す`);
      if (FEED.test(u)) hit("ref/feed-link", `${where}: ${cut(u, 80)}。フィードやデータでなく、人の読むページにつなぐ`);
    }
    if (p.image) {
      const { width: w, caption: nxt, cover } = p.image;
      if (w > width + 1) hit("layout/wide-figure", `${where}: 幅 ${f0(w)}pt（本文 ${f0(width)}pt）`);
      if (!new RegExp(`^(?:${FIG_HEAD})`, "u").test(nxt) && !cover) hit("structure/no-figure-title", `${where}: 次の段落「${cut(nxt, 20)}」。図の下に「図 N　…」を置く（![題](画像) の題）`);
    }
    if (beforeTable && !new RegExp(`^(?:${TAB_HEAD})`, "u").test(text)) hit("structure/no-table-title", `${where}: 表の上に「表 N　…」を置く（表の前の「表: 題」）`);
    if (!text.trim()) {
      empty = !beforeTable && !p.image && !tab ? empty + 1 : 0;
      if (empty === 2) hit("structure/empty-paras", `${where}: 空きは段落の書式で取る（空の段落を重ねない）`);
      return;
    }
    empty = 0;
    for (const [rule, m] of scan(text, TEXT_RULES.map((r): [string, RegExp] => [`text/${r.id}`, r.rx]))) hit(rule, `${where}: ${m}`);
    if (SOURCE.test(text) && !linksOf(p).length) hit("ref/citation-link", `${where}: 「${cut(text, 24)}」`);
    secLink ||= linksOf(p).length > 0;
    if (style === "TITLE" && text.replace(/。+$/, "").endsWith("について")) hit("structure/title-about", `${where}: 「${cut(text, 30)}」。主題と文書の性格（提案・報告・計画）を入れる（docs-visual-010、deck-design）`);
    if ((style === "TITLE" || style.startsWith("HEADING_")) && POLITE_END.test(text)) hit("structure/head-polite", `${where}: 「${cut(text, 24)}」。頼みごとは段落で言う`);
    if (style.startsWith("HEADING_")) {
      const lv = Number(style.at(-1));
      const last = heads.at(-1);
      if (lv > 3) hit("structure/head-deep", `${where}: H${lv}「${cut(text, 24)}」。3 段までにし、4 段目は箇条書きか表にする`);
      if (last && lv > last[0] + 1) hit("structure/head-skip", `${where}: 「${cut(text, 24)}」（H${last[0]} の次が H${lv}）`);
      else if (!last && lv > 1) hit("structure/head-skip", `${where}: 最初の見出しが H${lv}「${cut(text, 24)}」`);
      if (last && last[2] && last[0] >= lv) hit("structure/empty-head", `${last[2]}: 「${cut(last[1], 24)}」のあとに本文がない`);
      if (text.includes("。")) hit("structure/head-period", `${where}: 「${cut(text, 24)}」`);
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
    if (p.list && !tab) {
      const id = p.list!;
      lists.set(id, [...(lists.get(id) ?? []), [where, text, rs]]);
    }
    const quoteOrCode = p.quoteOrCode; // 引用とコードは本文に数えない
    if (style !== "NORMAL_TEXT" || tab || quoteOrCode || CAPTION_LIKE.test(text)) return;
    const nxt = paras[k + 1];
    if (!p.list && rs.length && rs.every((x) => x.bold) && len(text) < 40 && nxt && textOf(nxt).trim() && nxt.style === "NORMAL_TEXT")
      hit("structure/bold-head", `${where}: 「${cut(text, 24)}」。見出しのスタイル（## ・###）にする（アウトラインに出ない）`);
    if (/[:：]$/u.test(text) && !p.list) hit("text/colon-end", `${where}: 「…${codePoints(text).slice(-16).join("")}」。文で言い切ってから箇条書きや表に続ける`);
    body += len(text);
    const sents = [...text.matchAll(/[^。！？\n]+[。！？]?/gu)].map((x) => x[0].trim()).filter(Boolean);
    if (!p.list) {
      firsts.push("  ".repeat(heads.at(-1)?.[0] ?? 0) + "・" + cut(sents[0] ?? text, 60));
      if (sents.length > PARA_SENT_MAX) hit("text/many-sentences", `${where}: ${sents.length} 文「${cut(text, 16)}…」。話題が 2 つ混ざっていないか`);
    }
    for (const sent of sents) {
      const core = sent.replace(/[。！？」』）\s]+$/u, "");
      if (len(sent) > SENTENCE_MAX) hit("text/long-sentence", `${where}: ${len(sent)} 字「${cut(sent, 16)}…」`);
      if (!p.list && sent.endsWith("。")) (DESU.test(core) ? desu : DEARU.test(core) ? dearu : []).push(`${where}: 「…${codePoints(core).slice(-14).join("")}。」`);
    }
  });
  close();
  if (heads.at(-1)?.[2]) hit("structure/empty-head", `${heads.at(-1)![2]}: 「${cut(heads.at(-1)![1], 24)}」のあとに本文がない`);
  const bare = (t: string) => t.replace(/^(第?\d+(\.\d+)*[.章節]?|[0-9０-９]+[.．])\s*/u, "");
  const h1 = heads.filter(([lv]) => lv === 1).map(([, t]) => bare(t));
  if (h1.length && !o.template && !/^(要旨|概要|結論|サマリー|エグゼクティブサマリー)/u.test(h1[0]!))
    hit("structure/no-summary", `最初の章「${cut(h1[0]!, 20)}」。結論と読み手に求めることを最初の章で言う（docs-visual-011、deck-design）`);
  if (heads.length && /^(まとめ|おわりに)$/u.test(bare(heads.at(-1)![1]))) hit("structure/summary-end", `${heads.at(-1)![2] || "最後の見出し"}: 「${heads.at(-1)![1]}」。結論は冒頭の要旨で言い、繰り返しの章を作らない`);
  const seen = new Map<string, number>();
  for (const [, t] of heads) seen.set(bare(t), (seen.get(bare(t)) ?? 0) + 1);
  for (const [t, c] of seen) if (c > 1) hit("structure/head-dup", `「${cut(t, 24)}」が ${c} 回`);
  heads.forEach(([lv, t], i) => { // 子が 1 つだけの見出し（2.1 だけで 2.2 がない）
    const below = heads.slice(i + 1);
    const stop = below.findIndex((x) => x[0] <= lv);
    const kids = (stop < 0 ? below : below.slice(0, stop)).filter((x) => x[0] === lv + 1);
    if (kids.length === 1) hit("structure/only-child", `「${cut(t, 20)}」の下に「${cut(kids[0]![1], 20)}」だけ。子をなくすか 2 つ以上にする`);
  });
  for (const items of lists.values()) {
    if (items.length === 1) hit("structure/one-item", `${items[0]![0]}: 「${cut(items[0]![1], 24)}」。文にする`);
    if (new Set(items.map((x) => x[1].endsWith("。"))).size > 1) hit("structure/bullet-period", `${items[0]![0]} から ${items.length} 項目。文なら全部に「。」、語なら全部なし`);
    for (const [where, text, rs] of items) {
      const lead = rs[0], bold = lead?.bold;
      if (bold && (/^\s*[:：]/u.test(text.slice(lead.text.length)) || /[:：]$/u.test(lead.text.trimEnd())))
        hit("text/bold-colon", `${where}: 「${cut(text, 20)}」。項目の先頭のラベルをやめ、文で書くか表にする`);
    }
  }
  if (desu.length && dearu.length) {
    const [few, many] = desu.length <= dearu.length ? [desu, dearu] : [dearu, desu];
    const kind = few === desu ? "です・ます" : "だ・である";
    for (const x of few) hit("text/mixed-style", `${x}（${kind}。本文は ${many.length} 文が逆の文体）`);
  }
  if (body && (boldSpans * 1000) / body > BOLD_PER_1000)
    hit("text/bold-many", `本文 ${body} 字に ${boldSpans} か所（1,000 字に ${((boldSpans * 1000) / body).toFixed(1)}。${BOLD_PER_1000} まで）。結論の語句だけにする`);
  return { diagnostics: out, outline: firsts, bodyChars: body, perLine };
}

/** 原稿を直接点検する。Google API 形式へは変換しない。 */
/** 本文の節（見出しか本文ファイルの先頭から、次の見出しか次のファイルの手前まで）。子の見出しは親の facts を引き継がない。
 *  title は節の名前、text は数字を照らす本文（出典の行・コード・図表の題は除く）、links は節のリンク */
export function docSections(doc: DocumentIR): { title: string; start: number; end: number; origin?: SourceOrigin; factIds?: string[]; text: string; links: string[] }[] {
  const first = doc.fileStarts[0] ?? doc.blocks.length;
  const starts = [...new Set([...doc.fileStarts, ...doc.blocks.flatMap((b, i) => b.kind === "heading" && i >= first ? [i] : [])])].sort((a, b) => a - b).filter((i) => i < doc.blocks.length);
  const plain = (runs: Run[]) => runs.map(([t]) => t).join("");
  return starts.map((start, k) => {
    const end = starts[k + 1] ?? doc.blocks.length, blocks = doc.blocks.slice(start, end), head = blocks[0]!;
    const runs: Run[][] = blocks.flatMap((b): Run[][] => b.kind === "list" ? b.items.map((x) => x.runs) : b.kind === "table" ? b.rows.flat() : "runs" in b && b.kind !== "citation" ? [b.runs] : []);
    return {
      title: head.kind === "heading" ? plain(head.runs) : "（冒頭）", start, end, origin: head.origin,
      factIds: doc.factBindings.find((x) => x.block === start)?.ids, text: runs.map(plain).join("\n"),
      links: blocks.flatMap((b) => (b.kind === "list" ? b.items.flatMap((x) => x.runs) : b.kind === "table" ? b.rows.flat(2) : "runs" in b ? b.runs : []).flatMap(([, st]) => st.link ? [st.link.url] : [])),
    };
  });
}

/** 台帳（doc.json の refs）と節の紐付けで決まる ref/* の規則。Slides のページと同じ判定（@kumu/core/reference-lint）を節ごとに使う */
export function lintDocReferences(doc: DocumentIR, o: { external?: boolean; today?: string } = {}): Diagnostic[] {
  if (!doc.refs) return [];
  return docSections(doc).flatMap((sec) => lintReferences({ scope: doc.refs!, ...(sec.factIds ? { factIds: sec.factIds } : {}) }, sec.text, { ...o, links: sec.links, bind: "節の <!-- facts: … -->" })
    .map((f) => ({ rule: `ref/${f.rule}`, severity: RULES[`ref/${f.rule}`]!.severity, label: RULES[`ref/${f.rule}`]!.label, message: `${sec.title}: ${f.message}`, ...(sec.origin ? { origin: sec.origin } : {}) })));
}

/** o は台帳の点検の値（external は社外向け、today は出典の鮮度を測る日） */
export function lintDocument(doc: DocumentIR, o: { external?: boolean; today?: string } = {}): LintResult {
  const paras: LintParagraph[] = [];
  const rs = (runs: Run[]): LintRun[] => runs.map(([text, st]) => ({ text, ...(st.bold ? { bold: true } : {}), ...(st.link ? { link: st.link.url } : {}) }));
  const para = (runs: Run[], style: string, origin?: SourceOrigin, extra: Partial<LintParagraph> = {}) => paras.push({ runs: rs(runs), style, origin, ...extra });
  for (const [i, b] of doc.blocks.entries()) {
    if ("runs" in b) para(b.runs, paragraphStyle(b), b.origin, { quoteOrCode: b.kind === "quote" });
    else if (b.kind === "list") for (const item of b.items) para(item.runs, "NORMAL_TEXT", b.origin, { list: `list${i}` });
    else if (b.kind === "code") para([[b.text, {}]], "NORMAL_TEXT", b.origin, { quoteOrCode: true });
    else if (b.kind === "table") {
      para([[b.caption ?? "", {}]], "NORMAL_TEXT", b.origin, { beforeTable: true });
      for (const row of b.rows) for (const c of row) para(c, "NORMAL_TEXT", b.origin, { table: i + 1 });
    } else if (b.kind === "image") {
      para([], "NORMAL_TEXT", b.origin, { image: { width: b.widthMm * 72 / 25.4, caption: b.caption ?? "", cover: false } });
      if (b.caption) para([[b.caption, {}]], "NORMAL_TEXT", b.origin);
    } else if (b.kind === "cover") for (const line of b.lines) para([[line, {}]], "TITLE", b.origin);
  }
  const r = lintParagraphs(paras, doc.theme.textMm * 72 / 25.4, doc.theme.styles.NORMAL_TEXT[0], { template: !!(doc.meta.template || doc.meta.original) }, doc.themeName !== "standard");
  for (const warning of doc.warnings) {
    const rule = warning.rule ?? (/図の幅/.test(warning.message) ? "layout/wide-figure" : /9pt 未満/.test(warning.message) ? "layout/min-size" : "build/warning");
    r.diagnostics.push({ rule, severity: "warn", label: RULES[rule]!.label, message: warning.message, origin: warning.origin });
  }
  r.diagnostics.push(...lintDocReferences(doc, o));
  return r;
}

const LAYOUT_RULES = new Set(["layout/page-heading", "layout/page-overflow", "layout/page-gap"]);
const SOURCE_RULES = new Set(["build/warning", "build/diagram-unrendered", "layout/image-unavailable"]);

/** doc.json の suppress を指摘へ適用し、残す指摘（未使用 suppress の警告を含む）と抑制した指摘に分ける。 */
export function suppressDocDiagnostics(
  diagnostics: readonly Diagnostic[],
  suppressions: readonly Suppression[] | undefined,
  opts: { file?: string; hasLayout?: boolean; hasSource?: boolean; hasTemplate?: boolean; hasDocument?: boolean } = {},
): { diagnostics: Diagnostic[]; suppressed: SuppressedDiagnostic[] } {
  const list = suppressions ?? [];
  if (!list.length) return { diagnostics: [...diagnostics], suppressed: [] };
  const file = opts.file ?? "doc.json";
  const entries: SuppressionEntry[] = list.map((s, idx) => ({
    ...s,
    scope: "document",
    origin: { file, pointer: `/suppress/${idx}` },
  }));
  return applySuppressions(diagnostics, entries, {
    active: (rule) => {
      if (LAYOUT_RULES.has(rule) && opts.hasLayout === false) return false;
      if (SOURCE_RULES.has(rule) && opts.hasSource === false) return false;
      if (rule === "build/template" && !opts.hasTemplate) return false;
      if (rule === "google/skeleton" && !opts.hasDocument) return false;
      return true;
    },
    makeUnused: (entry) => ({
      rule: "build/unused-suppress",
      severity: "warn",
      label: RULES["build/unused-suppress"]!.label,
      message: unusedSuppressMessage(entry),
      ...(entry.origin ? { origin: entry.origin } : {}),
    }),
  });
}
