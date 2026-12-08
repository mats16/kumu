// デッキの JSON を SceneDeck<"estimated"> へ組む（テーマを解き、spec を解いて SceneBuilder に置く）。
import { KumuError } from "@kumu/core/errors";
import type { SceneDeck } from "@kumu/core/scene";
import { resolveComposer, type Composer } from "../composer.ts";
import { memoryFs, overlayFs, readJson, type VirtualFS } from "@kumu/core/fs";
import { prepareSpec } from "../spec/files.ts";
import { createSpecEnv } from "../spec/page.ts";
import { deckContext, type Pages, type ThemeContext } from "../theme.ts";
import { SceneBuilder } from "./scene-builder.ts";

export type LoadOptions = {
  /** 著作権表示（全ページの左下）。テーマの copyright があればそれが勝つ */
  copyright: string;
  /** 表紙の左下の社名（"" なら置かない） */
  company?: string;
  /** ワークスペースのテーマのファイル（組み込みより勝つ） */
  themeFiles?: string[];
  /** asset("gcp/bigquery.png") を探すフォルダ（先にあるものが勝つ） */
  assetsDirs?: string[];
  /** テーマ（書かなければ deck.json の theme、それもなければ navy） */
  theme?: string;
  /** ID の先頭（既定は時刻から作る） */
  run?: string;
  /** false なら組む警告を stderr に出さず、deck.warnings・warningSources への記録だけ行う（既定 true） */
  logWarnings?: boolean;
  /** 組む先の Google のデッキの masters・layouts。テーマのファイルの代わりに、その値（themeFrom）で組む（ほかの人のテーマのデッキ） */
  themeFromDeck?: Pick<Pages, "masters" | "layouts">;
  /** パス → 中身。ページの JSON・手元の画像・テーマ（とその画像）・asset を、ホストのファイルより先にここから読む（ブラウザーではここだけ） */
  files?: Record<string, string | Uint8Array>;
  /** 組み方（composer）。組み込みの名前か defineComposer で作ったもの。書かなければ default（skills/kumu-slides-composers/references/api.md） */
  composer?: string | Composer;
  /** 読むファイルシステム（compileDeck の既定は空の memoryFs、loadDeck の既定はホストの nodeFs） */
  fs?: VirtualFS;
};
/** デッキの JSON のファイルのパスか、JSON の値（ページ・ページの並び・デッキ）。中身は組むときに確かめる */
export type DeckInput = string | Record<string, unknown> | (string | Record<string, unknown>)[];

/** デッキ入力を SceneDeck<"estimated"> とテーマコンテキスト等へ直接コンパイルする。 */
export function compileToSceneDetailed<B extends SceneBuilder = SceneBuilder>(
  input: DeckInput,
  o: LoadOptions,
  attempted?: Set<string>,
  makeBuilder: (name: string, bo: ConstructorParameters<typeof SceneBuilder>[1]) => B = (name, bo) => new SceneBuilder(name, bo) as B,
): { scene: SceneDeck<"estimated">; builder: B; pages: Pages; theme: string; themeCtx: ThemeContext } {
  const fs = overlayFs(o.fs ?? memoryFs(), o.files, attempted);
  const file = typeof input === "string" ? fs.resolve(input) : null;
  const data = file ? readJson(file, fs) : input;
  const name: string = data?.kind === "deck" && typeof data.name === "string" ? data.name : "dry";
  const theme = o.theme ?? (data?.kind === "deck" && typeof data.theme === "string" ? data.theme : "navy");
  const [, , pages, themeCtx] = deckContext(theme, {
    themeFiles: o.themeFiles,
    themeFromDeck: o.themeFromDeck,
    copyright: o.copyright,
    company: o.company ?? "",
    fs,
  });
  const env = createSpecEnv({
    theme: themeCtx,
    fs,
    asset: (p: string) => {
      for (const d of o.assetsDirs ?? []) {
        const f = fs.isAbsolute(d) ? fs.join(d, p) : fs.join(file ? fs.dirname(file) : fs.cwd(), d, p);
        if (fs.exists(f)) return f;
      }
      throw new KumuError(`assets にない: ${p}（${(o.assetsDirs ?? []).join("、") || "assetsDirs を渡していない"} を見た）`);
    },
  });
  const composer = resolveComposer(o.composer);
  const make = prepareSpec(file ?? data, composer, env);
  const builder = makeBuilder(name, { theme: themeCtx, fs, radius: themeCtx.radius, logWarnings: o.logWarnings });
  builder.composer = composer.name;
  make(builder);
  const scene = builder.build(theme);
  return { scene, builder, pages, theme, themeCtx };
}
