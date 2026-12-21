import { applySuppressions, unusedSuppressMessage, type SuppressedDiagnostic as CoreSuppressed, type SuppressionEntry } from "@kumu/core/suppress";
import { SLIDES_RULES as RULES, type Layer, type RuleId } from "@kumu/slides-core/lint-rules";
import type { DeckSuppressionItem } from "@kumu/slides-core/spec/compose-deck";
import { lintLedger } from "@kumu/core/reference-lint";
import type { DeckReferenceMeta, ReferenceScope } from "@kumu/core/references";
import type { Metrics } from "@kumu/core/font";
import type { SourceOrigin } from "@kumu/core/origin";
import type { LayoutDefs } from "@kumu/elements/layouts";
import type { TextSource } from "@kumu/slides-core/layout/element-builder";
import type { Dict } from "@kumu/elements/theme";

export type Diagnostic = {
  rule: RuleId;
  layer: Layer;
  severity: "error" | "warn";
  /** ページの番号（1 から）。デッキ全体の指摘は 0 */
  page: number;
  /** 何が問題か・引用・JSON での直し方（ページの番号は page に持つので書かない） */
  message: string;
  objectId?: string;
  /** Google の要素に対応した、手元の要素とページ（Google の ID・ページ番号は上に保つ） */
  sourceObjectId?: string;
  sourcePage?: number;
  /** 元の JSON の場所（loadDeck の deck が分かるとき） */
  where?: string;
  /** where を JSON Pointer にしたもの（compileDeck・html）。file はページを書いたファイル（値で渡した JSON ならない） */
  path?: string;
  file?: string;
  /** 構造化ソース位置（ファイル・JSON Pointer・Composer 展開チェーン） */
  origin?: SourceOrigin;
  estimate?: boolean;
};

/** 台帳のファイル（refs/v1）の lint。デッキ全体の指摘（page: 0）として、where に facts.<ID> を出す */
export function lintLedgerFile(scope: ReferenceScope, file: string, today?: string): Diagnostic[] {
  return lintLedger(scope, today).map(({ id, rule, message }) => {
    const r = RULES[`ref/${rule}`];
    return { rule: `ref/${rule}`, layer: r.layer, severity: r.severity, page: 0, message, where: `${file}.facts.${id}`, path: `/facts/${id}`, file };
  });
}

export type LintOptions = {
  referenceMeta?: DeckReferenceMeta;
  external?: boolean;
  today?: string;
  /** デッキのテーマに copyright がないときの著作権表示（組むときの --copyright） */
  copyright?: string;
  /** 行を決める書体の字幅（描くときと同じもの）。なければ字幅の見積もり */
  metrics?: Metrics[];
  /** p が Google のデッキなら、同じ JSON から組んだ手元のデッキと、そのページの ID → build が付ける中身のハッシュ（indexPageRequests の hashes）。
   * google の層をかけ、同じハッシュのページで画面で直した文字を見つける。pageNames は BuiltDeck.pageNames（ファイル名 → ページ ID）で、渡した場合は保存済みのファイル名キーも照合する。省略時は一意のハッシュだけで照合する */
  local?: { deck: Dict; hashes: Record<string, string>; pageNames?: Record<string, string> };
  /** 組むときの警告（BuiltDeck.warningSources）。where は部品の場所 */
  warnings?: { page: number; message: string; where: string | null; origin?: SourceOrigin }[];
  /** 手元のページの ID → 版面の名前（BuiltDeck.pageLayouts）。Google のデッキは local で対応づけた手元のページで引く。なければ page の版面 */
  pageLayouts?: Record<string, string>;
  /** 組んだときの版面とフッター（BuiltDeck.layoutDefs）。なければデッキのテーマの目印の値、それもなければ組み込みの値 */
  layoutDefs?: LayoutDefs;
  /** code の本文の図形の ID（BuiltDeck.codeIds）。Google のデッキは local で対応づけた手元のページで引く。なければ書体が全部等幅の枠をコードとみなす */
  codeIds?: string[];
  /** 元の部品の場所（BuiltDeck.specLocs）。外見だけで本文と結論バンドを取り違えないために使う */
  specLocs?: Record<string, string>;
  /** 自動改行前の段落と、その後にエンコードした比較元。現在の文字・書式・幅が一致するときだけ使う */
  textSource?: { deck: Dict; paragraphs: ReadonlyMap<string, TextSource> };
};
/** 指摘に元の JSON の場所を付ける。図形の ID（組んだ Deck が覚えている）で引く */
export function locate(ds: Diagnostic[], deck: { specLocs: Record<string, string> }): Diagnostic[] {
  return ds.map((d) => {
    const sourceId = d.sourceObjectId ?? (d.sourcePage === undefined ? d.objectId : undefined);
    const at = d.where || (sourceId && deck.specLocs[sourceId]) || "";
    return at ? { ...d, where: at } : d;
  });
}

export type SuppressedDiagnostic = CoreSuppressed<Diagnostic>;

/** デッキとページの suppress を指摘へ適用し、残す指摘（未使用 suppress の警告を含む）と抑制した指摘に分ける。 */
export function suppressDiagnostics(
  ds: readonly Diagnostic[],
  deck: { slides: readonly string[]; suppressions?: readonly DeckSuppressionItem[] },
  opts: { hasGoogle?: boolean; pageMap?: ReadonlyMap<number, number> } = {},
): { diagnostics: Diagnostic[]; suppressed: SuppressedDiagnostic[] } {
  const items = deck.suppressions ?? [];
  if (!items.length) return { diagnostics: [...ds], suppressed: [] };
  const slidePage = new Map(deck.slides.map((id, i) => [id, i + 1]));
  const googlePageOf = new Map<number, number>(opts.pageMap ?? []);
  if (opts.hasGoogle) {
    for (const d of ds) if (d.sourcePage && d.page && !googlePageOf.has(d.sourcePage)) googlePageOf.set(d.sourcePage, d.page);
  }
  const entries: SuppressionEntry[] = items.map((s) => {
    const pages = s.slideIds ? new Set(s.slideIds.map((id) => slidePage.get(id)).filter((n): n is number => n !== undefined)) : undefined;
    const owner = s.ownerSlideId ? slidePage.get(s.ownerSlideId) : undefined;
    return {
      rule: s.rule, reason: s.reason, ...(s.match ? { match: s.match } : {}),
      scope: s.scope,
      ...(owner !== undefined ? { page: owner } : {}),
      ...(pages !== undefined ? { pages } : {}),
      ...(s.ownerOrigin ? { ownerOrigin: s.ownerOrigin } : {}),
      where: s.where,
      ...(s.origin ? { origin: s.origin } : {}),
    };
  });
  return applySuppressions(ds, entries, {
    active: (rule) => {
      const r = RULES[rule as RuleId];
      if (r?.layer === "google" && !opts.hasGoogle) return false;
      return true;
    },
    makeUnused: (entry) => {
      const owner = entry.page ?? 0;
      const page = opts.hasGoogle && owner ? (googlePageOf.get(owner) ?? 0) : owner;
      return {
        rule: "build/unused-suppress",
        layer: "json",
        severity: "warn",
        page,
        ...(opts.hasGoogle && owner ? { sourcePage: owner } : {}),
        message: unusedSuppressMessage(entry),
        ...(entry.where ? { where: entry.where } : {}),
        ...(entry.origin ? { origin: entry.origin } : {}),
      };
    },
  });
}
