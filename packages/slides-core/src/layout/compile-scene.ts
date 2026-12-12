// デッキの JSON を SceneDeck<"estimated"> へ組む（テーマを解き、spec を解いて SceneBuilder に置く）。
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, cloneWithOrigins, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import type { SceneDeck } from "@kumu/core/scene";
import { composerCardShape, resolveComposer, type Composer } from "../composer.ts";
import { deepEqual, memoryFs, overlayFs, readJson, type VirtualFS } from "@kumu/core/fs";
import { prepareSpec } from "../spec/files.ts";
import { createSpecEnv } from "../spec/page.ts";
import { deckContext, resolveDeckTheme, themeSelection, type Pages, type ThemeContext } from "../theme.ts";
import { DECK_THEME_KEYS, isDict } from "../spec/schema.ts";
import { SceneBuilder, sceneMeta, type SceneMeta } from "./scene-builder.ts";

export type LoadOptions = {
  /** 著作権表示（全ページの左下）。テーマの copyright があればそれが勝つ */
  copyright: string;
  /** 表紙の左下の社名（"" なら置かない） */
  company?: string;
  /** ワークスペースのテーマの探索フォルダ（先頭優先、組み込みより勝つ。fs.cwd() 基準） */
  themeDirs?: string[];
  /** asset("gcp/bigquery.png") を探すフォルダ（先にあるものが勝つ） */
  assetsDirs?: string[];
  /** インラインのテーマ（themeName・themeFile と同時に渡せない） */
  theme?: Record<string, unknown>;
  /** テーマ名（theme・themeFile と同時に渡せない） */
  themeName?: string;
  /** テーマファイルのパス（theme・themeName と同時に渡せない） */
  themeFile?: string;
  /** ID の先頭（既定は Google エンコード時に自動発行） */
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
  const optionKeys = (["theme", "themeName", "themeFile"] as const).filter((k) => o[k] !== undefined);
  if (optionKeys.length > 1) throw new KumuError("LoadOptions.theme・themeName・themeFile は同時に渡せない。直書き・名前・ファイルのどれか 1 つを選ぶ");
  const inputTheme = optionKeys.length ? {
    ...(o.theme !== undefined ? { theme: o.theme } : {}),
    ...(o.themeName !== undefined ? { theme_name: o.themeName } : {}),
    ...(o.themeFile !== undefined ? { theme_file: o.themeFile } : {}),
  } : outerDeck ? themeSelection(data) : {};
  const [theme, , pages, themeCtx, resolved] = deckContext(inputTheme, {
    themeDirs: o.themeDirs,
    deckFile: file ?? undefined,
    deckOrigin: outerDeck ? getOrigin(data) : undefined,
    themeFromDeck: o.themeFromDeck,
    copyright: o.copyright,
    company: o.company ?? "",
    fs,
  });
  const composer = resolveComposer(o.composer);
  let badgeShape: ReturnType<typeof composerCardShape> | undefined;
  const env = createSpecEnv({
    badgeShape: () => badgeShape ??= composerCardShape(composer, themeCtx),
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
  const themeWarnings: { message: string; origin?: SourceOrigin }[] = [];
  let outer = outerDeck;
  let description: string | undefined;
  const identity = (path?: string): string | undefined => {
    if (!path) return undefined;
    try { return fs.identity(path).target; } catch { return fs.resolve(path); }
  };
  const table = (t: Record<string, unknown>) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "$file"));
  const make = prepareSpec(file ?? data, composer, env, (deck, base, origin) => {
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
      message = `内側のデッキの ${key} は適用中のテーマ ${resolved.name} と異なるため無視する（テーマは外側の deck.json に書く）`;
    } catch (e) {
      message = `内側のデッキの ${key} が読めないため無視する（${e instanceof Error ? e.message : String(e)}）`;
    }
    themeWarnings.push({ message, origin: at });
  });
  const builder = new SceneBuilder(name, { theme: themeCtx, fs, radius: themeCtx.radius, logWarnings: o.logWarnings });
  builder.composer = composer.name;
  for (const w of themeWarnings) builder.warn(w.message, null, 0, w.origin);
  make(builder);
  const scene = builder.build(theme);
  for (const page of scene.pages) {
    const reference = make.referenceMeta[page.id];
    if (reference) reference.citationIds = page.nodes.filter((n) => builder.nodeLocs.get(n.id)?.endsWith(".citation")).map((n) => n.id);
  }
  return { scene, meta: { ...sceneMeta(builder), description, referenceMeta: make.referenceMeta, suppressions: make.suppressions }, pages, theme, themeCtx };
}
