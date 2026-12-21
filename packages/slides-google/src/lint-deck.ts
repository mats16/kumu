import type { Metrics } from "@kumu/core/font";
import type { SourceOrigin } from "@kumu/core/origin";
import type { SceneDiagnostic, SceneNode, SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { enrichDiagnostic } from "@kumu/slides-core/compile-deck";
import { presentationOf, type LoadedDeck } from "./prepare-deck.ts";
import { lint, locate, suppressDiagnostics, type Diagnostic } from "./lint.ts";
import type { Dict } from "@kumu/elements/theme";
import { indexPageRequests } from "./presentation/page-identity.ts";
import { resolveBuild } from "./presentation/theme.ts";
import { localPages, sourcePageMap } from "./lint/saved-slides.ts";

type DeckLintOptions = {
  copyright: string;
  metrics: Metrics[];
  today?: string;
  external?: boolean;
  noSuppress?: boolean;
  google?: Dict;
  targetTheme?: [string, Dict];
  extra?: Diagnostic[];
};

/** 手元の要求と保存先の対応を一度だけ求め、指摘の位置付けと suppress の両方に使う。 */
export async function lintDeck(loaded: LoadedDeck, options: DeckLintOptions) {
  const { deck } = loaded;
  const { google, targetTheme, copyright, metrics, today, external } = options;
  const presentation = presentationOf(loaded);
  const requests = google && targetTheme ? resolveBuild(deck, google, targetTheme).reqs : loaded.requests;
  const hashes = google ? indexPageRequests(deck, requests).hashes : {};
  const local = google ? { deck: presentation, hashes, pageNames: deck.pageNames } : undefined;
  const matched = google && local ? localPages(google, local) : undefined;
  const findings = await lint(google ?? presentation, {
    copyright, metrics, today, external, local, warnings: deck.warningSources, referenceMeta: deck.referenceMeta,
    pageLayouts: deck.pageLayouts, layoutDefs: deck.layoutDefs, codeIds: deck.codeIds, specLocs: deck.specLocs,
    textSource: { deck: presentation, paragraphs: deck.textSources },
  }, matched);
  const diagnostics = [...(options.extra ?? []), ...locate(findings, deck)];
  if (options.noSuppress) return { diagnostics, suppressed: [] };
  return suppressDiagnostics(diagnostics, deck, { hasGoogle: !!google, pageMap: matched && sourcePageMap(matched) });
}

/** 組んだデッキ l の点検（lint）の指摘に、部品の場所（where）と JSON の場所（origin・path・file）を付け、ID を SceneDeck の論理 ID にする。
 * 組むときの警告（build-warning）は SceneDeck が持つものを使い、デッキ・ページの suppress を適用して返す */
export async function sceneDiagnostics(l: LoadedDeck, metrics: Metrics[], copyright: string, today?: string): Promise<{ diagnostics: SceneDiagnostic[]; suppressed: SceneSuppressedDiagnostic[] }> {
  const deck = l.deck, scene = deck.scene;
  const logical = new Map([...deck.encoded.idMap].map(([k, v]) => [v, k]));
  const origins = new Map<string, SourceOrigin | undefined>();
  const walk = (n: SceneNode): void => {
    origins.set(n.id, n.origin);
    if (n.kind === "group") n.children.forEach(walk);
  };
  for (const pg of scene.pages) {
    origins.set(pg.id, pg.origin);
    for (const n of [...(pg.backgroundNodes ?? []), ...pg.nodes, ...(pg.overlayNodes ?? [])]) walk(n);
  }
  const pageOrigin = (d: Diagnostic) => (d.page ? scene.pages[(d.sourcePage ?? d.page) - 1]?.origin : undefined);
  const extra = scene.diagnostics.filter((d) => d.rule !== "build/warning").map((d): Diagnostic => ({ ...d, rule: d.rule as Diagnostic["rule"] }));
  const { diagnostics, suppressed } = await lintDeck(l, { metrics, copyright, today, extra });
  const toScene = (d: Diagnostic): SceneDiagnostic => {
    const id = d.objectId ? logical.get(d.objectId) ?? d.objectId : undefined;
    const origin = d.origin ?? (id ? origins.get(id) : undefined) ?? pageOrigin(d);
    return enrichDiagnostic({ ...d, ...(id ? { objectId: id } : {}), ...(origin ? { origin } : {}) });
  };
  return {
    diagnostics: diagnostics.map(toScene),
    suppressed: suppressed.map((d): SceneSuppressedDiagnostic => ({ ...toScene(d), reason: d.reason, scope: d.scope, ...(d.match ? { match: d.match } : {}) })),
  };
}
