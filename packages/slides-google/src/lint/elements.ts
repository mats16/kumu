import type { RuleId } from "@kumu/slides-core/lint-rules";
import { JA } from "@kumu/core/brand";
import { contrast, lum } from "@kumu/core/color";
import { codePoints, roundHalfEven, strip } from "@kumu/core/py";
import { FEED, NUM, scan, TEXT_RULES as CORE_RULES, W_CHAR } from "@kumu/core/textlint";
import { COPYRIGHT_PT, EMU, INSET } from "@kumu/slides-core/layout/constants";
import { cells, colorHex, readParagraphs, paragraphText } from "../presentation/elements.ts";
import type { Dict } from "@kumu/elements/theme";
import { cut, f2, size, shapeText, isMono, SOURCE_HEAD, THIN, MIN_PT, type Box } from "./shapes.ts";
import type { TextParagraph } from "@kumu/core/scene";
import { tableCells } from "./text-layout.ts";
import { CLASSIFICATION, COPYRIGHT_FOOTER, type DeckContext, type PageContext } from "./page.ts";

// ---- 表記の決まり（kumu-core/textlint。Docs と同じもの） ----
export const TEXT_RULES = CORE_RULES.filter((r) => r.hard).map((r): [RuleId, RegExp] => [`text/${r.id}` as RuleId, r.rx]);
const WARN_RULES: [RuleId, RegExp][] = [...CORE_RULES.filter((r) => !r.hard).map((r): [RuleId, RegExp] => [`text/${r.id}` as RuleId, r.rx]),
  ["text/desu-masu", /(です|ます|でした|ました|ません|ください)(。|$|」)/u]];
/** 和文に接するか和文を囲む半角の括弧。本文の `…` は等幅にならないので、語の直後の括弧（len(x) のような呼び出し）は数えない */
const HALF_PAREN = new RegExp(`[${JA}、。]\\s*\\(|(?<![A-Za-z0-9_.])\\((?:[^()]*\\)\\s*[${JA}、。]|[^()]*[${JA}][^()]*\\))`, "u");
/** 表記の決まりの指摘の文: [何が問題か, 直し方]。引用（「…」）の前に「」を書かない */
const SAY: Partial<Record<RuleId, [string, string]>> = {
  "text/emoji": ["Emoji", "Use words or an icon element"],
  "text/long-dash": ["Long dash (— or ―)", "Use a comma, colon or parentheses"],
  "text/leftover": ["Unresolved placeholder (TODO, XXX or 〇〇)", "Replace it with content or remove it"],
  "text/stub-page": ["Placeholder slide marker", "Replace this page with the final content"],
  "text/empty-phrase": ["Vague phrasing", "Specify what changes and how"],
  "text/hype": ["Hype", "Use facts and figures"],
  "text/caps-label": ["All-caps English label", "Use a Japanese term or sentence case in English"],
  "text/ja-latin-space": ["Missing space between Japanese text and Latin letters or digits", "Insert a single ASCII space"],
  "text/punct-space": ["Extra space next to Japanese punctuation", "Remove the space"],
  "text/tbd": ["Unresolved review note or TBD", "Verify and rewrite it"],
  "text/confidential": ["Confidentiality notice", "Keep it for internal use only. Remove it for customers"],
  "text/desu-masu": ["Polite Japanese ending on a slide", "Use plain form. Either style is fine in speakerNotes"],
};
export const say = (k: RuleId, quote: string): string => `${SAY[k]![0]} ${quote}. ${SAY[k]![1]}`;
const CONFIDENTIAL = WARN_RULES.find(([k]) => k === "text/confidential")![1];
const SOURCE_IN = new RegExp(`(?<!${W_CHAR})Sources?\\s*[：:]`, "iu");
/** 不透明度 a の色 top を、色 under の上に重ねた色（sRGB の成分ごと。Slides と SVG と同じ） */
const blend = (top: string, under: string, a: number): string =>
  [0, 2, 4].map((i) => roundHalfEven(a * parseInt(top.slice(i, i + 2), 16) + (1 - a) * parseInt(under.slice(i, i + 2), 16)).toString(16).toUpperCase().padStart(2, "0")).join("");
/** 塗りの箱に左か右に寄せた文字と、箱の端の間が 1 字分より狭い */
function tightPad(sh: Dict, b: Box, box: Box | null): string | null {
  const ps = readParagraphs(sh.text).filter((x) => strip(paragraphText(x)));
  const al = (ps[0]?.[0].alignment as string | undefined) ?? "START";
  if (!box || !ps.length || !["START", "END"].includes(al)) return null;
  let sz = Math.min(...ps.flatMap((x) => x[1].filter(([c]) => strip(c)).map(([, st]) => size(st) || 99)));
  if (sz === 99 || !Number.isFinite(sz)) sz = 0;
  const gap = al === "START" ? b[0]! + INSET * EMU - box[0]! : box[0]! + box[2]! - (b[0]! + b[2]! - INSET * EMU);
  const need = (sz / 72) * EMU;
  return sz && 0 <= gap && gap < need - 0.01 * EMU ? `${f2(gap / EMU)} in (one character at ${sz} pt is ${f2(need / EMU)} in) for "${cut(paragraphText(ps[0]!), 20)}"` : null;
}

const FIG_MIN_PT = MIN_PT - 2, BIG_NUM_PT = 28;

// 描画後は自動折り返しも <br> も同じ改行になる。保存先で書き換えた本文には原稿を使わない。
function authoredLines(deck: DeckContext, page: PageContext, e: Dict) {
  if (!page.reference?.origin || !("range" in page.reference.origin)) return;
  const id = page.sourceElementIds.get(e);
  const source = id && deck.o.textSource?.paragraphs.get(id);
  const before = id && page.sourceBoxes.get(id)?.e;
  if (!source || !before) return;
  const result = new Map<Dict, string[]>();
  function add(text: Dict, baseline: Dict | undefined, paragraphs: readonly TextParagraph[] | undefined) {
    if (text && baseline && paragraphs && (!deck.o.local || deck.L.sameText(text, baseline)))
      result.set(text, paragraphs.map(p => p.runs.map(r => r.text).join("")));
  }
  if (e.shape) add(e.shape.text, before.shape?.text, source.text);
  if (e.table && before.table && source.cells) {
    const originals = new Map(tableCells(before).cells.map(x => [`${x.r},${x.c}`, x.cell.text]));
    const cells = new Map(source.cells.map(c => [`${c.row},${c.col}`, c.paragraphs]));
    for (const { r, c, cell } of tableCells(e).cells) {
      const key = `${r},${c}`;
      add(cell.text, originals.get(key), cells.get(key));
    }
  }
  return result;
}

export function lintElements(deck: DeckContext, page: PageContext, secrets: { footSecret: number[]; badgeSecret: number[] }) {
  const { hit, reuse, font, mono, crights } = deck;
  const { dark, i, TITLE_Y, scheme, bg, els, sources, ups, parts, outer, isFooterEl, isBadgeEl } = page;
  const { footSecret, badgeSecret } = secrets;
  const referenceText: string[] = [], pageLinks: string[] = [];
  const shapes: [Box, string | null, string | null, number][] = [], lines: Box[] = [], arrows: Box[] = [], boxes: Box[] = [], rules: Box[] = [];
  const pairs = new Map<string, [string, string, number, string[]]>();
  let best: [number, Dict | null, Box | null] = [0, null, null], top: [number, Dict | null, Box | null] = [0, null, null], hasSrc = false;
  const nums: [string, string | undefined][] = []; // 文と、その図形の ID（場所を図形から引く）
  for (const [e, b] of els) {
    const sh: Dict = e.shape ?? {};
    const texts = cells(e, scheme);
    const urls = new Set(texts.flatMap(([text]) => readParagraphs(text).flatMap((x) => x[1].filter(([, st]) => "link" in st).map(([, st]) => String((st.link as Dict).url ?? "")))));
    pageLinks.push(...urls, ...[sh.shapeProperties, e.image?.imageProperties, e.line?.lineProperties, e.sheetsChart?.sheetsChartProperties?.chartImageProperties].flatMap((p) => p?.link?.url ? [String(p.link.url)] : []));
    if (parts.has(e.objectId)) continue;
    if (e.line || (sh.shapeType === "RECTANGLE" && !sh.text && Math.min(b[2]!, b[3]!) < THIN)) {
      lines.push([b[0]!, b[1]!, b[2]! >= THIN ? b[2]! : 0, b[3]! >= THIN ? b[3]! : 0]);
      const lp = e.line?.lineProperties ?? {};
      if (!((lp.startArrow ?? "NONE") === "NONE" && (lp.endArrow ?? "NONE") === "NONE")) { if (e.line) arrows.push(lines.at(-1)!); }
      else rules.push(lines.at(-1)!); // 矢印は格子の線に数えない（並んだ下向きの矢印を格子と読まない）
      continue;
    }
    if (!e.shape && !e.table) { // 画像など。上に重ねた文字の地は分からない
      shapes.push([b, "IMAGE", null, 1]);
      continue;
    }
    const own = e.shape ? texts[0]![1] : null;
    if (e.shape && ["RECTANGLE", "ROUND_RECTANGLE"].includes(sh.shapeType) && b[3]! > 0) boxes.push(b);
    const cx = b[0]! + b[2]! / 2, cy = b[1]! + b[3]! / 2;
    let under: string | null = bg, ub: Box | null = null, uid: string | null = null;
    let onImage: [string, string] | null = null; // 画像の上なら、黒と白の画像に半透明の塗りを重ねた地の 2 色
    for (const [ob, of, oi, alpha] of shapes) // 下に重なっている最後の塗り
      if (of && ob[0]! <= cx && cx <= ob[0]! + ob[2]! && ob[1]! <= cy && cy <= ob[1]! + ob[3]!) {
        if (of === "IMAGE") [under, ub, uid, onImage] = [null, null, null, ["000000", "FFFFFF"]];
        else if (onImage && alpha < 1) onImage = [blend(of, onImage[0], alpha), blend(of, onImage[1], alpha)];
        else [under, ub, uid, onImage] = [of, ob, oi, null];
      }
    let warnedImage = false;
    const up = ups.get(e.objectId);
    const badge = isBadgeEl(e); // compileDeck は ID を振り直すが、元の場所は残す
    const framed = !!(up?.length && uid && (ups.get(uid) ?? []).includes(up.at(-1)!)); // 下の塗りと同じグループの文字（角丸の札）
    const footer = isFooterEl(e, b);
    if (e.shape && !footer && !reuse) {
      const m = tightPad(e.shape, b, own ? b : (outer(uid) ?? ub));
      if (m) hit("layout/box-padding", i, `Padding inside a filled box is less than one character wide: ${m}. Increase padding or shorten the text`, e.objectId);
    }
    if (e.shape) {
      const ps = readParagraphs(sh.text);
      if (!isMono(sh, mono) && ps.some((x) => SOURCE_HEAD.test(strip(paragraphText(x)))) && !ps.some((x) => x[1].some(([, st]) => "link" in st)))
        hit("ref/citation-link", i, `Missing source link: "${cut(shapeText(e), 30)}". Use [name](URL) or move the linked source from the body to the page's citation`, e.objectId);
    }
    for (const u of urls) if (FEED.test(u)) hit("ref/feed-link", i, `Feed or data link: ${cut(u, 80)}. Link to a page people can read instead of an RSS or Atom feed`, e.objectId);
    const authored = authoredLines(deck, page, e);
    for (const [text, f] of texts) {
      const paragraphs = readParagraphs(text);
      const items = paragraphs.filter((x) => x[0].bullet && strip(paragraphText(x))).map((x) => strip(paragraphText(x)));
      if (new Set(items.map((x) => x.endsWith("。"))).size > 1) hit("structure/bullet-period", i, `Inconsistent punctuation in the ${items.length} list items starting with "${cut(items[0]!, 20)}". End every sentence with 。 or omit the period for all phrases`, e.objectId);
      for (const [index, para] of paragraphs.entries()) {
        const pt = paragraphText(para), st0 = strip(pt);
        if (!st0) continue;
        const copyrightFooter = footer && (COPYRIGHT_FOOTER.test(st0) || crights.has(st0.replace(CLASSIFICATION, "")));
        if (footer && CONFIDENTIAL.test(pt)) footSecret.push(i);
        if (badge && CONFIDENTIAL.test(pt) && badgeSecret.at(-1) !== i) badgeSecret.push(i);
        const monoPara = para[1].filter(([c]) => strip(c)).every(([, st]) => st.fontFamily === mono);
        if (!copyrightFooter)
          for (const rule of [...TEXT_RULES, ...WARN_RULES].filter(([k]) => !((footer || badge) && k === "text/confidential") && !(monoPara && k === "text/caps-label"))) {
            // 和欧の隣接だけは改行を境目にする。他の規則では改行を空白とみなさない。
            const t = rule[0] === "text/ja-latin-space" ? para[1].map(([c]) => c).join("").replaceAll("\v", " ") : pt;
            for (const [k, m] of scan(t, [rule])) hit(k, i, say(k, m), e.objectId);
          }
        const raw = para[1].filter(([, st]) => st.fontFamily !== mono).map(([c]) => c).join("");
        const ob = /\v\s*[（「『]/u.exec(raw);
        if (ob) {
          const a = codePoints(raw.slice(0, ob.index)).length, z = a + codePoints(ob[0]).length, rc = codePoints(raw);
          hit("text/open-bracket", i, `A full-width opening bracket follows <br>: "${rc.slice(Math.max(0, a - 12), z + 12).join("").replaceAll("\v", "⏎")}". Break after the bracket or at punctuation`, e.objectId);
        }
        for (const [k, m] of scan(raw.replaceAll("\v", " "), [["text/halfwidth-paren", HALF_PAREN] as const]))
          hit(k, i, `Half-width parentheses in Japanese text ${m}. Use full-width parentheses （）`, e.objectId);
        if (!dark && /^[\p{Nd}.,]+$/u.test(st0) && Math.max(...para[1].map(([, st]) => size(st) ?? 0)) >= BIG_NUM_PT)
          hit("text/number-unit", i, `Large number without a unit: "${st0}". Put the unit and meaning in the same box. For stat, set unit and caption`, e.objectId);
        if (!footer && !monoPara && !sources.has(e)) {
          const original = text && authored?.get(text)?.[index];
          if (original === undefined) referenceText.push(pt);
          else for (const line of original.split("\v")) if (!SOURCE_HEAD.test(strip(line))) referenceText.push(line);
        }
        if (pt.includes("出典") || SOURCE_IN.test(pt)) hasSrc = true;
        else if (!footer && !monoPara && NUM.test(pt)) nums.push([pt, e.objectId]);
        for (const [c, st] of para[1]) {
          const txt = strip(c), sz = size(st);
          if (!txt) continue;
          if (st.fontFamily === mono) {
            if (/[^\x00-\x7e]/u.test(txt)) hit("layout/mono-ja", i, `Japanese text in monospace font ${mono}: "${cut(txt, 20)}". Move Japanese text outside code and mono`, e.objectId);
          } else if (st.fontFamily !== undefined && st.fontFamily !== font)
            hit("layout/font", i, `Font ${st.fontFamily} differs from the deck font ${font}: "${cut(txt, 20)}". Undo manual font changes and use the theme font`, e.objectId);
          if (sz === undefined) continue; // プレースホルダーから継承（ページ番号など）
          const minimum = copyrightFooter ? COPYRIGHT_PT : e.shape && (f || framed) ? FIG_MIN_PT : MIN_PT;
          if (sz < minimum && !reuse)
            hit(copyrightFooter ? "layout/copyright-size" : "layout/min-size", i, copyrightFooter
              ? `Copyright text is ${sz} pt (minimum ${COPYRIGHT_PT} pt): "${cut(txt, 20)}". Restore the original ${COPYRIGHT_PT} pt size`
              : `Text below the ${minimum} pt minimum (${sz} pt): "${cut(txt, 20)}". Set fontSize to at least ${minimum} and shorten the text if needed`, e.objectId);
          const col = colorHex(st.foregroundColor as Dict, scheme);
          let ground = f ?? under;
          if (col && !ground && onImage) { // 画像の色によらず読めるかを、とりうる地の輝度の範囲で見る
            const [lo, hi] = [lum(onImage[0]), lum(onImage[1])], l = lum(col);
            if (l >= lo && l <= hi) {
              if (!warnedImage) hit("layout/text-on-image", i, `Text may be hard to read over the image: "${cut(shapeText(e), 20)}". Check the rendered image or increase the background overlay opacity`, e.objectId);
              warnedImage = true;
            } else ground = l > hi ? onImage[1] : onImage[0];
          }
          if (col && ground) {
            // ACCENT の地の太字は、番号の丸と札が markInk で白にする組なので、大きな文字と同じ 3:1 で見る
            const need = sz >= 18 || (sz >= 11 && st.bold) || (st.bold && ground === scheme.HYPERLINK) ? 3 : 4.5, key = `${col}/${ground}/${need}`;
            const v = pairs.get(key) ?? pairs.set(key, [col, ground, need, []]).get(key)!;
            v[3].push(txt);
          }
          if (sz > best[0] && !/^[\p{Nd}\s.]+$/u.test(txt)) best = [sz, e, b];
          const distance = Math.abs(b[1]! / EMU - TITLE_Y), previous = top[2] ? Math.abs(top[2][1]! / EMU - TITLE_Y) : Infinity;
          if (distance < 0.12 && (distance < previous || (distance === previous && sz > top[0]))) top = [sz, e, b];
        }
      }
    }
    if (e.shape) shapes.push([b, own, e.objectId, e.shape.shapeProperties?.shapeBackgroundFill?.solidFill?.alpha ?? 1]);
  }
  for (const [fg, ground, need, ts] of pairs.values()) {
    const c = contrast(fg, ground);
    if (c < need) hit("layout/contrast", i, `Insufficient contrast: ${fg} / ${ground}, ratio ${f2(c)} (minimum ${need}), ${ts.length} occurrences including "${cut(ts[0]!, 20)}". Omit color to derive it from the fill or change the background`);
  }
  if (top[1]) best = top;
  return { pageLinks, referenceText, shapes, lines, arrows, boxes, rules, best, top, hasSrc, nums };
}
export type ElementFindings = ReturnType<typeof lintElements>;
