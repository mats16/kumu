import type { ElementOptions } from "@kumu/elements/options";
// デッキの JSON を SceneDeck<"estimated"> へ組む（テーマを解き、spec を解いて SceneBuilder に置く）。
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, cloneWithOrigins, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import type { SceneDeck } from "@kumu/core/scene";
import { composerCardShape, resolveComposer } from "@kumu/elements/composer";
import { deepEqual, memoryFs, overlayFs, readJson } from "@kumu/core/fs";
import { composePages, layoutDeck } from "../spec/compose-deck.ts";
import { createSpecEnv } from "../spec/element-layout.ts";
import type { Author } from "@kumu/core/author";
import { deckContext, resolveDeckTheme, type Pages, type ThemeContext } from "../theme.ts";
import { themeSelection } from "@kumu/elements/theme";
import { DECK_THEME_KEYS, isDict } from "@kumu/elements/spec/schema";
import { SceneBuilder, sceneMeta, type SceneMeta } from "./scene-builder.ts";

export type LoadOptions = ElementOptions & {
  /** 著作権表示（全ページの左下）。テーマの copyright があればそれが勝つ */
  copyright?: string;
  author?: Author;
  /** 表紙の既定の所属と著作権表示に使う会社名。表紙に speaker があればその所属を表示する */
  company?: string;
  /** ID の先頭（既定は Google エンコード時に自動発行） */
  run?: string;
  /** false なら組む警告を stderr に出さず、deck.warnings・warningSources への記録だけ行う（既定 true） */
  logWarnings?: boolean;
  /** 組む先の Google のデッキの masters・layouts。テーマのファイルの代わりに、その値（themeFrom）で組む（ほかの人のテーマのデッキ） */
  themeFromDeck?: Pick<Pages, "masters" | "layouts">;
};
/** デッキの JSON のファイルのパスか、JSON の値（ページ・ページの並び・デッキ）。中身は組むときに確かめる */
export type DeckInput = string | Record<string, unknown> | (string | Record<string, unknown>)[];

export function inputThemeSelection(o: LoadOptions, deck?: Record<string, unknown>) {
  const optionKeys = (["theme", "themeName", "themeFile"] as const).filter((k) => o[k] !== undefined);
  if (optionKeys.length > 1) throw new KumuError("Choose only one of LoadOptions.theme, themeName and themeFile (inline object, name or path).");
  return optionKeys.length ? {
    ...(o.theme !== undefined ? { theme: o.theme } : {}),
    ...(o.themeName !== undefined ? { theme_name: o.themeName } : {}),
    ...(o.themeFile !== undefined ? { theme_file: o.themeFile } : {}),
  } : deck ? themeSelection(deck) : {};
}

/** デッキ入力を SceneDeck<"estimated"> とテーマコンテキスト等へ直接コンパイルする。 */
export function compileToSceneDetailed(
  input: DeckInput,
  o: LoadOptions,
  attempted?: Set<string>,
): { scene: SceneDeck<"estimated">; meta: SceneMeta; pages: Pages; theme: string; themeCtx: ThemeContext } {
  const fs = overlayFs(o.fs ?? memoryFs(), o.files, attempted);
  const file = typeof input === "string" ? fs.resolve(input) : null;
  const data = file ? readJson(file, fs) : cloneWithOrigins(input);
  const outerDeck = data?.kind === "deck" || !file && isDict(data) && !Object.hasOwn(data, "apiVersion") && !Object.hasOwn(data, "kind") && Object.hasOwn(data, "pages");
  const name: string = outerDeck && typeof data.name === "string" ? data.name : "dry";
  attachOrigins(data, file ?? undefined);
  const inputTheme = inputThemeSelection(o, outerDeck ? data : undefined);
  const [theme, , pages, themeCtx, resolved] = deckContext(inputTheme, {
    themeDirs: o.themeDirs,
    deckFile: file ?? undefined,
    deckOrigin: outerDeck ? getOrigin(data) : undefined,
    themeFromDeck: o.themeFromDeck,
    copyright: o.copyright,
    author: o.author,
    company: o.company,
    fs,
  });
  const composer = resolveComposer(o.composer);
  let badgeShape: ReturnType<typeof composerCardShape> | undefined;
  const env = createSpecEnv({
    badgeShape: () => badgeShape ??= composerCardShape(composer, themeCtx),
    theme: themeCtx,
    fs,
    onReference: o.onReference,
    asset: (p, paths) => {
      for (const d of o.assetsDirs ?? []) {
        const f = fs.isAbsolute(d) ? fs.join(d, p) : fs.join(file ? fs.dirname(file) : fs.cwd(), d, p);
        paths.push(f);
        if (fs.exists(f)) return f;
      }
      throw new KumuError(`Asset not found: ${p} (searched: ${(o.assetsDirs ?? []).join(", ") || "no assetsDirs supplied"})`);
    },
  });
  const themeWarnings: { message: string; origin?: SourceOrigin }[] = [];
  let outer = outerDeck;
  let description: string | undefined;
  const identity = (path?: string): string | undefined => {
    if (!path) return undefined;
    try { return fs.identity(path).target; } catch { return fs.resolve(path); }
  };
  const table = (t: Record<string, unknown>) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "$file"));
  const composed = composePages(file ?? data, env, composer, (deck, base, origin) => {
    if (outer) { description = deck.description; outer = false; return; }
    const key = DECK_THEME_KEYS.find((k) => Object.hasOwn(deck, k));
    if (!key) return;
    const at = origin ? childOrigin(origin, key) : undefined;
    let message: string;
    try {
      const inner = resolveDeckTheme(themeSelection(deck), { deckFile: origin?.file ?? fs.join(base, "deck.json"), themeDirs: o.themeDirs, fs, origin });
      const same = key === "theme"
        ? deepEqual(table(inner.table), table(resolved.table))
        : key === "theme_file"
          ? identity(inner.file) === identity(resolved.file)
          : inner.name === resolved.name && identity(inner.file) === identity(resolved.file);
      if (same) return;
      message = `Ignoring nested deck setting ${key} because it differs from the active theme ${resolved.name}. Set the theme in the outer deck.json.`;
    } catch (e) {
      message = `Ignoring unreadable nested deck setting ${key} (${e instanceof Error ? e.message : String(e)})`;
    }
    themeWarnings.push({ message, origin: at });
  });
  const builder = new SceneBuilder(name, { theme: themeCtx, fs, radius: themeCtx.radius, logWarnings: o.logWarnings });
  builder.composer = composer.name;
  for (const w of themeWarnings) builder.warn(w.message, null, 0, w.origin);
  const { referenceMeta, suppressions } = layoutDeck(builder, composed, env);
  const scene = builder.build(theme);
  for (const page of scene.pages) {
    const reference = referenceMeta[page.id];
    if (reference) reference.citationIds = page.nodes.filter((n) => builder.nodeLocs.get(n.id)?.endsWith(".citation")).map((n) => n.id);
  }
  return { scene, meta: { ...sceneMeta(builder), description, referenceMeta, suppressions }, pages, theme, themeCtx };
}
