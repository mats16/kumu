// 組んだデッキ（presentations.get の形）の点検。規則の一覧は skills/kumu-slides/references/lint.md、作りは docs/lint.md。
// 規則は 3 層に分ける: json（JSON の文と組み方で決まる）、layout（scene の行と位置で決まる。描く形式によらない）、google（保存したデッキの状態）。
// 手元のデッキ（simulatePresentation）には json・layout を、Google のデッキには 3 層ともかける。結果はデータ（Diagnostic）で返し、CLI と viewer が同じものを見せる。
import { SLIDES_RULES as RULES, type Layer, type Rule, type RuleId } from "@kumu/slides-core/lint-rules";
import { lintNonpublicLinks, lintReferences } from "@kumu/core/reference-lint";
import { strip } from "@kumu/core/py";
import { scan } from "@kumu/core/textlint";
import { noteText } from "./presentation/notes.ts";
import type { Dict } from "@kumu/elements/theme";
import type { Diagnostic, LintOptions } from "./lint/diagnostics.ts";
import { lintSavedSlides, localPages } from "./lint/saved-slides.ts";
import { deckContext, pageContext } from "./lint/page.ts";
import { lintElements, say, TEXT_RULES } from "./lint/elements.ts";
import { lintLayout } from "./lint/layout.ts";
import { lintBody, STEP_FROM, STEP_MIN } from "./lint/body.ts";
import { cut, hasText, shapeText } from "./lint/shapes.ts";

export { RULES, type Layer, type Rule, type RuleId };

export { lintLedgerFile, locate, suppressDiagnostics, type Diagnostic, type LintOptions, type SuppressedDiagnostic } from "./lint/diagnostics.ts";

const DIVIDER_MIN = 12, CLAIM_MAX = 3, TAKEAWAY_MIN_PAGES = 6, TAKEAWAY_MAX_RATIO = 0.7;
const MONOTONE_CARDS = 3, MONOTONE_OTHER = 4;
/** 章の名前でなくても付けてよいキッカー（レイアウトでは分からないページの役割） */
const ROLE_KICKER = /appendix|参考|付録/iu;

/** presentations.get と手元で再現したデッキを同じ順序で点検する。 */
export async function lint(p: Dict, o: LintOptions = {}, matched = o.local ? localPages(p, o.local) : new Map<number, [Dict, number]>()): Promise<Diagnostic[]> {
  const deck = deckContext(p, o, matched);
  const { out, hit, reuse, referenceScopes } = deck;
  for (const w of o.warnings ?? []) {
    const sourcePage = w.page;
    // 保存先の順序・複製を反映し、対応先のない警告には別ページの番号を借りない。
    const targets = o.local && sourcePage
      ? [...matched].filter(([, [, source]]) => source === sourcePage).map(([page]) => page) : [sourcePage];
    for (const page of targets.length ? targets : [0]) {
      hit("build/warning", page, w.message);
      if (w.origin) out.at(-1)!.origin = w.origin;
      if (w.where) out.at(-1)!.where = w.where;
      if (o.local && sourcePage) out.at(-1)!.sourcePage = sourcePage;
    }
  }
  const dark: boolean[] = [], claims: number[] = [], footSecret: number[] = [], badgeSecret: number[] = [];
  const takeawayPages: number[] = [], pageSigs: [number, string | null][] = [];
  const kickers: [number, string][] = [], dividerText: string[] = [], panelPages: number[] = [];
  const deckSizes = new Map<string, Map<number, Set<number>>>(); // 本文の文字の太さと色 → 大きさ → ページ
  let bodyPageCount = 0;
  const summary = { takeawayPages, kickers, panelPages, deckSizes };
  (p.slides ?? []).forEach((s: Dict, k: number) => {
    const page = pageContext(deck, s, k);
    const { i, reference, els } = page;
    dark.push(page.dark);
    const elements = lintElements(deck, page, { footSecret, badgeSecret });
    const heading = lintLayout(deck, page, elements, claims);
    if (!page.dark && !page.isSpot) {
      bodyPageCount++;
      pageSigs.push([i, lintBody(deck, page, elements, heading, summary)]);
    } else {
      pageSigs.push([i, null]);
      if (page.dark && k > 0) dividerText.push(...els.filter(([e]) => hasText(e)).map(([e]) => shapeText(e)));
    }
    const { nums, hasSrc, referenceText, pageLinks } = elements;
    if (nums.length && !hasSrc) hit("ref/no-citation", i, `数字があるのに出典がない「${cut(nums[0]![0], 30)}」。ページの citation に出典を書く`, nums[0]![1]);
    const referenceFindings = reference ? lintReferences(reference, referenceText.join("\n"), { external: o.external, today: o.today, links: pageLinks }) : [];
    if (!reference && o.external) referenceFindings.push(...lintNonpublicLinks(referenceScopes, pageLinks));
    for (const d of referenceFindings) {
      hit(`ref/${d.rule}`, i, d.message);
      if (reference?.origin) out.at(-1)!.origin = reference.origin;
    }
    for (const line of noteText(s).split("\n"))
      if (strip(line)) for (const [k, m] of scan(line, TEXT_RULES)) hit(k, i, `speakerNotes: ${say(k, m)}`);
  });

  if (dark.length && !dark[0] && !reuse) hit("structure/no-cover", 1, "1 枚目が表紙でない。pages の先頭に type: cover のページを置く（定例の資料も）");
  const divs = dark.flatMap((d, k) => (d && k > 0 ? [k + 1] : []));
  if (dark.length > DIVIDER_MIN && !divs.length) hit("structure/no-divider", 0, `${dark.length} 枚あるのに章の扉がない（${DIVIDER_MIN} 枚を超えたら置く）。テーマの切り替わりに type: divider のページを置く（意味のある単位で、挟みすぎない）`);
  divs.forEach((a, j) => {
    const b = divs[j + 1] ?? dark.length + 1;
    if (b - a <= 2) hit("structure/short-chapter", a, `扉のあとが ${b - a === 2 ? `p${a + 1} だけ` : "1 枚もない"}。前後の章とまとめるか、扉を消す`);
  });
  if (claims.length > CLAIM_MAX)
    hit("structure/head-claims", 0, `言い切りの見出しが ${claims.length} 枚（${claims.map((k) => `p${k}`).join(", ")}）。名詞句にし、言い切りは判断を頼むページと数字の結論のページの 2〜3 枚に絞る`);
  const span = (ps: number[]) => (ps.length === 1 ? `p${ps[0]}` : `p${ps[0]}〜p${ps.at(-1)}`);
  if (!reuse && bodyPageCount >= TAKEAWAY_MIN_PAGES && takeawayPages.length / bodyPageCount > TAKEAWAY_MAX_RATIO)
    hit("structure/takeaway-overuse", 0, `結論バンドが ${bodyPageCount} 枚中 ${takeawayPages.length} 枚にある（どのページにも置くと埋もれる）。本当に言い切りたいページだけに takeaway を残す`);
  // ページをまたいだ大きさの揺れ（同じページで並ぶ組は size-step がページで出した）
  for (const d of deckSizes.values()) {
    const all = [...d.keys()].sort((a, c) => a - c);
    for (let j = 1; j < all.length; j++) {
      const [a, c] = [all[j - 1]!, all[j]!], pa = d.get(a)!, pc = d.get(c)!;
      const pages = (ps: Set<number>) => [...ps].slice(0, 6).map((k) => `p${k}`).join(", ");
      if (a > STEP_FROM && c / a < STEP_MIN && ![...pa].some((k) => pc.has(k)))
        hit("layout/size-step", 0, `太さと色の同じ文字が、ページによって近い大きさになっている: ${a}pt（${pages(pa)}）と ${c}pt（${pages(pc)}）。同じ役割の文字ならどちらかにそろえ、違う役割なら 1.25 倍以上離すか、太さか色も変える`);
    }
  }
  // キッカー: 章の名前（扉の文字にある語か、2 枚以上に同じ文。「取り決め 1」「取り決め 2」のように番号だけ違うものも同じ文とみなす）と、Appendix・参考・付録は数えない
  const norm = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "").replace(/^\p{N}+/u, "");
  const series = (t: string) => norm(t).replace(/\p{N}+/gu, "");
  const chapters = dividerText.map(norm).filter(Boolean);
  const kickerCount = new Map<string, number>();
  for (const [, t] of kickers) kickerCount.set(series(t), (kickerCount.get(series(t)) ?? 0) + 1);
  const plainKickers = kickers.filter(([, t]) => kickerCount.get(series(t))! < 2 && !ROLE_KICKER.test(t) && !(norm(t) && chapters.some((c) => c.includes(norm(t)) || norm(t).includes(c)))).map(([k]) => k);
  const few = (ps: number[]) => `${ps.slice(0, 8).map((k) => `p${k}`).join(", ")}${ps.length > 8 ? " ほか" : ""}`;
  if (!reuse && plainKickers.length >= 3 && plainKickers.length > bodyPageCount / 2)
    hit("structure/kicker-overuse", 0, `キッカーが本文 ${bodyPageCount} 枚中 ${plainKickers.length} 枚にある（${few(plainKickers)}）。どのページにも付くと題と関係のない飾りに見える。章の名前か、レイアウトで分からない役割（Appendix・参考）を示すページにだけ kicker を残す`);
  if (!reuse && panelPages.length >= 3 && panelPages.length > bodyPageCount / 2)
    hit("structure/panel-band-overuse", 0, `本文の下の淡色の帯が本文 ${bodyPageCount} 枚中 ${panelPages.length} 枚にある（${few(panelPages)}）。本文か話す人が言えることは帯にせず、要らないものから外す`);
  if (!reuse) {
    let curSig: string | null = null, run: number[] = [];
    const flush = () => {
      if (!curSig) return;
      const limit = curSig.includes("cards:") || curSig.includes("stats:") ? MONOTONE_CARDS : MONOTONE_OTHER;
      if (run.length >= limit)
        hit("layout/monotone-pages", 0, `同じ構成のページが ${run.length} 枚続いている（${span(run)}）。箇条書き・表・数字・図など、中身に合う別の部品を混ぜて単調さを崩す`);
    };
    for (const [page, sig] of pageSigs) {
      if (sig && sig === curSig) run.push(page);
      else { flush(); curSig = sig; run = sig ? [page] : []; }
    }
    flush();
  }
  if (badgeSecret.length)
    hit("text/confidential", 0, `右上の札に社外秘の表示: ${badgeSecret.length} ページ（${span(badgeSecret)}）。社内向けなら意図どおり。顧客向けなら、その札を外す`);
  if (footSecret.length)
    hit("text/confidential", 0, `フッターに社外秘の表示: ${footSecret.length} ページ（${span(footSecret)}）。社内向けなら意図どおり。顧客向けなら著作権表示（--copyright かテーマの copyright）から外す。前の版の kumu はデッキの name の末尾（Internal Only・Confidential）をフッターに付けていたので、今の版で組み直すと消える`);
  if (o.local) lintSavedSlides(p, matched, out);
  return out;
}
