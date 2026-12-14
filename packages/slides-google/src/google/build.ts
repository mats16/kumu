// 変わったページだけを組む build。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { KumuError } from "@kumu/core/errors";
import { ApiError, guard, needBrand, SLIDES, stamp } from "@kumu/google";
import { API_VERSION } from "@kumu/elements/spec/vocabulary";
import { discardImageCarrier, uploadForImageUrls } from "@kumu/google/image-urls";
import { COMPOSER_KEY, composerChange, lastComposer, readAtRevision, STAMP, revision } from "./revision.ts";
import { noteReqs, noteText } from "../presentation/notes.ts";
import { deckParts, themeReqs } from "../presentation/theme.ts";
import { svgToPng } from "@kumu/render/raster";
import type { BuildInput, Req } from "../presentation/deck.ts";
import { warm } from "./icons.ts";
import { buildPlan, NOTES_FIELDS, PLAN_FIELDS, GUARD_SRC, type Plan, type PlanOptions } from "./plan.ts";
import { deckImages, readPlaced, updatePlaced } from "./image-cache.ts";

export interface BuildOptions extends PlanOptions {
  checkRevision?: (revision: string) => void; // 事前に利用者が確認した版との照合
  guarded?: Promise<unknown> | null; // 呼ぶ側が先に始めた guard
  make?: (paths: string[]) => Uint8Array | Promise<Uint8Array>; // 手元の画像の pptx を作る（uploadForImageUrls。テストが差し替える）
  warmGet?: (u: string) => Promise<unknown>;
  ignoredCommentIds?: ReadonlySet<string>; // guard で無視するコメント ID
}

export interface BuildResult {
  presentationId: string;
  url: string;
  slides: number;
  rebuilt: number[];
  frozen: number[];
  removed: number;
  requests: number;
  notes_rewritten: number[];
  warnings: number;
}

const quiet = <T>(x: Promise<T>) => { x.catch(() => undefined); return x; }; // あとで await する Promise が、先に失敗しても未処理にならないように

/** pid のプレゼンのページを、deck のページに置き換える（buildPlan のとおりに送る）。force=false なら、先に guard で画面での修正とコメントを確かめる。
 * theme を渡すと、確かめたあとでマスターをその値にそろえる（先に書くと、自分の書いたリビジョンを画面での修正と取り違える）。
 * guard と最新の snapshot を確かめてから計画する。画像を運ぶのと URL の先読みは並べ、各書き込みの直前には API のリビジョン条件で共同編集を守る。
 * 戻りは CLI が標準出力に書く 1 行の JSON の中身。 */
export async function build(pid: string, deck: BuildInput, o: BuildOptions): Promise<BuildResult> {
  const { force = false, theme = null, only = null } = o;
  const client = o.client;
  needBrand(deck.copyright);
  let carried: Promise<[string[], string]> | null = null;
  const carriers: string[] = [], fresh: number[] = [];
  let reused: number[] = [];
  const guarded = o.guarded ?? (force ? null : quiet(guard(pid, () => revision(pid, client), STAMP, GUARD_SRC, { ignoredCommentIds: o.ignoredCommentIds, client })));
  const composer = deck.composer ?? "default", last = quiet(lastComposer(pid, client));
  let changing = false; // composer を変える組み直し。最初に書く前に、組み替え中の印を残す（途中で止まっても、混ざったデッキを一方の名前で記録しない）
  let expected: string | undefined;
  // Slides のリビジョンは batch の応答だけで進める。読み直した値で共同編集を追認しない。
  const write = async (reqs: Req[]): Promise<void> => {
    if (!reqs.length) return;
    if (changing) {
      await stamp(pid, COMPOSER_KEY, `!${composer}`, client);
      changing = false;
    }
    const r = await client.batch(pid, reqs, force ? undefined : expected).catch(async e => {
      // リビジョン不一致も通常の 400 になる。応答の文言に頼らず確認する。
      if (o.checkRevision && expected && e instanceof ApiError && /^(400|409|412) /.test(e.message)) await readAtRevision(pid, client, expected);
      throw e;
    });
    if (!force) {
      const next = r.writeControl?.requiredRevisionId;
      if (!next) throw new KumuError("Stopped because the written revision could not be retrieved");
      expected = next;
    }
  };
  const record = async (done = false): Promise<void> => {
    const driveRevision = await revision(pid, client);
    if (!force) await readAtRevision(pid, client, expected);
    // Drive を先に読む。照合後に編集されても古い値だけを残し、次の guard が検出する。
    await stamp(pid, STAMP, driveRevision, client, done ? {
      apiVersion: API_VERSION, description: deck.description, extra: { [COMPOSER_KEY]: composer },
    } : undefined);
  };
  let x: Plan, keep: Record<string, string>, old: Req[], send: Req[], used: number[];
  try {
    changing = composerChange(await last, composer, { force, only: only !== null });
    if (guarded) await guarded;
    // 呼ぶ側の snapshot は guard より古い場合がある。通常の書き込みは必ずここで読み直す。
    const p = force ? o.p : await client.request("GET", `${SLIDES}/${pid}?fields=${PLAN_FIELDS}`);
    if (!force) {
      expected = p.revisionId;
      if (!expected) throw new KumuError("Could not retrieve the Slides revision. No changes written");
      o.checkRevision?.(expected);
      await guard(pid, () => revision(pid, client), STAMP, GUARD_SRC, { ignoredCommentIds: o.ignoredCommentIds, client });
    }
    x = await buildPlan(pid, deck, { ...o, force, theme, only, p, client });
    ({ keep, old } = x);
    let body = x.body;
    const { moves } = x;
    if (guarded) client.clock.lap("check for manual edits");
    const urls: Record<number, string> = {}; // 手元の画像の番号 → Slides API が読める URL
    used = [...new Set([...body.matchAll(/"@IMG(\d+)"/g)].map((m) => Number(m[1])))].sort((a, b) => a - b); // 作り直すページの手元の画像だけを運ぶ
    if (used.length) {
      const sha: Record<number, string> = {}, full: Record<number, string> = {};
      for (const i of used) sha[i] = (full[i] = createHash("sha256").update(readFileSync(deck.images[i]!)).digest("hex")).slice(0, 12);
      // fit: cover の画像（枠と同じ比の仮の画像で作り、本物の画像に置き換える）は、本物の画像の中身と仮の画像（枠の比）で ID のハッシュを取る。
      // 使い回す contentUrl は切り抜いたあとの画素かもしれないので、比の違う枠には使わない。本物が URL の画像なら使い回さない（ハッシュを付けない）
      const sent: Req[] = JSON.parse(body);
      const imgNo = (u: unknown): number | undefined => { const m = typeof u === "string" ? /^@IMG(\d+)$/.exec(u) : null; return m ? Number(m[1]) : undefined; };
      const replaced = new Map<string, unknown>(sent.filter((r) => r.replaceImage).map((r) => [r.replaceImage.imageObjectId, r.replaceImage.url]));
      for (const { createImage: c } of sent) {
        const n = imgNo(c?.url);
        if (n === undefined) continue;
        const real = imgNo(replaced.get(c.objectId));
        if (replaced.has(c.objectId) && real === undefined) continue;
        if (real !== undefined) sha[real] = createHash("sha256").update(full[real]! + full[n]!).digest("hex").slice(0, 12);
        body = body.replaceAll(JSON.stringify(c.objectId), JSON.stringify(`${c.objectId}i${sha[real ?? n]}`)); // 画像の ID の末尾に中身のハッシュを付ける（次の build が見つける）
      }
      // shortcut: 仮の画像は置き換えたあとデッキに残らないので、使い回せずに毎回運ぶ。仮の画像を使い回せる URL を持てたら外す
      const have = deckImages(x.p, readPlaced(pid)); // 前に組んだ同じ画像の URL（運ぶのと同じ画素）。運ぶと 1 回 4〜5 秒（Drive が pptx を変換する）
      for (const i of used) if (sha[i]! in have) urls[i] = have[sha[i]!]!;
      reused = Object.keys(urls).map(Number);
      fresh.push(...used.filter((i) => !(i in urls)));
      if (fresh.length) carried = quiet(uploadForImageUrls(fresh.map((i) => deck.images[i]!), { make: o.make, rasterizeSvg: svgToPng, client }));
    }
    const tmpl = body;
    const warmed = quiet(warm(JSON.parse(body), o.warmGet, client)); // 運ぶのと並べる（guard はもう済んでいる）
    if (x.themed.length || x.numbered.length) {
      await write([...(x.themed.length ? themeReqs(theme![0], theme![1], ...deckParts(x.p)) : []), ...x.numbered]);
      if (!force) await record(); // 自分の書き込みのリビジョンを残す（このあとページを組めずに止まっても、次の build が取り違えない）
      client.err(`Updated the presentation master from theme ${theme![0]} (${[...x.themed, ...(x.numbered.length ? ["page number position"] : [])].join(", ")})`);
    }
    if (carried) {
      const [got, carrier] = await carried;
      carriers.push(carrier);
      fresh.forEach((i, k) => { urls[i] = got[k]!; });
      client.clock.lap("upload local images");
    }
    const fill = () => tmpl.replace(/"@IMG(\d+)"/g, (_, i) => JSON.stringify(urls[Number(i)]!));
    send = [...JSON.parse(fill()), ...old, ...moves];
    await warmed;
    try {
      await write(send);
    } catch (e) { // 前に組んだ画像の URL を Google が読めなかった。運び直して 1 回だけ送り直す（まとめて送った要求は、失敗すれば 1 つも入らない）
      const bad = e instanceof ApiError ? /requests\[(\d+)\]\.(createImage|replaceImage)/.exec(e.message) : null;
      const reusedUrls = new Set(reused.map((i) => urls[i]));
      if (!(bad && Number(bad[1]) < send.length && reusedUrls.has(send[Number(bad[1])]![bad[2]!]?.url))) throw e;
      client.err("Could not reuse previous image URLs. Uploading images again and retrying");
      const [got, carrier] = await uploadForImageUrls(reused.map((i) => deck.images[i]!), { make: o.make, rasterizeSvg: svgToPng, client });
      carriers.push(carrier);
      reused.forEach((i, k) => { urls[i] = got[k]!; });
      send = [...JSON.parse(fill()), ...old, ...moves];
      reused = [];
      await write(send);
    }
    client.clock.lap(`batchUpdate (${send.length} requests${reused.length ? `, reused ${reused.length} images without uploading` : ""})`);
  } catch (e) {
    if (carried) { // 運んだ画像の仮のファイルを残さない（guard で止まったときも）
      try {
        const [, c] = await carried;
        if (!carriers.includes(c)) carriers.push(c);
      } catch { /* 運べなかった */ }
    }
    for (const c of carriers) await discardImageCarrier(c, client);
    throw e;
  }
  // 貼った画像はデッキの中に写し取られているので、仮のファイルは消してよい（ノートとリビジョンの記録と並べる）
  const cleanup = Promise.all(carriers.map(c => discardImageCarrier(c, client)));
  // ノートは 2 回目に書く（作ったページのノートの枠は、作ったあとでないと ID が分からない）。残したページも、ノートが変わっていれば書き換える（ノートはハッシュに入れない）
  const names: Record<string, string> = {};
  for (const [n, sid] of Object.entries(deck.pageNames)) names[sid] = n;
  const skip = (s: string) => s in keep && only !== null && !(s in names && only.has(names[s]!)); // 選んでいないページは、ノートも前のまま
  const want: Record<string, string | null> = {}, before: Record<string, string> = {};
  const prev: Record<string, string> = {};
  for (const sl of x.p.slides ?? []) prev[sl.objectId] = noteText(sl).replace(/\n+$/, ""); // 組む前のノート（残したページはそのまま、作ったページは空）
  deck.slides.forEach((s, k) => {
    want[String(k + 1)] = skip(s) ? null : (deck.notes[s] || "").replace(/\n+$/, "");
    before[String(k + 1)] = s in keep ? prev[keep[s]!] ?? "" : "";
  });
  const renoted = deck.slides.flatMap((s, k) => (s in keep && want[k + 1] !== null && want[k + 1] !== before[k + 1] ? [k + 1] : [])); // 残したページで、ノートを書き換えたもの
  let nreqs: Req[] = [];
  if (Object.entries(want).some(([i, t]) => t !== null && t !== before[i])) { // 書くノートがなければ、ノートの枠を読み直さない
    if (!force && send.length) await record(); // ノートで止まっても、次の公開でページの更新を手編集と取り違えない
    const q = await readAtRevision(pid, client, expected, NOTES_FIELDS);
    nreqs = noteReqs(q.slides, want, x.font);
    if (nreqs.length) await write(nreqs);
    client.clock.lap("speaker notes (GET and batchUpdate)");
  }
  await record(true);
  client.clock.lap("record revision");
  await cleanup;
  updatePlaced(pid, x.p.slides ?? [], old, send, used.length > 0);
  const url = `https://docs.google.com/presentation/d/${pid}/edit`;
  const out: BuildResult = { presentationId: pid, url, slides: deck.slides.length, rebuilt: x.rebuilt,
    frozen: deck.slides.flatMap((s, k) => (x.frozen.has(s) ? [k + 1] : [])), removed: old.length, requests: send.length + nreqs.length,
    notes_rewritten: renoted, warnings: deck.warnings.length };
  client.clock.show("Google Slides write");
  return out;
}
