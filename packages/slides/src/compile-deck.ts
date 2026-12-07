// アプリ（webview）と CLI が共有する、JSON を組む入口（kumu/compile）。DOM にも、ホストのファイルにも、ネットにも触らない。node でもブラウザでも同じに動く。
// 描くのは kumu/viewer（createRenderer・mountViewer）。組んだデッキを見せるだけのページは、組む部品を読まずに済む。
// wasm（resvg・WebP）と Google の認証・API は入れない。webview ではブラウザ自身が SVG を描くため（計画の「アプリに組み込む（webview）」）。
// lint は入れない（CLI だけ）。人がアプリの中で JSON を組むことはないため。
import { KumuError } from "@kumu/core/errors";
import { rootOrigin, type SourceOrigin } from "@kumu/core/origin";
import { loadDeck, presentationOf, type DeckInput, type Loaded, type LoadOpts } from "./engine.ts";
import type { Diagnostic } from "./lint.ts";
import { FileInputError } from "./read.ts";
import { SpecSourceError, type SpecSources } from "./spec/files.ts";
import type { Presentation, ResolveImage } from "./svg.ts";

export type { DeckInput, Diagnostic, Presentation, ResolveImage };
export { defineComposer, QUIET_RULES, type Composer, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext, type PageChrome, type PageExpandContext, type Chapter, type PageType } from "./composer.ts";

export type CompileOptions = Omit<LoadOpts, "run">;
export type Compiled = {
  /** 組んだデッキ（presentations.get の形）。組めなければ null（diagnostics に json/spec の指摘がある）。
   * ID はページごとに振り直す（3 ページ目は p3、その要素は p3_1, p3_2 …）。ほかのページを直しても変わらず、描いた SVG を使い回せる。
   * ページと要素の odPath は元の JSON の場所（JSON Pointer）、odFile はそのファイル（要素はページと違うときだけ付く。空文字は値で渡した JSON）。手元の画像の参照は @IMG<番号> でなく、そのパス */
  presentation: Presentation | null;
  /** 形の誤り（json/spec）と組むときの警告（json/build）。元の JSON の場所が分かれば path・file を付ける。描いて分かること（layout/render など）は viewer が返す */
  diagnostics: Diagnostic[];
};

// 部品の場所（spec[0].body[1].items[2]、p1.json.body[0]、エラーなら後ろに（box）.from などが付く）
const LOC = /^(?:([^（]+?\.json)|spec)((?:\[\d+\]|\.[A-Za-z0-9_-]+)*)(?:（[^）]*）((?:\[\d+\]|\.[A-Za-z0-9_-]+)*))?(?=$|[:（])/;
const sourceRoot = (loc: string, sources: SpecSources): string | undefined => Object.keys(sources).sort((a, b) => b.length - a.length).find((r) => loc === r || [".", "[", "（", ":"].includes(loc[r.length] ?? "") && loc.startsWith(r));

/** 部品の場所を、元の JSON の場所（ファイルと JSON Pointer）にする。spec は値で渡した JSON、ほかはそのファイル */
function sourceOf(loc: string, sources: SpecSources = {}): { path: string; file?: string } | null {
  const root = sourceRoot(loc, sources), source = root ? sources[root] : undefined;
  const m = LOC.exec(source?.file ? `spec${loc.slice(root!.length)}` : loc);
  if (!m) return null;
  const path = (m[2]! + (m[3] ?? "")).replace(/\.([^.[]+)|\[(\d+)\]/g, (_, k?: string, i?: string) => `/${k === undefined ? i : k.replace(/~/g, "~0").replace(/\//g, "~1")}`);
  const s = source?.file ? { path, file: source.file } : m[1] ? { path, file: m[1] } : { path };
  if (!root || !source) return s;
  const base = source.file ? { path: "" } : sourceOf(root)!;
  let suffix = path.slice(base.path.length);
  if (source.element) suffix = suffix.replace(/^\/body\/0(?=\/|$)/, "");
  let value: unknown = source.json, original = base.path;
  for (const token of suffix.split("/").slice(1)) {
    const key = token.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) break;
    value = (value as Record<string, unknown>)[key];
    original += `/${token}`;
  }
  return { ...s, path: original };
}

const withSource = (d: Diagnostic, sources?: SpecSources, origin?: SourceOrigin): Diagnostic => {
  const root = sourceRoot(d.message, sources ?? {});
  const suffix = root && LOC.exec(`spec${d.message.slice(root.length)}`)?.[0];
  const where = d.where ?? (suffix ? root + suffix.slice(4) : LOC.exec(d.message)?.[0]);
  if (origin) {
    const base = rootOrigin(origin);
    return { ...d, ...(where ? { where } : {}), origin, path: base.pointer, ...(base.file !== undefined ? { file: base.file } : {}) };
  }
  const s = where ? sourceOf(where, sources) : null;
  return s ? { ...d, where: where!, ...s } : d;
};

/** JSON のデッキ（値か、files の中のパス）を組む。ホストのファイルもネットも使わない（ブラウザーでは、読むものは files に渡す） */
export async function compileDeck(input: DeckInput, o: CompileOptions): Promise<Compiled> {
  try {
    const l = await loadDeck(input, { ...o, run: "od" });
    return localDeck(l);
  } catch (e) {
    const message = e instanceof KumuError ? e.message : `組めない（${e instanceof Error ? e.message : String(e)}）`;
    if (e instanceof FileInputError) return { presentation: null, diagnostics: [{ rule: "json/spec", layer: "json", severity: "error", page: 0, message, where: e.where, file: e.file, path: "", origin: e.origin }] };
    const origin = e instanceof KumuError ? e.origin : undefined;
    return { presentation: null, diagnostics: [withSource({ rule: "json/spec", layer: "json", severity: "error", page: 0, message }, e instanceof SpecSourceError ? e.sources : undefined, origin)] };
  }
}

/** 組んだデッキ l を、手元で描く形（compileDeck の presentation）にする。CLI の html も同じものを描く。
 * diagnostics の objectId も振り直した ID にする（既定は組むときの警告。CLI は lint の結果を渡す） */
export function localDeck(l: Loaded, diagnostics?: Diagnostic[]): Compiled & { presentation: Presentation } {
  const p = presentationOf(l) as Presentation, { deck } = l;
  const ds: Diagnostic[] = diagnostics ?? deck.warningSources.map((w) => ({ rule: "json/build", layer: "json", severity: "warn", page: w.page, message: w.message }));
  // 元の JSON の場所を付けてから、ID をページごとに振り直す（ページの中の、重なりの順）
  const ids = new Map<string, string>();
  p.slides?.forEach((s, k) => {
    const sources = deck.specSources[s.objectId];
    const pageFile = sourceOf(deck.specLocs[s.objectId] ?? "", sources)?.file;
    let n = 0;
    const walk = (e: Record<string, any>, root = false): void => {
      if (typeof e.objectId === "string") {
        ids.set(e.objectId, root ? `p${k + 1}` : `p${k + 1}_${++n}`);
        const at = deck.specLocs[e.objectId], src = at ? sourceOf(at, sources) : null;
        if (src) e.odPath = src.path;
        if (src && (root ? src.file : src.file !== pageFile)) e.odFile = src.file ?? "";
      }
      for (const v of Object.values(e)) for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c === "object") walk(c);
    };
    walk(s, true);
  });
  const images = deck.images;
  const out = JSON.parse(JSON.stringify(p), (key, v) => {
    if (typeof v !== "string") return v;
    if (key === "objectId" || key.endsWith("ObjectId")) return ids.get(v) ?? v;
    const m = (key === "contentUrl" || key === "sourceUrl") && /^@IMG(\d+)$/.exec(v);
    return m ? images[Number(m[1])] ?? v : v;
  }) as Presentation;
  let warning = 0;
  return { presentation: out, diagnostics: ds.map((d) => {
    const emitted = d.rule === "json/build" ? deck.warningSources[warning++] : undefined;
    const matched = emitted?.page === d.page && emitted.message === d.message ? emitted : undefined;
    const where = matched?.where ?? d.where;
    const origin = matched?.origin ?? d.origin;
    const sid = deck.slides[(d.sourcePage ?? d.page) - 1];
    return withSource({ ...d, ...(where ? { where } : {}), ...(d.objectId && ids.has(d.objectId) ? { objectId: ids.get(d.objectId)! } : {}) }, sid ? deck.specSources[sid] : undefined, origin);
  }) };
}
