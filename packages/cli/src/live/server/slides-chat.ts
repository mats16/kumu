import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { deepEqual } from "@kumu/core/fs";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { fontsCacheDir, writeFileAtomic } from "@kumu/core/home";
import { parseJson } from "@kumu/core/json";
import { resolveComposer } from "@kumu/elements/composer";
import { isDict } from "@kumu/elements/spec/schema";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { specBrief } from "@kumu/slides-core/spec/schema";
import { loadDeckWithFonts, prepareDeck, type PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { lintDeck } from "@kumu/slides-google/lint-deck";
import { lintLines } from "../../slide-lint.ts";
import { ConflictError, formatJsonLike, sha256 } from "../../source-file.ts";
import { patchedSourceOptions } from "../../variants/target.ts";
import { liveError } from "./app.ts";
import { checkChatSource } from "./chat.ts";

export type SavedFile = { file: string; previousText: string | null; appliedHash: string };
type Edit = { file: string; before: string | null; after: string | null };

function write({ file, before, after }: Edit) {
  if (after === null) unlinkSync(file);
  else if (before === null) writeFileSync(file, after, { flag: "wx" });
  else writeFileAtomic(file, after);
}

// 複数ファイルの途中で書き込みに失敗したら、先に書いた分を逆順で戻す。
function writeAll(edits: Edit[]) {
  const done: Edit[] = [];
  try {
    for (const edit of edits) {
      write(edit);
      done.push(edit);
    }
  } catch (e) {
    for (const { file, before, after } of done.reverse()) write({ file, before: after, after: before });
    throw e;
  }
}

export function undoFiles(deckFile: string, opts: LoadOptions, files: SavedFile[]) {
  const edits = files.map(({ file, appliedHash, previousText }) => {
    const conflict = liveError(`Cannot undo. ${file} changed since the last edit.`, `${file}: 反映後に外部で変更されたため元に戻せない`, ConflictError);
    let before: string;
    try {
      if (realpathSync.native(file) !== file) throw conflict;
      before = readFileSync(file, "utf8");
    } catch { throw conflict; }
    if (sha256(before) !== appliedHash) throw conflict;
    return { file, before, after: previousText };
  });
  // 外したページが移動したり、追加したページを別の原稿が参照していたりする。
  const patched = patchedSourceOptions(opts.fs ?? nodeFs(), opts, new Map(edits.map((e) => [e.file, e.after])));
  try { prepareDeck(deckFile, { ...patched, logWarnings: false }); }
  catch (e) { throw liveError(`Undo would break the deck. Check the referenced files.\n${(e as Error).message}`, `元に戻すとデッキを組めません。参照先を確認してください。\n${(e as Error).message}`, ConflictError); }
  writeAll(edits.reverse());
}

export function slideChatSource(options: { deckFile: string; loadOpts: LoadOptions; fontsDir?: string; today?: string }, deck: PreparedDeck, selectedFile: string) {
  const { deckFile, loadOpts: opts } = options;
  // 同じ原稿を複数ページや spotlight が共有する場合も、編集先の ID は一つ。パスはモデルに決めさせない。
  const ids = new Map<string, string>();
  const originals = new Map<string, { file: string; raw: string; value: unknown }>();
  const idOf = (path: string) => {
    const file = realpathSync.native(path);
    const known = ids.get(file);
    if (known) return known;
    const id = `s${ids.size + 1}`, raw = readFileSync(file, "utf8");
    originals.set(id, { file, raw, value: parseJson(raw) });
    ids.set(file, id);
    return id;
  };
  const pages = deck.scene.pages.map(({ id }, i) => {
    const file = deck.meta.pageFiles[id], base = deck.meta.pageBases[id];
    if (!file) throw liveError(`Missing source for page ${i + 1}.`, `${i + 1} ページ目の原稿がありません`);
    return { page: i + 1, id: idOf(file), baseId: base ? idOf(base) : undefined };
  });
  const selectedId = ids.get(realpathSync.native(selectedFile));
  if (!selectedId) throw liveError("Select the displayed element again.", "表示中の要素を選び直してください", ConflictError);
  const raw = readFileSync(deckFile, "utf8"), manifest = parseJson(raw);
  // 入れ子デッキを平坦化すると、そのデッキの参照台帳などの適用範囲が失われる。
  const paths: string[] | undefined = isDict(manifest) && manifest.kind === "deck" && manifest.pages.length === pages.length &&
    manifest.pages.every((path: string, i: number) => ids.get(realpathSync.native(isAbsolute(path) ? path : join(dirname(deckFile), path))) === pages[i]!.id)
    ? manifest.pages : undefined;
  const order = paths && pages.map(({ page }) => page);
  return {
    source: { title: deck.scene.title, pages, files: Object.fromEntries([...originals].map(([id, entry]) => [id, entry.value])), order },
    selectedId,
    syntax: `source.pages はページ番号（1始まり）と原稿ID、baseId は spotlight の元原稿です。source.files が ID ごとの原稿です。
selection.page は今見ているページ番号です。「ここ」「このページ」はこのページ、「これ」は selection.id の原稿内で pointer（JSON Pointer）が指す要素を優先します。element は選択中の要素、variant は表示中の案です。対象が指定されたら別のページでも、複数ページや全体でも編集できます。
変更した原稿だけを ID ごとに、変更後の全文で {"files":{"s2":{...}}} の形で返します。共通の ID は全使用箇所に反映されます。
${order ? 'ページ構成を変える場合だけ order に変更後の全順序を指定します。既存は変更前のページ番号、新規は原稿そのものです。例 {"order":[2,1,{"apiVersion":"slides/v1","kind":"page","title":"まとめ"}]}。省いた番号はデッキから外れます。' : 'この入力ではページ構成は固定です。'}
${specBrief(resolveComposer(opts.composer).schemas)}`,
    async prepare(value: unknown) {
      if (!isDict(value) || Object.keys(value).some((k) => k !== "files" && k !== "order") || (value.files !== undefined && !isDict(value.files)))
        throw liveError("Specify slide edits using files and order.", "スライドの変更は files と order で指定してください");
      const edits: (Edit & { after: string })[] = [];
      const files: Record<string, string> = {};
      for (const [id, next] of Object.entries(value.files ?? {})) {
        const src = originals.get(id);
        if (!src) throw liveError(`Source ${id} is missing from this deck.`, `デッキにない原稿です: ${id}`);
        checkChatSource(src.value, next);
        if (!deepEqual(src.value, next)) edits.push({ file: src.file, before: src.raw, after: formatJsonLike(next, src.raw) });
      }
      if (value.order !== undefined && !deepEqual(order, value.order)) {
        if (!paths || !isDict(manifest) || !Array.isArray(value.order) || !value.order.length)
          throw liveError("To reorder pages, use a deck that lists pages directly and keep at least one page.", "ページの構成を変更できません。ページを直接並べたデッキで、1 ページ以上を指定してください");
        const next = value.order.map((item: unknown) => {
          if (typeof item === "number" && Number.isInteger(item) && paths[item - 1]) return paths[item - 1]!;
          checkChatSource({ apiVersion: "slides/v1", kind: "page" }, item);
          const name = `page-${randomBytes(5).toString("hex")}.json`;
          const file = join(realpathSync.native(dirname(deckFile)), name);
          const after = formatJsonLike(item, raw);
          files[join(dirname(deckFile), name)] = after;
          edits.push({ file, before: null, after });
          return name;
        });
        edits.push({ file: realpathSync.native(deckFile), before: raw, after: formatJsonLike({ ...manifest, pages: next }, raw) });
      }
      if (!edits.length) return;
      // 実体のない新規ページだけは仮想ファイルとして ID を割り当てる。
      const patched = patchedSourceOptions(deck.meta.fs, opts, new Map(edits.filter((e) => e.before !== null).map((e) => [e.file, e.after])));
      const { loaded, metrics } = await loadDeckWithFonts(deckFile, { ...patched, files, logWarnings: false }, options.fontsDir ?? fontsCacheDir());
      // code.src としてだけ残った JSON は、ページとして検証されていない。
      const { pageFiles, pageBases } = loaded.deck.meta;
      const used = new Set([realpathSync.native(deckFile), ...[...Object.values(pageFiles), ...Object.values(pageBases)].map(canonicalFile)]);
      if (edits.some((e) => !used.has(e.file))) throw liveError("A page cannot be edited and removed in the same change.", "デッキから外すページは同時に編集できません");
      const { diagnostics } = await lintDeck(loaded, { copyright: opts.copyright, metrics, today: options.today });
      return {
        lint: diagnostics.length ? lintLines(diagnostics) : "",
        apply(): SavedFile[] {
          for (const e of edits) {
            if (e.before !== null && readFileSync(e.file, "utf8") !== e.before)
              throw liveError("The source changed. Wait for the preview to refresh and try again.", "原稿が変更されました。画面の更新を待って送り直してください", ConflictError);
          }
          writeAll(edits);
          return edits.map((e) => ({ file: e.file, previousText: e.before, appliedHash: sha256(e.after) }));
        },
      };
    },
  };
}
