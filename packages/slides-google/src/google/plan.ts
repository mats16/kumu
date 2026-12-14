import { KumuError } from "@kumu/core/errors";
import { guard, SLIDES, type GoogleClient } from "@kumu/google";
import { composerChange, lastComposer, readAtRevision, STAMP, revision } from "./revision.ts";
import { PAGE_KEY, pageKey, indexPageRequests, PAGE_HASH } from "../presentation/page-identity.ts";
import { notesOf } from "../presentation/notes.ts";
import { deckFont } from "@kumu/slides-core/theme";
import { numberReqs, resolveBuild } from "../presentation/theme.ts";
import type { BuildInput, Req, Theme } from "../presentation/deck.ts";
import { checkIcons } from "./icons.ts";

export const DECK_FIELDS = "masters(objectId,pageProperties,pageElements(objectId,description,shape,transform,size)),"
  + "layouts(objectId,layoutProperties,pageElements(objectId,description,shape(placeholder),transform,size))"; // テーマを読む・当てるのに要るもの（themeFrom・themeReqs）と、ページ番号の枠の位置（numberReqs）

export const PLAN_FIELDS = "revisionId,slides(objectId,slideProperties(notesPage(notesProperties,pageElements(objectId,shape(text)))),"
  + `pageElements(objectId,image(contentUrl,sourceUrl),elementGroup(children(objectId,image(contentUrl,sourceUrl))))),${DECK_FIELDS}`; // テーマ・差分・前のノート・前に組んだ画像を 1 回の GET で読む

export interface Plan {
  p: any;
  themed: string[];
  /** ページ番号の枠を置き直す要求（テーマの footer.pageNumber と、デッキの枠の位置が違うもの） */
  numbered: Req[];
  font: string;
  ids: Record<string, string>;
  keep: Record<string, string>;
  frozen: Set<string>;
  body: string;
  old: Req[];
  moves: Req[];
  rebuilt: number[];
}

export interface PlanOptions {
  force?: boolean;
  theme?: Theme | null;
  syncDefaultPageNumber?: boolean;
  only?: Set<string> | null;
  p?: any;
  checkedIcons?: ReadonlySet<string>; // 同じ実行の複製前に確かめた名前（回線の失敗も含む）
  iconsCacheFile?: string;
  client: GoogleClient;
}

/** [slides-component-016] build が送るもの（まだ送らない。plan はこれを出すだけ）。変わったページだけを作り直す。ページの ID の末尾に中身のハッシュ（indexPageRequests）を付け、
 * デッキに同じハッシュのページがあれば残して並べ替えるだけにする。ハッシュのないページ（前のバージョンの build で組んだもの、画面で足したもの）は消して作り直す。
 * force なら、全ページを作り直す。theme があれば、マスターとの違い（themeDiff）を出し、書いたあとの書体で組む。
 * only（ページの名前の集合）を渡すと、ほかのページは前に組んだスライドを残す（中身が変わっていても。そのページへのリンクを作り直すときと、前に組んでいないときは作る）。
 * p は pid を PLAN_FIELDS で読んだもの（読んでいれば、読み直さない）。 */
export async function buildPlan(pid: string, deck: BuildInput, o: PlanOptions): Promise<Plan> {
  const { force = false, theme = null, only = null } = o;
  const client = o.client;
  let p = o.p;
  if (p == null) {
    p = await client.request("GET", `${SLIDES}/${pid}?fields=${PLAN_FIELDS}`);
    client.clock.lap("GET");
  }
  const { themed, q, reqs } = resolveBuild(deck, p, theme);
  const numbered = theme ? numberReqs(theme[1], p, o.syncDefaultPageNumber) : [];
  const { owners: owner, hashes: digest, links } = indexPageRequests(deck, reqs);
  const olds: string[] = (p.slides ?? []).map((s: any) => s.objectId);
  const have: Record<string, string[]> = {}, keep: Record<string, string> = {};
  const haveOf = (h: string) => have[h] ?? [];
  if (!force) for (const x of olds) { const m = PAGE_HASH.exec(x); if (m) (have[m[1]!] ??= []).push(x); }
  const newN: Record<string, number> = {};
  for (const h of Object.values(digest)) newN[h] = (newN[h] ?? 0) + 1;
  const twins = new Set(Object.keys(newN).filter((h) => newN[h]! > 1 || haveOf(h).length > 1)); // 中身の同じページ（今のデッキか、前に組んだデッキに 2 枚以上）
  const names: Record<string, string> = {};
  for (const [n, sid] of Object.entries(deck.pageNames)) names[sid] = n;
  const key = (x: string) => PAGE_KEY.exec(x)?.[1] ?? null;
  const byKey: Record<string, string> = {}, claimed = new Set<string>(), frozen = new Set<string>();
  for (const x of olds) { const k = key(x); if (k) byKey[k] = x; }
  if (only !== null) { // 選んでいないページは、先に前に組んだ同じページ（ファイル名の印）を取る（同じ中身のほかのページに、ハッシュで取られないように）
    for (const s of deck.slides) {
      const x = s in names && !only.has(names[s]!) ? byKey[pageKey(names[s]!)] : undefined;
      if (x) {
        keep[s] = x;
        claimed.add(x);
        const h = PAGE_HASH.exec(x)![1]!;
        if (h !== digest[s]) frozen.add(s);
      }
    }
  }
  // 中身のハッシュが同じ前のページを残す。同じファイル名の印のものを、先に全ページで選ぶ（同じ中身のページが 2 枚以上あっても、どれも元のページに戻す）
  for (const byName of [true, false]) {
    for (const s of deck.slides) {
      if (s in keep) continue;
      const cands = haveOf(digest[s]!).filter((x) => !claimed.has(x));
      if (!cands.length) continue;
      const x = cands.find((c) => s in names && key(c) === pageKey(names[s]!)) ?? (byName ? null : cands[0]!);
      if (x) {
        keep[s] = x;
        claimed.add(x);
      }
    }
  }
  const chose = (s: string) => only === null || (s in names && only.has(names[s]!));
  // 中身の同じページのどれへのリンクかはハッシュで分からないので、リンク元を作り直す。JSON のページは、印で元のページに戻り、リンクのハッシュにも印が入るので要らない
  const told = (s: string, t: string) => t in names && PAGE_HASH.exec(keep[s]!)![1] === digest[s];
  for (const s of Object.keys(keep).filter((s) => chose(s) && [...(links[s] ?? [])].some((t) => twins.has(digest[t]!) && !told(s, t)))) delete keep[s];
  // 前のまま残すページは、前の中身のリンク（デッキから読む）で見る。今の中身のリンク（links）とは違うことがある
  const oldLinks: Record<string, Set<string>> = {};
  if (frozen.size) {
    for (const sl of (await client.request("GET", `${SLIDES}/${pid}?fields=slides(objectId,pageElements)`)).slides ?? []) {
      oldLinks[sl.objectId] = new Set([...JSON.stringify(sl).matchAll(/"pageObjectId":"([^"]+)"/g)].map((m) => m[1]!));
    }
  }
  const gone = (s: string) => {
    if (frozen.has(s)) {
      const kept = new Set(Object.values(keep));
      return [...(oldLinks[keep[s]!] ?? [])].some((t) => !kept.has(t));
    }
    return [...(links[s] ?? [])].some((t) => !(t in keep));
  };
  for (let lost; (lost = Object.keys(keep).filter(gone)).length;) for (const s of lost) delete keep[s]; // 作り直すページ・消すページへのリンクは、リンク元も作り直す
  const ids: Record<string, string> = {};
  for (const s of deck.slides) ids[s] = keep[s] ?? `${s}${s in names ? "k" + pageKey(names[s]!) : ""}h${digest[s]}`;
  let body = JSON.stringify(reqs.filter((_, i) => !(owner[i]! in keep)));
  body = body.replace(new RegExp(`"(${deck.run}_\\d+)(_n)?"`, "g"), (_, a: string, n?: string) => `"${ids[a] ?? a}${n ?? ""}"`);
  // 新しいページを先に作ってから、前のページを消す。ページが 0 枚になると、使われていないマスターごと消える
  const keptIds = new Set(Object.values(keep));
  const old = olds.filter((x) => !keptIds.has(x)).map((x) => ({ deleteObject: { objectId: x } }));
  const made = reqs.filter((r) => "createSlide" in r && !(r.createSlide.objectId in keep)).map((r) => ids[r.createSlide.objectId]!); // 作った順に末尾へ足される
  const cur = [...olds.filter((x) => keptIds.has(x)), ...made], moves: Req[] = [];
  deck.slides.forEach((s, k) => { // 前から 1 枚ずつ置く（まとめて動かすと、元の順のまま動く）
    const x = ids[s]!;
    if (cur[k] !== x) {
      moves.push({ updateSlidesPosition: { slideObjectIds: [x], insertionIndex: k } });
      cur.splice(cur.indexOf(x), 1);
      cur.splice(k, 0, x);
    }
  });
  await checkIcons(deck.slides.filter((s) => !(s in keep)).flatMap((s) => [...(deck.icons?.[s] ?? [])]), o.checkedIcons, client, o.iconsCacheFile);
  client.clock.lap("compute changes");
  return { p, themed, numbered, font: deckFont(q), ids, keep, frozen: new Set([...frozen].filter((s) => s in keep)), body, old, moves,
    rebuilt: deck.slides.flatMap((s, i) => (s in keep ? [] : [i + 1])) };
}

export const GUARD_SRC = "page file (deck.json)";

export const NOTES_FIELDS = "slides(objectId,slideProperties(notesPage(notesProperties,pageElements(objectId,shape(text)))))";

/** ページの数が同じなら、全部を組んだときに build がノートを書き換えるページの番号（ノートのないページは空のノート）。ページの数が違えば null。 */
export async function notesChanged(pid: string, deck: BuildInput, client: GoogleClient, expected?: string): Promise<number[] | null> {
  const p = await readAtRevision(pid, client, expected, NOTES_FIELDS);
  if ((p.slides ?? []).length !== deck.slides.length) return null;
  const before = notesOf(p.slides);
  return deck.slides.flatMap((s, k) => ((deck.notes[s] || "").replace(/\n+$/, "") !== before[String(k + 1)] ? [k + 1] : []));
}

/** [slides-component-023] plan: apply が送るもの（buildPlan）と、画面での修正・コメント（あれば apply は止まる）。Google には書かない。
 * rebuild は作り直す・作るページ、frozen は中身が変わったが選んでいないので前のまま残すページ（番号はデッキの何枚目）。戻りは CLI が標準出力に書く JSON の中身。 */
export async function previewBuild(
  pid: string,
  deck: BuildInput,
  theme: Theme | null,
  only: Set<string> | null,
  p: any,
  o: Pick<PlanOptions, "client" | "iconsCacheFile" | "syncDefaultPageNumber"> & { ignoredCommentIds?: ReadonlySet<string> },
) {
  const client = o.client;
  const [screen, last] = await Promise.all([guard(pid, () => revision(pid, client), STAMP, GUARD_SRC, { stop: false, ignoredCommentIds: o.ignoredCommentIds, client }).then((s) => s ?? []), lastComposer(pid, client)]);
  const want = deck.composer ?? "default";
  const force = composerChange(last, want, { force: true, only: false });
  if (force && only !== null) {
    try { composerChange(last, want, { force: true, only: true }); }
    catch (e) { if (e instanceof KumuError) screen.push(e.message); else throw e; }
  }
  const x = await buildPlan(pid, deck, { force, theme, only: force ? null : only, p, client, iconsCacheFile: o.iconsCacheFile, syncDefaultPageNumber: o.syncDefaultPageNumber });
  return { presentationId: pid, ...(deck.description === undefined ? {} : { description: deck.description }),
    ...(last === want ? {} : { composer: { from: last, to: want } }), theme: [...x.themed, ...(x.numbered.length ? ["page number position"] : [])], rebuild: x.rebuilt, frozen: deck.slides.flatMap((s, k) => (x.frozen.has(s) ? [k + 1] : [])),
    kept: Object.keys(x.keep).length - x.frozen.size, remove: x.old.length, moves: x.moves.length, notes: await notesChanged(pid, deck, client, x.p.revisionId), screen };
}
