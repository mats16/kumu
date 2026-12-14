import { validateSuppressions, type Suppression } from "@kumu/core/suppress";
import { SLIDES_RULES } from "../lint-rules.ts";
import { loadReferences, type ReferenceContext } from "./references.ts";
import { pathBasename as basename, FileInputError, type VirtualFS } from "@kumu/core/fs";
import { KumuError } from "@kumu/core/errors";
import { attachOrigins, childOrigin, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { showValue } from "@kumu/core/schema";
import { API_VERSION } from "@kumu/elements/spec/vocabulary";
import { KINDS } from "../layout/constants.ts";
import { JsonError, parseJson } from "@kumu/core/json";
import { checkThemeSelection, DECK_THEME_KEYS, has, isDict, SPEC_EL, type Obj } from "@kumu/elements/spec/schema";
import { SPEC_DECK, SPEC_PAGE, checkSlideSpec } from "./schema.ts";

export type CheckDeckTheme = (deck: Obj, base: string, origin: SourceOrigin | undefined) => void;
export type DeckSuppressScope = { readonly outer: boolean; readonly loc: string; readonly origin?: SourceOrigin; readonly items: Suppression[] };

/** spotlight のページで強調する部品の id と、それを書いた場所 */
export type Spot = { focus: string[]; separate: boolean; margin: number; text?: string; fontSize: number; loc: string; source: { json: Obj; file?: string }; origin?: SourceOrigin; suppress?: Suppression[]; baseSuppress?: { items: Suppression[]; loc: string; origin?: SourceOrigin } };

export type PageSource = {
  page: Obj;
  baseDir: string;
  loc: string;
  name: string | null;
  file?: string;
  spot?: Spot;
  element: boolean;
  references?: ReferenceContext;
  suppressScopes: DeckSuppressScope[];
};

const SPOT_PAD = 0.3, SPOT_TEXT_PT = 24;
const stem = (p: string): string => {
  const n = basename(p), i = n.lastIndexOf(".");
  return i > 0 && i < n.length - 1 ? n.slice(0, i) : n;
};

/** 読めないファイルの理由。 */
function osError(e: NodeJS.ErrnoException, path: string): string {
  const why: Record<string, string> = { ENOENT: "file not found", EACCES: "permission denied", EISDIR: "expected a file, found a directory" };
  return e.code && why[e.code] ? `${why[e.code]}: ${path}` : e.message;
}

type Scope = {
  base: string;
  where?: string;
  sourceFile?: string;
  references?: ReferenceContext;
  suppressScopes: DeckSuppressScope[];
  wholeDeck: boolean;
};

/** 元の JSON と参照先だけを解く。pages と refs-dump も同じ順で読み、composer は実行しない。 */
export function readPageSources(src: unknown, fs: VirtualFS, checkTheme: CheckDeckTheme | "skip" | "validate" = "validate") {
  const readFiles: string[] = [], referenceScopes: ReferenceContext[] = [], allSuppressScopes: DeckSuppressScope[] = [];
  const opening = new Set<string>();
  function* visit(src: unknown, context: Scope): Generator<PageSource> {
    const { base, sourceFile, references, suppressScopes, wholeDeck } = context;
    const file = sourceFile !== undefined;
    const where = context.where || (typeof src === "string" ? src : "spec");
    if (typeof src === "string") {
      const path = fs.isAbsolute(src) ? src : fs.join(base, src);
      const input = fs.textSource(path);
      let text: string;
      try {
        text = input.read();
      } catch (e) {
        throw new FileInputError(`${where}: cannot read file (${osError(e as NodeJS.ErrnoException, path)})`, sourceFile ?? input.file, where);
      }
      let o: unknown;
      try {
        o = parseJson(text);
      } catch (e) {
        if (e instanceof JsonError) throw new FileInputError(`${where}: cannot read file (${e.message})`, sourceFile ?? input.file, where);
        throw e;
      }
      attachOrigins(o, input.file);
      readFiles.push(path);
      yield* visit(o, { ...context, base: fs.dirname(path), where, sourceFile: input.file });
      return;
    }
    if (Array.isArray(src) && !file) {
      if (!getOrigin(src)) attachOrigins(src);
      for (const [i, p] of src.entries()) {
        yield* visit(p, { ...context, where: typeof p === "string" ? undefined : where + "[" + i + "]", wholeDeck: false });
      }
      return;
    }
    if (!isDict(src)) {
      const message = `${where}: expected {"apiVersion": "${API_VERSION}", "kind": "deck" | "page" | "element", …}`;
      throw file ? new FileInputError(message, sourceFile ?? where, where) : new KumuError(message);
    }
    if (!getOrigin(src)) attachOrigins(src, sourceFile);
    const srcOrigin = getOrigin(src);
    let kind: unknown;
    if (file || has(src, "apiVersion") || has(src, "kind")) {
      const v = src.apiVersion ?? null;
      if (v !== API_VERSION)
        throw new KumuError(`${where}: ` + (v === null ? `Missing apiVersion. Add "apiVersion": "${API_VERSION}" at the top level.`
          : `Unsupported apiVersion ${showValue(v)}. Expected ${API_VERSION}.`), srcOrigin);
      kind = src.kind ?? null;
      if (!(KINDS as readonly unknown[]).includes(kind)) throw new KumuError(`${where}: unknown kind ${showValue(kind)}. Choose one of ${KINDS.join(", ")}.`, srcOrigin);
    } else kind = has(src, "pages") ? "deck" : has(SPEC_EL, src.type) ? "element" : "page";
    const body: Obj = Object.fromEntries(Object.entries(src).filter(([k]) => k !== "apiVersion" && k !== "kind" && k !== "$schema"));
    if (srcOrigin) setOrigin(body, srcOrigin);
    if (kind === "page" && body.type === "spotlight") { // 元のページを展開前のまま保持し、章を確定してから展開する
      const at = `${where} (spotlight)`;
      checkSlideSpec(body, SPEC_PAGE.spotlight!, at, null, srcOrigin);
      const self = sourceFile ?? where; // 読んだファイルの絶対パス（dict で渡したページは場所）
      if (opening.has(self)) throw new KumuError(`${at}.base: ${body.base} leads back to this page. Specify the original page before the overlay.`, srcOrigin ? childOrigin(srcOrigin, "base") : undefined);
      opening.add(self);
      let got: PageSource[];
      try { got = [...visit(body.base, { base, references, suppressScopes, wholeDeck: false })]; }
      finally { opening.delete(self); }
      if (got.length === 1 && got[0]!.spot) throw new KumuError(`${at}.base: ${body.base} is another spotlight page. Specify the original page before the overlay.`, srcOrigin ? childOrigin(srcOrigin, "base") : undefined);
      if (got.length !== 1 || got[0]!.loc !== body.base) throw new KumuError(`${at}.base: ${body.base} is a deck. Specify a single page file.`, srcOrigin ? childOrigin(srcOrigin, "base") : undefined);
      const original = got[0]!, { page: p, loc: w } = original;
      const { speakerNotes: _, authorNotes: __, suppress: baseRawSuppress, ...page } = p; // ノートは元のページのものを引き継がない。suppress は元ページの参照として引き継ぐ
      const pOrigin = getOrigin(p);
      const baseSuppress = baseRawSuppress !== undefined ? { items: validateSuppressions(baseRawSuppress, SLIDES_RULES, `${w}.suppress`, pOrigin ? childOrigin(pOrigin, "suppress") : undefined), loc: w, origin: pOrigin } : undefined;
      const ownSuppress = has(body, "suppress") ? validateSuppressions(body.suppress, SLIDES_RULES, `${where}.suppress`, srcOrigin ? childOrigin(srcOrigin, "suppress") : undefined) : undefined;
      const merged = { ...page, ...(has(body, "speakerNotes") ? { speakerNotes: body.speakerNotes } : {}) };
      if (pOrigin) setOrigin(merged, pOrigin);
      yield {
        ...original, page: merged, name: file ? stem(where) : null,
        spot: {
          focus: body.focus as string[], separate: body.separate === true, margin: body.margin ?? SPOT_PAD,
          text: body.text, fontSize: body.fontSize ?? SPOT_TEXT_PT, loc: at, source: { json: src, file: sourceFile },
          origin: srcOrigin, suppress: ownSuppress, baseSuppress,
        },
      };
      return;
    }
    if (kind === "deck") {
      checkThemeSelection(body, `${where} (deck)`, srcOrigin);
      // コンパイル時のテーマは呼び出し元が解く。内側の読めないテーマは警告だけにする。
      const checked = checkTheme !== "validate" ? Object.fromEntries(Object.entries(body).filter(([k]) => !(DECK_THEME_KEYS as readonly string[]).includes(k))) : body;
      checkSlideSpec(checked, SPEC_DECK, `${where} (deck)`, null, srcOrigin);
      if (typeof checkTheme === "function") checkTheme(body, base, srcOrigin);
      const scope = loadReferences(body, base, fs, readFiles, references);
      referenceScopes.push(scope);
      const deckSupScope: DeckSuppressScope | null = has(body, "suppress")
        ? { outer: wholeDeck, loc: where, origin: srcOrigin, items: validateSuppressions(body.suppress, SLIDES_RULES, `${where} (deck).suppress`, srcOrigin ? childOrigin(srcOrigin, "suppress") : undefined) }
        : null;
      if (deckSupScope) allSuppressScopes.push(deckSupScope);
      const nextSupScopes = deckSupScope ? [...suppressScopes, deckSupScope] : suppressScopes;
      for (const p of body.pages as string[]) {
        yield* visit(p, { base, where: p, references: scope, suppressScopes: nextSupScopes, wholeDeck: false });
      }
    } else if (kind === "theme")
      throw new KumuError(`${where}: remove the theme file from the page list. Set theme_file in deck.json or choose a theme by name from --theme-dir.`, srcOrigin);
    else if (kind === "element") {
      const wrapped = { type: "blank", body: [body] };
      if (srcOrigin) setOrigin(wrapped, srcOrigin);
      yield { page: wrapped, baseDir: base, loc: where, name: null, file: sourceFile, element: true, references, suppressScopes }; // 要素 1 つだけのファイルは、型のないページに置く
    } else yield { page: body, baseDir: base, loc: where, name: file ? stem(where) : null, file: sourceFile, element: false, references, suppressScopes };
  }

  const pages = [...visit(src, { base: fs.cwd(), suppressScopes: [], wholeDeck: true })];
  return { pages, readFiles, referenceScopes, allSuppressScopes };
}
