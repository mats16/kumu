import type { DeckReferenceMeta } from "@kumu/core/references";
import { validateSuppressions } from "@kumu/core/suppress";
import { SLIDES_RULES } from "../lint-rules.ts";
import { resolveReferences } from "./references.ts";
import { childOrigin, cloneWithOrigins, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import type { SpecEnv } from "./element-layout.ts";
import type { FileIdentity, VirtualFS } from "@kumu/core/fs";
import { has, isDict, type Obj } from "@kumu/elements/spec/schema";
import { expandBody, expandPage, Origins, resolveComposer, type Chapter, type ResolvedComposer } from "@kumu/elements/composer";
import { readPageSources, type CheckDeckTheme, type DeckSuppressScope, type PageSource, type Spot } from "./read-pages.ts";
import { layoutPage, type PrepareContent, type PreparedContent, type SpecDeck } from "./layout-page.ts";

/** デッキ・ページから集めた理由付き suppress 項目（論理 ID。builtDeck が物理 ID へ写像する）。 */
export type DeckSuppressionItem = {
  readonly rule: string;
  readonly reason: string;
  readonly match?: string;
  readonly scope: "deck" | "page";
  /** 対象スライド ID（外側 deck は undefined = デッキ全体と全ページ） */
  readonly slideIds?: string[];
  /** page スコープで unused-suppress を結び付ける元ページのスライド ID */
  readonly ownerSlideId?: string;
  readonly ownerOrigin?: SourceOrigin;
  readonly where: string;
  readonly origin?: SourceOrigin;
};

/** spotlight は並び順によらず元ページの章を引き継ぐ。リンクの別名があれば記載どおりのパスを優先する。 */
function withChapters(pages: PageSource[], fs: VirtualFS) {
  const rawPages = pages.map((source) => {
    const identity = source.file ? fs.identity(source.file) : undefined;
    return { ...source, identity: source.spot ? undefined : identity, baseIdentity: source.spot ? identity : undefined };
  });
  let currentChapter: Chapter | null = null;
  const chapterByEntry = new Map<string, Chapter | null>();
  const chapterByTarget = new Map<string, Chapter | null>();
  const chapters: (Chapter | null)[] = rawPages.map((raw) => {
    const { page: p, spot, element } = raw;
    if (spot) return null; // spotlight は元ページの章をあとで引く
    if (!element && isDict(p) && p.type === "divider" && typeof p.num === "string" && typeof p.title === "string") {
      currentChapter = Object.freeze({ num: p.num, title: p.title });
    }
    if (raw.identity) {
      chapterByEntry.set(raw.identity.entry, currentChapter);
      if (!chapterByTarget.has(raw.identity.target)) chapterByTarget.set(raw.identity.target, currentChapter);
    }
    return currentChapter;
  });
  rawPages.forEach((raw, i) => {
    if (raw.baseIdentity) {
      const { entry, target } = raw.baseIdentity;
      chapters[i] = chapterByEntry.has(entry) ? chapterByEntry.get(entry)! : chapterByTarget.get(target) ?? null;
    }
  });

  return rawPages.map((raw, i) => ({ ...raw, chapter: chapters[i] ?? null }));
}

export function composePages(src: unknown, env: SpecEnv, composer: ResolvedComposer = resolveComposer(undefined), checkTheme?: CheckDeckTheme) {
  const { pages, readFiles, allSuppressScopes } = readPageSources(cloneWithOrigins(src), env.fs, checkTheme);
  const composedPages = withChapters(pages, env.fs).map((source) => {
    const { page: p, loc, element, chapter } = source;
    let origins: Origins | null = null;
    let composed: Obj;
    if (element) {
      // kind: "element" 単体は page.expand を通さず、components.expand のみ通す
      const r = expandBody(p.body[0], loc, true, composer, chapter, env.theme);
      origins = r.origins.size || r.origins.warns.length ? r.origins : null;
      composed = { ...p, body: [r.body] };
      const pageOrigin = getOrigin(p);
      if (pageOrigin) setOrigin(composed, pageOrigin); // 要素だけのファイルのページは、そのファイルの頭を指す
    } else {
      const pageType = isDict(p) ? (has(p, "type") ? p.type : "page") : null;
      const known = pageType === "page" || pageType === "cover" || pageType === "divider" || pageType === "blank";
      const pageRes = known ? expandPage(p, loc, pageType, composer, chapter, env.theme) : { body: p, warns: [] };
      const bodyRes = expandBody(pageRes.body, loc, false, composer, chapter, env.theme);
      if (pageRes.warns.length) bodyRes.origins.warns.unshift(...pageRes.warns);
      origins = bodyRes.origins.size || bodyRes.origins.warns.length ? bodyRes.origins : null;
      composed = bodyRes.body;
    }
    return { ...source, page: composed, origins };
  });
  // 同じ版面と同じ章の別ページで expand を繰り返さず、テーマの目印の値は変えない。
  const content = new Map<string, PreparedContent>();
  const prepareContent: PrepareContent = (items, where, chapter) => {
    const key = `${where}\0${chapter ? `${chapter.num}\0${chapter.title}` : ""}`;
    if (!content.has(key)) {
      const r = expandBody({ content: cloneWithOrigins(items) }, where, false, composer, chapter, env.theme);
      content.set(key, { items: r.body.content, origins: r.origins });
    }
    return content.get(key)!;
  };

  return { pages: composedPages, readFiles, allSuppressScopes, prepareContent, quiet: composer.quiet };
}

export function layoutDeck(d: SpecDeck, input: ReturnType<typeof composePages>, env: SpecEnv) {
  const { pages, readFiles, allSuppressScopes, prepareContent, quiet } = input;
  const referenceMeta: DeckReferenceMeta = {};
  const looks = new Map<string, Map<string, [number, string]>>(); // 札の文字 → 地の色 → (最初のページ, 場所)
  const scopeSlides = new Map<DeckSuppressScope, string[]>();
  const pageSuppressByEntry = new Map<string, { slideIds: string[] }[]>();
  const pageSuppressByTarget = new Map<string, { slideIds: string[] }[]>();
  const builtSuppressions: DeckSuppressionItem[] = [];
  const spotlights: { sid: string; spot: Spot; baseIdentity?: FileIdentity }[] = [];
  d.readFiles.push(...readFiles);
  for (const page of pages) {
    const { page: p, loc, spot, references, suppressScopes, origins } = page;
    const resolved = resolveReferences(p, references);
    const expansion = origins || quiet.size ? { origins: origins ?? new Origins(), quiet } : null;
    const sid = layoutPage(d, page, page.chapter, expansion, prepareContent, env);
    if (resolved.meta) referenceMeta[sid] = resolved.meta;
    for (const w of resolved.warnings) d.warn(w.message, null, undefined, w.origin);
    const file = spot ? spot.source.file : page.file;
    if (file) d.pageFiles[sid] = file;
    if (spot && page.file) d.pageBases[sid] = page.file;
    for (const sc of suppressScopes) {
      const list = scopeSlides.get(sc) ?? [];
      list.push(sid);
      scopeSlides.set(sc, list);
    }
    if (spot) {
      spotlights.push({ sid, spot, baseIdentity: page.baseIdentity });
    } else if (isDict(p) && has(p, "suppress")) {
      const pageOrigin = getOrigin(p);
      const validated = validateSuppressions(p.suppress, SLIDES_RULES, `${loc}.suppress`, pageOrigin ? childOrigin(pageOrigin, "suppress") : undefined);
      const shared: { slideIds: string[] }[] = [];
      validated.forEach((s, idx) => {
        const slideIds = [sid];
        const entry = { ...s, scope: "page" as const, slideIds, ownerSlideId: sid, where: `${loc}.suppress[${idx}]`, origin: pageOrigin ? childOrigin(childOrigin(pageOrigin, "suppress"), idx) : undefined };
        builtSuppressions.push(entry);
        shared.push(entry);
      });
      if (page.identity && shared.length) {
        pageSuppressByEntry.set(page.identity.entry, shared);
        if (!pageSuppressByTarget.has(page.identity.target)) pageSuppressByTarget.set(page.identity.target, shared);
      }
    }
    ((isDict(p) && Array.isArray(p.badges) ? p.badges : []) as Obj[]).forEach((b, i) => {
      const m = looks.get(b.text) ?? looks.set(b.text, new Map()).get(b.text)!, c = b.backgroundColor ? b.backgroundColor : "outline only";
      if (!m.has(c)) m.set(c, [d.slides.indexOf(sid) + 1, `${loc}.badges[${i}]`]);
    });
  }
  // spotlight は元ページの suppress を引き継ぎ（同じファイルがデッキにあれば共有、単独なら spotlight に紐付ける）、自身の suppress も足す
  for (const { sid, spot, baseIdentity } of spotlights) {
    const inherited = baseIdentity ? (pageSuppressByEntry.get(baseIdentity.entry) ?? pageSuppressByTarget.get(baseIdentity.target)) : undefined;
    if (inherited) {
      for (const e of inherited) e.slideIds.push(sid);
    } else if (spot.baseSuppress) {
      const { items, loc, origin } = spot.baseSuppress;
      const shared = items.map((s, idx): DeckSuppressionItem & { slideIds: string[] } => ({ ...s, scope: "page", slideIds: [sid], ownerSlideId: sid, where: `${loc}.suppress[${idx}]`, origin: origin ? childOrigin(childOrigin(origin, "suppress"), idx) : undefined }));
      builtSuppressions.push(...shared);
      if (baseIdentity) {
        pageSuppressByEntry.set(baseIdentity.entry, shared);
        pageSuppressByTarget.set(baseIdentity.target, shared);
      }
    }
    if (spot.suppress) {
      spot.suppress.forEach((s, idx) => builtSuppressions.push({ ...s, scope: "page", slideIds: [sid], ownerSlideId: sid, where: `${spot.loc}.suppress[${idx}]`, origin: spot.origin ? childOrigin(childOrigin(spot.origin, "suppress"), idx) : undefined }));
    }
  }
  const deckSuppressions: DeckSuppressionItem[] = [];
  for (const sc of allSuppressScopes) {
    sc.items.forEach((s, idx) => {
      deckSuppressions.push({
        ...s, scope: "deck",
        ...(sc.outer ? {} : { slideIds: scopeSlides.get(sc) ?? [] }),
        ownerOrigin: sc.origin,
        where: `${sc.loc}.suppress[${idx}]`,
        origin: sc.origin ? childOrigin(childOrigin(sc.origin, "suppress"), idx) : undefined,
      });
    });
  }
  // page スコープを先に並べることで、同じ規則がページとデッキ両方にあれば、より狭いページ側の理由が優先される
  const suppressions = [...builtSuppressions, ...deckSuppressions];
  for (const [text, m] of looks) if (m.size > 1) { // エージェントがページごとに札の色を考え直してばらつくのを防ぐ
    const seen = [...m].map(([c, [n]]) => `p${n}: ${c}`).join(", ");
    d.warn(`Badge "${text}" uses different backgrounds across pages (${seen}). Use the same backgroundColor for the same badge.`, [...m.values()][1]![1], [...m.values()][1]![0]);
  }
  return { referenceMeta, suppressions };
}
