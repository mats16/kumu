// SceneDeck と論理 ID のメタ情報を、Google の物理 ID を持つデッキへ合成する。
import { FONT } from "@kumu/core/brand";
import type { Metrics } from "@kumu/core/font";
import { Faces, resolveTextLayout, type SceneDeck } from "@kumu/core/scene";
import { SceneBuilder, sceneMeta, type SceneMeta } from "@kumu/slides-core/layout/scene-builder";
import { encodeGoogleSlides, type EncodedDeck } from "./encode.ts";

export type DeckOptions = ConstructorParameters<typeof SceneBuilder>[1] & { run?: string };
export type BuiltDeck = SceneMeta & {
  readonly meta: SceneMeta;
  readonly scene: SceneDeck<"estimated">;
  readonly encoded: EncodedDeck;
  readonly run: string;
  readonly reqs: EncodedDeck["requests"];
  readonly slides: EncodedDeck["slides"];
  readonly pageNames: EncodedDeck["pageNames"];
  readonly notes: Record<string, string>;
  readonly images: EncodedDeck["images"];
  readonly imageRatios: EncodedDeck["imageRatios"];
  readonly icons: EncodedDeck["icons"];
  readonly specLocs: Record<string, string>;
  readonly dark: ReadonlySet<string>;
  readonly copyright: string;
  readonly composer: string;
};

/** 元の Scene とメタ情報を書き換えずに、エンコード結果と物理 ID のメタ情報をまとめる。 */
function withPhysicalIds(scene: SceneDeck<"estimated">, meta: SceneMeta, encoded: EncodedDeck): BuiltDeck {
  const sid = (id: string) => encoded.idMap.get(id) ?? id;
  const remap = <T>(r: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(r).map(([k, v]) => [sid(k), v]));
  return {
    ...meta, meta, scene, encoded, run: encoded.run, reqs: encoded.requests,
    slides: encoded.slides, pageNames: encoded.pageNames,
    notes: Object.fromEntries(Object.entries(encoded.notes).filter(([, v]) => v)),
    images: encoded.images, imageRatios: encoded.imageRatios, icons: encoded.icons,
    referenceMeta: meta.referenceMeta ? Object.fromEntries(Object.entries(meta.referenceMeta).map(([k, v]) => [sid(k), { ...v, citationIds: v.citationIds?.map(sid) }])) : undefined,
    suppressions: meta.suppressions?.map((s) => ({
      ...s,
      ...(s.slideIds ? { slideIds: s.slideIds.map(sid) } : {}),
      ...(s.ownerSlideId ? { ownerSlideId: sid(s.ownerSlideId) } : {}),
    })),
    pageFiles: remap(meta.pageFiles), pageBases: remap(meta.pageBases), pageLayouts: remap(meta.pageLayouts),
    pageBackgrounds: remap(meta.pageBackgrounds), textBounds: remap(meta.textBounds),
    specLocs: Object.fromEntries([...meta.nodeLocs].filter(([id]) => encoded.idMap.has(id)).map(([id, loc]) => [sid(id), loc])),
    textSources: new Map([...meta.textSources].map(([id, text]) => [sid(id), text])),
    codeIds: meta.codeIds.map(sid), dark: new Set(scene.pages.filter((p) => p.dark).map((p) => sid(p.id))),
    copyright: scene.copyright, composer: scene.composer,
  };
}

export function encodeDeck(scene: SceneDeck<"estimated">, meta: SceneMeta, run?: string, metrics?: Metrics[]) {
  const resolved = resolveTextLayout(scene, new Faces(metrics ?? []));
  const encoded = encodeGoogleSlides(resolved, { run, font: FONT, insertSoftBreaks: metrics !== undefined });
  const deck = withPhysicalIds(scene, meta, encoded);
  if (!metrics || !meta.headerFits.size) return { deck, resolved };
  const warningSources = [...meta.warningSources], warnings = [...meta.warnings];
  for (const [index, slide] of resolved.pages.entries()) for (const node of slide.nodes) {
    if (node.kind !== "text" || !node.baseStyle) continue;
    const fit = meta.headerFits.get(node.id);
    if (!fit || node.baseStyle.fontSize >= fit.requested) continue;
    const page = index + 1, slot = fit.warningIndex ?? warningSources.length;
    const message = `Reduced ${fit.label} to ${node.baseStyle.fontSize} pt: "${fit.text}"`;
    warningSources[slot] = { page, message, where: meta.nodeLocs.get(node.id) ?? null, origin: node.origin };
    warnings[slot] = `[p${page}] ${message}`;
  }
  return { deck: { ...deck, warningSources, warnings }, resolved };
}

/** make で Scene を 1 回だけ組み、Google 要求にする。 */
export function makeDeck(make: (d: SceneBuilder) => void, name: string, o: DeckOptions = {}): BuiltDeck {
  const b = new SceneBuilder(name, o);
  make(b);
  return encodeDeck(b.build(""), sceneMeta(b), o.run).deck;
}

export type Req = Record<string, any>;

/** Google 要求と、差分ビルドが読む物理 ID の情報。 */
export interface BuildInput {
  readonly description?: string;
  readonly slides: readonly string[]; // ページの ID（並びの順）
  notes: Record<string, string | null | undefined>; // ページの ID → スピーカーノート
  readonly images: readonly string[]; // 手元の画像のパス。要求の中では "@IMG<番号>"
  run: string; // この組みの ID の先頭（"r0" なら r0_0001…）
  pageNames: Record<string, string>; // JSON のページのファイル名（拡張子なし）→ ページの ID
  pageFiles?: Record<string, string>; // ページの ID → そのページを書いたファイル
  pageBases?: Record<string, string>; // spotlight のページの ID → 元のページ・要素のファイル
  readonly warnings: readonly unknown[];
  icons?: Readonly<Record<string, ReadonlySet<string>>>; // 元のページの ID → 使う Iconify の名前
  composer?: string; // 組んだ composer の名前（appProperties の kumu_slide_composer に残す。書かなければ default）
  copyright: string; // フッターの著作権表示（needBrand が確認する）
  reqs: Req[];
}

export type Theme = [string, any]; // (名前, テーマの表)
