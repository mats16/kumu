export type InlineToken =
  | { kind: "text" | "escape" | "code" | "tag"; text: string }
  | { kind: "bold" | "mark"; children: InlineToken[] }
  | { kind: "size"; size: string; children: InlineToken[] }
  | { kind: "link"; url: string; children: InlineToken[] }
  | { kind: "break" };

const HTML_TAG = /^(?:<\/?(?:mark|span|b|strong|i|em|u|s|del|ins|font|sup|sub|small|big|code|kbd|a|p|div)(?=[>\s/])[^>]*>|<br\s*\/>)/iu;
type Match = { end: number; build: (marked: boolean) => InlineToken };

/** コード・エスケープ・タグを分割せず、入れ子の区切りを読む。書式の適用とエラーの場所は呼び出し元が担う。 */
export function inlineTokens(s: string, syntax: "slides" | "docs"): InlineToken[] {
  const slides = syntax === "slides", escapes = slides ? "\\*`[]<>{}" : "\\*`[]<>";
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
    if (s[i] === "\\" && s[i + 1] && escapes.includes(s[i + 1]!)) return leaf("escape", s[i + 1]!, i + 2);
    if (s[i] === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i + 1) return leaf("code", s.slice(i + 1, end), end + 1);
    }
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
    let plain = from, i = from;
    while (i < end) {
      const m = read(i);
      if (!m || m.end > end) { i++; continue; }
      if (plain < i) out.push({ kind: "text", text: s.slice(plain, i) });
      out.push(m.build(marked));
      plain = i = m.end;
    }
    if (plain < end) out.push({ kind: "text", text: s.slice(plain, end) });
    return out;
  }
  return walk(0, s.length, false);
}
