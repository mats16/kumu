import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { inputFile, overlayFs, readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { fontsCacheDir } from "@kumu/core/home";
import { SLIDES, type GoogleClient } from "@kumu/google";
import { readPageSources } from "@kumu/slides-core/spec/read-pages";
import { build } from "@kumu/slides-google/google/build";
import { createDeck } from "@kumu/slides-google/google/create";
import { checkIcons } from "@kumu/slides-google/google/icons";
import { previewBuild, PLAN_FIELDS, DECK_FIELDS } from "@kumu/slides-google/google/plan";
import { loadDeckWithFonts } from "@kumu/slides-google/prepare-deck";
import type { BuiltDeck } from "@kumu/slides-google/presentation/deck";
import { assertPageRange, pickPages, type PagePick } from "@kumu/slides-google/presentation/page-selection";
import { oldTarget, refuseNew, remoteOf, requireRemoteFileId, writeRemoteFileId } from "./remote.ts";
import { need } from "./commands.ts";
import { pages, slideLoadOptions, targetThemeOptions, type SlideArgs } from "./slide-options.ts";
import { relativePageFile } from "./slide-pages.ts";

/** 書き出し先、テーマ、ページの並びには同じ版の deck.json を使う。 */
function readDeckManifest(file: string, cmd: string) {
  const disk = nodeFs();
  const fs = overlayFs(disk, { [file]: inputFile(file, () => disk.readText(file)) });
  const data = readJson(file, fs);
  if (data?.kind !== "deck") throw new KumuError(`${cmd} は deck.json（kind: deck）を受ける（組むデッキの ID を remote に持つため）。ページのファイルなら、deck.json の pages に並べてそれを渡す: ${file}`);
  if (data.description !== undefined && typeof data.description !== "string") throw new KumuError(`${file}.description: 文字列で書く`, { file, pointer: "/description" });
  return { fs, data };
}

async function newSlides(a: SlideArgs, client: GoogleClient, iconsCacheFile?: string) {
  need(a, 4);
  const folder = a.pos[1]!, name = a.pos[2]!, file = resolve(a.pos[3]!);
  if (!/\.json$/i.test(file)) throw new KumuError(`new の入力は .json のファイルにする: ${file}`);
  if (!/^\d{8}_/.test(name)) throw new KumuError("Drive 上の名前は YYYYMMDD_ で始める: " + name);
  const { fs, data } = readDeckManifest(file, "new");
  refuseNew(file, data, `kumu apply ${file}`);
  const { loaded } = await loadDeckWithFonts(file, { ...slideLoadOptions(a), fs }, fontsCacheDir());
  const checkedIcons = await checkIcons(Object.values(loaded.deck.icons).flatMap((names) => [...names]), undefined, client, iconsCacheFile);
  const made = await createDeck(folder, name, loaded, { checkedIcons, client, iconsCacheFile });
  writeRemoteFileId(file, made.presentationId);
  return made;
}

// 並べ替えで番号が変わるので、実際に組んだファイルと題を出す。
function selectedPages(file: string, deck: BuiltDeck, pick: PagePick) {
  const relativeFile = relativePageFile(file);
  return pick.selected.map(({ page, spotlightOf }) => {
    const sid = deck.slides[page - 1]!, title = deck.resolved[page - 1]!.title;
    return { page, file: relativeFile(deck.pageFiles[sid]!), title: typeof title === "string" ? title : null, spotlightOf };
  });
}

export async function publishSlides(cmd: "new" | "plan" | "apply", a: SlideArgs, client: GoogleClient, iconsCacheFile?: string) {
  if (cmd === "new") return newSlides(a, client, iconsCacheFile);
  need(a, 2);
  const arg = a.pos[1]!, file = resolve(arg);
  if (!/\.json$/i.test(arg)) throw oldTarget(arg, a.pos.find((x) => /\.json$/i.test(x)) ?? "deck.json", `kumu ${cmd}`);
  if (a.pos.length > 2) throw new KumuError(`${cmd} が受ける位置引数は deck.json だけ（${a.pos.slice(2).join(" ")}）。組むページは --pages <番号>,… で選ぶ（番号は kumu pages ${arg}）`);
  const initial = readDeckManifest(file, cmd);
  const pid = requireRemoteFileId(file, initial.data, "デッキ", `kumu new <Drive のフォルダ> <YYYYMMDD_名前> ${file}`);
  const requested = pages(a);
  if (requested) assertPageRange(requested, readPageSources(file, initial.fs, "skip").pages.length);

  const fields = cmd === "apply" ? PLAN_FIELDS : `slides(objectId),${DECK_FIELDS}`;
  const remote = await client.request("GET", `${SLIDES}/${pid}?fields=title,${fields}`);
  const current = readDeckManifest(file, cmd);
  if (remoteOf(file, current.data)?.google?.fileId !== pid) {
    throw new KumuError(`${file} の remote.google.fileId が Google の応答待ちに変わった。書き出し先を確認して kumu ${cmd} ${file} をやり直す`, { file, pointer: "/remote/google/fileId" });
  }
  const { options, localTheme } = targetThemeOptions(a, remote, file, current.data);
  const { loaded: { deck } } = await loadDeckWithFonts(file, { ...options, fs: current.fs }, fontsCacheDir());
  client.clock.lap("要求を作る");
  const pick = requested ? pickPages(requested, deck) : null;
  const extra = pick ? { selected: selectedPages(file, deck, pick) } : {};
  const only = pick?.only ?? null;
  const result = cmd === "plan"
    ? await previewBuild(pid, deck, localTheme, only, remote, { client, iconsCacheFile })
    : await build(pid, deck, { force: a.bools.has("--force"), theme: localTheme, only, p: remote, client, iconsCacheFile });
  return { title: remote.title, url: `https://docs.google.com/presentation/d/${pid}/edit`, ...result, ...extra };
}
