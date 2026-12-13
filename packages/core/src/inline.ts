export type InlineToken =
  | { kind: "text" | "escape" | "code" | "tag"; text: string }
  | { kind: "bold" | "mark"; children: InlineToken[] }
  | { kind: "size"; size: string; children: InlineToken[] }
  | { kind: "link"; url: string; children: InlineToken[] }
  | { kind: "break" };

const HTML_TAG = /^(?:<\/?(?:mark|span|b|strong|i|em|u|s|del|ins|font|sup|sub|small|big|code|kbd|a|p|div)(?=[>\s/])[^>]*>|<br\s*\/>)/iu;
type Match = { end: number; build: (marked: boolean) => InlineToken };

/** インライン単位の中の文字として扱う範囲。区切りの探索と Markdown のコメント判定で共有する。 */
export function inlineLiteralAt(s: string, at: number, syntax: "slides" | "docs", limit = s.length): { kind: "escape" | "code"; text: string; end: number } | undefined {
  const escapes = syntax === "slides" ? "\\*`[]<>{}" : "\\*`[]<>";
  if (s[at] === "\\" && at + 1 < limit && escapes.includes(s[at + 1]!)) return { kind: "escape", text: s[at + 1]!, end: at + 2 };
  if (s[at] === "`") {
    const end = s.indexOf("`", at + 1);
    if (end > at + 1 && end < limit) return { kind: "code", text: s.slice(at + 1, end), end: end + 1 };
  }
}

/** コード・エスケープ・タグを分割せず、入れ子の区切りを読む。書式の適用とエラーの場所は呼び出し元が担う。 */
export function inlineTokens(s: string, syntax: "slides" | "docs", onContent?: (token: InlineToken, start: number) => void): InlineToken[] {
  const slides = syntax === "slides";
  const cache = new Map<number, Match | null>();
  const leaf = (kind: "text" | "escape" | "code" | "tag", text: string, end: number): Match => ({ end, build: () => ({ kind, text }) });
  function closing(from: number, delimiter: string, multiline = false): number {
    for (let i = from; i < s.length;) {
      if (s.startsWith(delimiter, i)) return i;
      if (!multiline && s[i] === "\n") return -1;
      const m = read(i);
      if (m && !multiline && s.slice(i, m.end).includes("\n")) return -1;
      i = m?.end ?? i + 1;
    }
    return -1;
  }
  function read(i: number): Match | null {
    if (cache.has(i)) return cache.get(i)!;
    const m = at(i);
    cache.set(i, m);
    return m;
  }
  function at(i: number): Match | null {
    const literal = inlineLiteralAt(s, i, syntax);
    if (literal) return leaf(literal.kind, literal.text, literal.end);
    if (s.startsWith("<mark>", i)) {
      const from = i + 6, end = closing(from, "</mark>");
      if (end > from) return { end: end + 7, build: (marked) => marked ? { kind: "tag", text: "<mark>" } : { kind: "mark", children: walk(from, end, true) } };
    }
    if (s[i] === "<") {
      const tag = HTML_TAG.exec(s.slice(i))?.[0];
      if (tag) return leaf("tag", tag, i + tag.length);
      if (slides && s.startsWith("<br>", i)) return { end: i + 4, build: () => ({ kind: "break" }) };
    }
    if (s.startsWith("**", i)) {
      const from = i + 2, end = closing(from, "**");
      if (end > from) return { end: end + 2, build: (marked) => ({ kind: "bold", children: walk(from, end, marked) }) };
    }
    if (slides && s[i] === "{") {
      const size = /^\{(\p{Nd}+(?:\.\p{Nd}+)?):/u.exec(s.slice(i));
      if (size) {
        const from = i + size[0].length, end = closing(from, "}");
        if (end > from) return { end: end + 1, build: (marked) => ({ kind: "size", size: size[1]!, children: walk(from, end, marked) }) };
      }
    }
    if (s[i] === "[") {
      const from = i + 1, end = closing(from, "]", true);
      if (end > from) {
        const link = (slides ? /^\(((?:[^()\s]|\([^()\s]*\))+)\)/u : /^\((https?:\/\/[^)\s]+)\)/u).exec(s.slice(end + 1));
        if (link) return { end: end + 1 + link[0].length, build: (marked) => ({ kind: "link", url: link[1]!, children: walk(from, end, marked) }) };
      }
    }
    return null;
  }
  function walk(from: number, end: number, marked: boolean): InlineToken[] {
    const out: InlineToken[] = [];
    function emit(token: InlineToken, start: number, end: number) {
      // 入れ子は子の本文、リンク先の順。記法の開き記号は本文に含めない。
      if (token.kind === "link") onContent?.(token, end - 1 - token.url.length);
      else if (!("children" in token)) onContent?.(token, start + Number(token.kind === "code" || token.kind === "escape"));
      out.push(token);
    }
    let plain = from, i = from;
    while (i < end) {
      const m = read(i);
      if (!m || m.end > end) { i++; continue; }
      if (plain < i) emit({ kind: "text", text: s.slice(plain, i) }, plain, i);
      emit(m.build(marked), i, m.end);
      plain = i = m.end;
    }
    if (plain < end) emit({ kind: "text", text: s.slice(plain, end) }, plain, end);
    return out;
  }
  return walk(0, s.length, false);
}
