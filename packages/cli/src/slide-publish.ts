import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { inputFile, overlayFs, readJson, type VirtualFS } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { fontsCacheDir } from "@kumu/core/home";
import { SLIDES, type GoogleClient } from "@kumu/google";
import { themeFrom } from "@kumu/slides-core/theme";
import { readPageSources } from "@kumu/slides-core/spec/read-pages";
import { build } from "@kumu/slides-google/google/build";
import { createDeck } from "@kumu/slides-google/google/create";
import { checkIcons } from "@kumu/slides-google/google/icons";
import { previewBuild, PLAN_FIELDS, DECK_FIELDS } from "@kumu/slides-google/google/plan";
import { encodeWithFonts, loadDeckWithFonts, type PreparedDeck } from "@kumu/slides-google/prepare-deck";
import type { BuiltDeck, Theme } from "@kumu/slides-google/presentation/deck";
import { assertPageRange, pickPages, type PagePick } from "@kumu/slides-google/presentation/page-selection";
import { oldTarget, refuseNew, remoteOf, requireRemoteFileId, writeRemoteFileId } from "./remote.ts";
import { need } from "./commands.ts";
import { pages, slideLoadOptions, targetThemeOptions, type SlideArgs } from "./slide-options.ts";
import { relativePageFile } from "./slide-pages.ts";

/** 書き出し先、テーマ、ページの並びには同じ版の deck.json を使う。 */
function readDeckManifest(file: string, cmd: string, snapshot?: VirtualFS) {
  const disk = nodeFs();
  const fs = snapshot ?? overlayFs(disk, { [file]: inputFile(file, () => disk.readText(file)) });
  const data = readJson(file, fs);
  if (data?.kind !== "deck") throw new KumuError(`${cmd} は deck.json（kind: deck）を受ける（組むデッキの ID を remote に持つため）。ページのファイルなら、deck.json の pages に並べてそれを渡す: ${file}`);
  if (data.description !== undefined && typeof data.description !== "string") throw new KumuError(`${file}.description: 文字列で書く`, { file, pointer: "/description" });
  return { fs, data };
}

type PublishOptions = {
  client: GoogleClient;
  iconsCacheFile?: string;
} & (
  | { args: SlideArgs; preview?: never }
  | { preview: { input: PreparedDeck; checkSource(): void } }
);

export class PublishImageError extends KumuError {
  readonly file: string;
  constructor(file: string) {
    super(`手元の画像「${file}」を公開用に準備できません。画像の読み取り権限と一時フォルダの空き容量・書き込み権限を確認してください。`);
    this.file = file;
  }
}

// Live で確認した画像を、Google の応答待ちや画像の再送中に差し替えられても同じ内容で送る。
async function withDeck<T>(deck: BuiltDeck, o: PublishOptions, run: (deck: BuiltDeck) => Promise<T>) {
  const { preview } = o;
  if (!preview) return run(deck);
  let dir: string | undefined;
  try {
    const images = deck.images.map((path, i) => {
      try {
        dir ??= fs.mkdtempSync(join(tmpdir(), "kumu-publish-"));
        const copy = join(dir, i + extname(path));
        fs.writeFileSync(copy, preview.input.meta.fs.readBytes(path));
        return copy;
      } catch { throw new PublishImageError(basename(path)); }
    });
    preview.checkSource();
    return await run({ ...deck, images });
  } finally {
    // 片付けの失敗で、作成済みの ID や更新時のエラーを失わない。
    if (dir) {
      try { fs.rmSync(dir, { recursive: true, force: true }); }
      catch { o.client.err(`警告: 公開用の一時画像を削除できなかった。手で削除する: ${dir}`); }
    }
  }
}

export async function createSlides(file: string, folder: string, name: string, o: PublishOptions) {
  const { client, iconsCacheFile } = o;
  if (!/\.json$/i.test(file)) throw new KumuError(`new の入力は .json のファイルにする: ${file}`);
  if (!/^\d{8}_/.test(name)) throw new KumuError("Drive 上の名前は YYYYMMDD_ で始める: " + name);
  const { fs, data } = readDeckManifest(file, "new", o.preview?.input.meta.fs);
  refuseNew(file, data, `kumu apply ${file}`);
  const { loaded } = o.preview ? await encodeWithFonts(o.preview.input, fontsCacheDir())
    : await loadDeckWithFonts(file, { ...slideLoadOptions(o.args), fs }, fontsCacheDir());
  const checkedIcons = await checkIcons(Object.values(loaded.deck.icons).flatMap((names) => [...names]), undefined, client, iconsCacheFile);
  const made = await withDeck(loaded.deck, o, deck => createDeck(folder, name, { ...loaded, deck }, { checkedIcons, client, iconsCacheFile }));
  const link = o.preview && { fs: o.preview.input.meta.fs, checkSource: o.preview.checkSource };
  return { made, linked: writeRemoteFileId(file, made.presentationId, link) };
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
  const options = { args: a, client, iconsCacheFile };
  if (cmd === "new") {
    need(a, 4);
    return (await createSlides(resolve(a.pos[3]!), a.pos[1]!, a.pos[2]!, options)).made;
  }
  need(a, 2);
  const arg = a.pos[1]!, file = resolve(arg);
  if (!/\.json$/i.test(arg)) throw oldTarget(arg, a.pos.find((x) => /\.json$/i.test(x)) ?? "deck.json", `kumu ${cmd}`);
  if (a.pos.length > 2) throw new KumuError(`${cmd} が受ける位置引数は deck.json だけ（${a.pos.slice(2).join(" ")}）。組むページは --pages <番号>,… で選ぶ（番号は kumu pages ${arg}）`);
  const update = { ...options, requested: pages(a) };
  return cmd === "plan" ? (await planSlides(file, update)).plan : applySlides(file, { ...update, force: a.bools.has("--force") });
}

type UpdateOptions = PublishOptions & { requested?: number[] };

// Live は確認した原稿とテーマをそのまま使う。CLI はテーマの指定がなければ保存先から引き継ぐ。
async function updateDeck(file: string, o: UpdateOptions, current: ReturnType<typeof readDeckManifest>, remote: Record<string, any>) {
  if (o.preview) {
    const { input } = o.preview;
    const { loaded } = await encodeWithFonts(input, fontsCacheDir());
    return { deck: loaded.deck, localTheme: [input.theme, themeFrom(input.pages)] as Theme };
  }
  const { options, localTheme } = targetThemeOptions(o.args, remote, file, current.data);
  const { loaded } = await loadDeckWithFonts(file, { ...options, fs: current.fs }, fontsCacheDir());
  return { deck: loaded.deck, localTheme };
}

async function prepareUpdate(cmd: "plan" | "apply", file: string, o: UpdateOptions) {
  const { client, requested } = o;
  const initial = readDeckManifest(file, cmd, o.preview?.input.meta.fs);
  const pid = requireRemoteFileId(file, initial.data, "デッキ", `kumu new <Drive のフォルダ> <YYYYMMDD_名前> ${file}`);
  if (requested) assertPageRange(requested, readPageSources(file, initial.fs, "skip").pages.length);

  const fields = cmd === "apply" ? PLAN_FIELDS : `revisionId,slides(objectId),${DECK_FIELDS}`;
  const remote = await client.request("GET", `${SLIDES}/${pid}?fields=title,${fields}`);
  const current = o.preview ? initial : readDeckManifest(file, cmd);
  if (remoteOf(file, current.data)?.google?.fileId !== pid) {
    throw new KumuError(`${file} の remote.google.fileId が Google の応答待ちに変わった。書き出し先を確認して kumu ${cmd} ${file} をやり直す`, { file, pointer: "/remote/google/fileId" });
  }
  const { deck, localTheme } = await updateDeck(file, o, current, remote);
  client.clock.lap("要求を作る");
  const pick = requested ? pickPages(requested, deck) : null;
  const extra = pick ? { selected: selectedPages(file, deck, pick) } : {};
  const only = pick?.only ?? null;
  const target = { title: remote.title as string, url: `https://docs.google.com/presentation/d/${pid}/edit` };
  return { target, pid, deck, localTheme, only, remote, extra };
}

export async function planSlides(file: string, o: UpdateOptions) {
  const { target, pid, deck, localTheme, only, remote, extra } = await prepareUpdate("plan", file, o);
  const changes = await withDeck(deck, o, d => previewBuild(pid, d, localTheme, only, remote, {
    client: o.client, iconsCacheFile: o.iconsCacheFile, syncDefaultPageNumber: !!o.preview,
  }));
  return { googleRevision: remote.revisionId as string | undefined, plan: { ...target, ...changes, ...extra } };
}

export async function applySlides(file: string, o: UpdateOptions & { force?: boolean; checkRevision?: (revision: string) => void }) {
  const { target, pid, deck, localTheme, only, remote, extra } = await prepareUpdate("apply", file, o);
  o.checkRevision?.(remote.revisionId);
  const result = await withDeck(deck, o, d => build(pid, d, { force: o.force, theme: localTheme, only, p: remote,
    checkRevision: o.checkRevision, syncDefaultPageNumber: !!o.preview, client: o.client, iconsCacheFile: o.iconsCacheFile }));
  return { ...target, ...result, ...extra };
}
