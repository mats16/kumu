// Google Slides に送る要求を持つデッキ。SceneBuilder で SceneDeck を組み、encodeGoogleSlides で要求にする。
// build・lint・new が読むもの（物理 ID のページ・要求・画像・ノート・部品の場所）を、組んだあとに物理 ID で持つ。
import { FONT } from "@kumu/core/brand";
import type { Metrics } from "@kumu/core/font";
import { Faces, resolveTextLayout, type SceneDeck } from "@kumu/core/scene";
import { newRun } from "@kumu/slides-core/layout/helpers";
import { SceneBuilder } from "@kumu/slides-core/layout/scene-builder";
import type { VirtualFS } from "@kumu/slides-core/read";
import type { Dict, ThemeContext } from "@kumu/slides-core/theme";
import { encodeGoogleSlides, type EncodedDeck } from "./encode.ts";

export type DeckOptions = { run?: string; radius?: number; logWarnings?: boolean; theme?: ThemeContext; fs?: VirtualFS };

export class Deck extends SceneBuilder {
  readonly run: string;
  reqs: Dict[] = [];
  notes: Record<string, string> = {};
  images: string[] = [];
  imageRatios: Record<number, number | null> = {};
  icons: Record<string, Set<string>> = {};
  /** 物理 ID → 組んだ部品の場所 */
  specLocs: Record<string, string> = {};
  /** 濃い地のページ（物理 ID） */
  dark = new Set<string>();
  scene?: SceneDeck<"estimated">;
  encoded?: EncodedDeck;
  private logicalCodeIds: string[] = [];

  constructor(name: string, o: DeckOptions = {}) {
    super(name, o);
    this.run = o.run ?? newRun();
  }

  /** フッターの著作権表示（build の needBrand が確かめる） */
  get copyright(): string {
    return this.theme.copyright;
  }

  /** 論理 ID（組むメソッドが返す ID）の物理 ID。組む前は論理 ID のまま */
  idOf(id: string): string {
    return this.encoded?.idMap.get(id) ?? id;
  }

  /** SceneDeck を組み（1 回だけ）、要求にする。metrics を渡すと、書体のファイルで決めた行の切れ目に \v を入れる（Google に送る要求） */
  finish(metrics?: Metrics[]): void {
    if (!this.encoded) this.logicalCodeIds = [...this.codeIds];
    this.scene ??= this.build(""); // compileToSceneDetailed が組んだものは使い回す（spotlight の覆いを 2 度足さない）
    const resolved = resolveTextLayout(this.scene, new Faces(metrics ?? []));
    // 書体は FONT のまま書き、theme.resolved がデッキの書体に替える（ほかの人のテーマのデッキでも同じ要求）
    const enc = encodeGoogleSlides(resolved, { run: this.run, font: FONT, insertSoftBreaks: metrics !== undefined });
    const first = !this.encoded;
    this.encoded = enc;
    this.reqs = enc.requests;
    this.notes = Object.fromEntries(Object.entries(enc.notes).filter(([, v]) => v)); // ノートのないページは書かない
    this.images = [...enc.images];
    this.imageRatios = { ...enc.imageRatios };
    this.icons = Object.fromEntries(Object.entries(enc.icons).map(([k, v]) => [k, new Set(v)]));
    if (!first) return;
    const sid = (s: string) => enc.idMap.get(s) ?? s;
    const remap = <T>(r: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(r).map(([k, v]) => [sid(k), v]));
    this.slides = [...enc.slides];
    this.pageNames = { ...enc.pageNames };
    this.pageFiles = remap(this.pageFiles);
    this.pageBases = remap(this.pageBases);
    this.pageLayouts = remap(this.pageLayouts);
    this.pageBackgrounds = remap(this.pageBackgrounds);
    this.textBounds = remap(this.textBounds);
    this.specSources = remap(this.specSources);
    for (const [id, loc] of this.nodeLocs) {
      const phys = enc.idMap.get(id);
      if (phys) this.specLocs[phys] = loc;
    }
    (this.codeIds as string[]).splice(0, this.codeIds.length, ...this.logicalCodeIds.map(sid));
    this.dark = new Set(this.scene.pages.filter((p) => p.dark).map((p) => sid(p.id)));
  }
}

/** make でデッキを組み、要求にするまで済ませる。 */
export function makeDeck(make: (d: Deck) => void, name: string, o: DeckOptions = {}): Deck {
  const d = new Deck(name, o);
  make(d);
  d.finish();
  return d;
}
