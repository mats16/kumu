// デッキの JSON を SceneDeck<"estimated"> へ組む（テーマを解き、spec を解いて SceneBuilder に置く）。
import { KumuError } from "@kumu/core/errors";
import type { SceneDeck } from "@kumu/core/scene";
import { resolveComposer } from "../composer.ts";
import type { DeckInput, LoadOptions } from "../engine.ts";
import { memoryFs, overlayFs, readJson } from "../read.ts";
import { prepareSpec } from "../spec/files.ts";
import { createSpecEnv } from "../spec/page.ts";
import type { Obj } from "../spec/schema.ts";
import { deckContext, type ThemeContext } from "../theme.ts";
import { SceneBuilder } from "./scene-builder.ts";

/** デッキ入力を SceneDeck<"estimated"> とテーマコンテキスト等へ直接コンパイルする。 */
export function compileToSceneDetailed<B extends SceneBuilder = SceneBuilder>(
  input: DeckInput,
  o: LoadOptions,
  attempted?: Set<string>,
  makeBuilder: (name: string, bo: ConstructorParameters<typeof SceneBuilder>[1]) => B = (name, bo) => new SceneBuilder(name, bo) as B,
): { scene: SceneDeck<"estimated">; builder: B; pages: Obj; theme: string; themeCtx: ThemeContext } {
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
