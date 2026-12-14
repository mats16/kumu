import { realpathSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import type { BuildInput } from "./deck.ts";

export interface PagePick {
  only: Set<string>;
  selected: { page: number; spotlightOf?: number }[];
}

export function assertPageRange(numbers: readonly number[] | undefined, count: number): void {
  const over = numbers?.filter((n) => n > count);
  if (over?.length) throw new KumuError(`--pages ${over.join(",")}: the deck has ${count} page${count === 1 ? "" : "s"}. Use page numbers from 1 to ${count}`);
}

/** 元のページの編集は、それを覆う spotlight にも反映する。明示した番号だけを起点にする。 */
export function pickPages(numbers: readonly number[], deck: BuildInput): PagePick {
  assertPageRange(numbers, deck.slides.length);
  const requested = new Set(numbers);
  const names = new Map(Object.entries(deck.pageNames).map(([name, sid]) => [sid, name]));
  const paths = new Map<string, string>();
  const actual = (file: string): string => {
    if (!paths.has(file)) {
      try { paths.set(file, realpathSync.native(file)); } catch {
        throw new KumuError(`${file}: cannot resolve the file. Check that it exists and is readable, then rebuild`);
      }
    }
    return paths.get(file)!;
  };
  // symlink や .. を含む別名が同じ実体を指す場合は、先に並ぶページを元として表示する。
  const bySource = new Map<string, number>();
  if (deck.pageBases && Object.keys(deck.pageBases).length) {
    deck.slides.forEach((sid, i) => {
      const file = deck.pageFiles?.[sid];
      if (!file || !requested.has(i + 1)) return;
      const path = actual(file);
      if (!bySource.has(path)) bySource.set(path, i + 1);
    });
  }
  const only = new Set<string>(), selected: PagePick["selected"] = [];
  deck.slides.forEach((sid, i) => {
    const page = i + 1;
    if (requested.has(page)) {
      selected.push({ page });
    } else {
      const base = deck.pageBases?.[sid];
      if (!base || !bySource.size) return;
      const spotlightOf = bySource.get(actual(base));
      if (spotlightOf === undefined) return;
      selected.push({ page, spotlightOf });
    }
    const name = names.get(sid);
    // shortcut: 選ばないページを前のスライドと突き合わせる印がページの名前（ファイル名）なので、名前のないページは選べない. pages にインラインのページを書けるようにするときに、ページに ID を持たせる
    if (name === undefined) throw new KumuError(`p${page} has no page file and cannot be selected with --pages. Rebuild without --pages`);
    only.add(name);
  });
  return { only, selected };
}
