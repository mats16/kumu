// Google の実環境での確認（docs/live-check.md）。KUMU_TEST_DRIVE_FOLDER_ID にテスト専用の Drive のフォルダの ID を渡したときだけ動く（公開 CI は渡さないので、認証も Google への書き込みも要らない）。
// トークンは CLI と同じ（GOOGLE_OAUTH_ACCESS_TOKEN、なければ GOOGLE_APPLICATION_CREDENTIALS か gcloud の ADC）。作ったデッキは、終わりにゴミ箱に移す。
// 動かし方: KUMU_TEST_DRIVE_FOLDER_ID=<フォルダの ID> bun test packages/cli/test/live.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/slides.ts";
import { DRIVE, GoogleClient, SLIDES, trash, type Fetch, type FetchInit } from "@kumu/google";
import { STAMP, revision } from "@kumu/slides-google/google/revision";
import { noteText } from "@kumu/slides-google/presentation/notes";

const FOLDER_ID = process.env.KUMU_TEST_DRIVE_FOLDER_ID;
const ROOT = join(import.meta.dir, "..", "..", "..");
const BRAND = ["--copyright", "© Example", "--company", "Example", "--assets", join(ROOT, "fixtures", "assets")];
const LONG = 600_000;
const started = new Date().toISOString();
const day = started.slice(0, 10).replaceAll("-", "");
const made: string[] = [];
const work = mkdtempSync(join(tmpdir(), "kumu-live-"));
const deck = join(work, "slides.html");
cpSync(join(ROOT, "fixtures/assets/gcp/bigquery.png"), join(work, "image.png"));
const image = '<img src="image.png" alt="運ぶ画像" style="position:absolute;left:80px;top:200px;width:120px;height:120px">';
const pages = Array.from({ length: 21 }, (_, i) =>
  `<section data-slide id="p${i + 1}"><h1 style="position:absolute;left:80px;top:64px;width:1080px;height:90px">見本 ${i + 1}</h1>${i === 0 ? image : ""}<aside data-notes>備考 ${i + 1}</aside></section>`);
writeFileSync(deck, `<!doctype html><html><head><title>見本</title><meta name="description" content="スライドの見本"></head><body>${pages.join("\n")}</body></html>`);

/** kumu を同じプロセスで動かし、標準出力の JSON を返す（GoogleClient の差し替えが効く）。 */
let liveClient: GoogleClient = new GoogleClient();
async function cli(...args: string[]): Promise<any> {
  const logs: unknown[] = [], log = console.log;
  console.log = (s: unknown) => { logs.push(s); };
  try {
    await main([...args, ...(args[0] === "thumbnails" ? [] : BRAND)], liveClient); // thumbnails は組まないので、組むときの値を受けない
  } finally {
    console.log = log;
  }
  return JSON.parse(logs.join("\n"));
}
const apply = (...more: string[]) => cli("apply", deck, ...more);
function edit(before: string, after: string) {
  const source = readFileSync(deck, "utf8");
  expect(source).toContain(before);
  writeFileSync(deck, source.replace(before, after));
}

/** ページの ID・要素の数・ノートと、apply が残したリビジョンの目印。 */
async function snap(pid: string) {
  const p = await liveClient.request("GET", `${SLIDES}/${pid}?fields=slides(objectId,pageElements(objectId),slideProperties(notesPage(notesProperties,pageElements(objectId,shape(text)))))`);
  const f = await liveClient.request("GET", `${DRIVE}/files/${pid}?fields=appProperties,properties,description&supportsAllDrives=true`);
  return { description: f.description, properties: f.properties, stamp: f.appProperties?.[STAMP] as string | undefined,
    slides: p.slides.map((s: any) => ({ id: s.objectId as string, els: (s.pageElements ?? []).map((e: any) => e.objectId as string), notes: noteText(s) })) };
}
/** このテストが始まってから My Drive に残った、画像を運ぶ仮のファイル。 */
async function tmpImages(): Promise<string[]> {
  const q = encodeURIComponent(`name = 'tmp_images' and trashed = false and createdTime > '${started}'`);
  return (await liveClient.request("GET", `${DRIVE}/files?q=${q}&fields=files(id)`)).files.map((f: { id: string }) => f.id);
}
/** 画面での修正の代わりに、API で 1 ページ目に図形を足す。 */
const shapeReq = (page: string) => ({ requests: [{ createShape: { objectId: `live_${Date.now()}`, shapeType: "RECTANGLE",
  elementProperties: { pageObjectId: page, size: { width: { magnitude: 72, unit: "PT" }, height: { magnitude: 36, unit: "PT" } } } } }] });
/** batchUpdate を数え、送ったリビジョン条件と、返ったリビジョンを残す。before は n 回目を送る直前に呼ぶ。 */
async function watching<T>(f: () => Promise<T>, before?: (n: number, init: FetchInit, url: string, real: Fetch) => Promise<void>) {
  const prev = liveClient, real = prev.fetch, sent: (string | undefined)[] = [], got: (string | undefined)[] = [];
  liveClient = new GoogleClient({
    fetch: async (url, init) => {
      if (!url.endsWith(":batchUpdate")) return real(url, init);
      await before?.(sent.length, init, url, real);
      sent.push(JSON.parse(String(init.body)).writeControl?.requiredRevisionId);
      const r = await real(url, init);
      got.push(r.ok ? (await r.clone().json()).writeControl?.requiredRevisionId : undefined);
      return r;
    },
  });
  try {
    return { result: await f().catch((e: unknown) => e), sent, got };
  } finally {
    liveClient = prev;
  }
}

async function cleanupFiles(ids: string[], remove: (id: string) => Promise<void>): Promise<void> {
  const errors: unknown[] = [], failed: string[] = [];
  for (const id of ids) {
    try { await remove(id); }
    catch (e) { errors.push(e); failed.push(id); }
  }
  if (errors.length) throw new AggregateError(errors, `Drive のテストファイルを片付けられない: ${failed.join(", ")}`);
}

afterAll(async () => {
  try { await cleanupFiles(made, (id) => trash(id, liveClient)); }
  finally { rmSync(work, { recursive: true, force: true }); }
}, LONG);

test("後片付けは失敗しても全ファイルを試し、失敗した ID と理由を返す", async () => {
  const attempted: string[] = [], reasons = [new Error("権限がない"), new Error("通信が切れた")];
  const error = await cleanupFiles(["a", "b", "c"], async (id) => {
    attempted.push(id);
    if (id !== "c") throw reasons[id === "a" ? 0 : 1];
  }).catch((e) => e);
  expect(attempted).toEqual(["a", "b", "c"]);
  expect(error).toBeInstanceOf(AggregateError);
  expect(error.message).toBe("Drive のテストファイルを片付けられない: a, b");
  expect(error.errors).toEqual(reasons);
  await cleanupFiles(["d"], async (id) => { attempted.push(id); });
  expect(attempted).toEqual(["a", "b", "c", "d"]);
});

describe.skipIf(!FOLDER_ID)("Google の実環境", () => {
  let pid = "";

  test("new: 白紙から作って見本の 21 ページを組み、画像を運ぶ仮のファイルを残さない", async () => {
    const r = await cli("new", FOLDER_ID!, `${day}_od-live`, deck);
    pid = r.presentationId;
    made.push(pid);
    expect(readFileSync(deck, "utf8")).toContain(`name="kumu-google-file-id" content="${pid}"`); // plan・apply はここから読む
    expect(r.slides).toBe(21);
    expect(r.rebuilt).toHaveLength(21);
    expect(await tmpImages()).toEqual([]);
  }, LONG);

  test("変えていなければ、何も作り直さない", async () => {
    expect(await cli("plan", deck)).toMatchObject({ theme: [], rebuild: [], kept: 21, notes: [], screen: [] });
  }, LONG);

  test("1 ページの中身と別のページのノートを変えると、そのページだけを作り直し、ほかのページの ID・ノートは残り、目印が進む", async () => {
    const a = await snap(pid);
    expect(a.description).toBe("スライドの見本");
    edit("スライドの見本", "更新した見本");
    edit("見本 6", "更新 6");
    edit("備考 5", "ノートだけを書き換えた。");
    expect(await apply()).toMatchObject({ rebuilt: [6], notes_rewritten: [5] });
    const b = await snap(pid);
    expect(b.slides.map((s: any) => s.id).filter((_: string, i: number) => i !== 5)).toEqual(a.slides.map((s: any) => s.id).filter((_: string, i: number) => i !== 5));
    expect(b.slides[5].id).not.toBe(a.slides[5].id);
    expect(b.slides.map((s: any) => s.notes).filter((_: string, i: number) => i !== 4)).toEqual(a.slides.map((s: any) => s.notes).filter((_: string, i: number) => i !== 4));
    expect(b.slides[4].notes).toBe("ノートだけを書き換えた。");
    expect(b.stamp).toBe((await revision(pid, liveClient))!);
    expect(b.description).toBe("更新した見本");
    expect(b.properties).toMatchObject({ kumu_api_version: "slides/v1", kumu_revision: b.stamp });
    expect(b.stamp).not.toBe(a.stamp);
  }, LONG);

  test("未解決のコメントがあれば、書かずに止まる", async () => {
    const c = (await liveClient.request("POST", `${DRIVE}/files/${pid}/comments?fields=id`, { content: "実環境の確認のコメント" })).id;
    try {
      const a = await snap(pid);
      edit("更新 6", "コメントあり");
      await expect(apply()).rejects.toThrow("unresolved comments: 1");
      expect(await snap(pid)).toEqual(a);
    } finally {
      await liveClient.request("DELETE", `${DRIVE}/files/${pid}/comments/${c}`);
    }
  }, LONG);

  test("組んだあとに画面で直されていたら止まり、--force で組み直す", async () => {
    const first = (await snap(pid)).slides[0].id;
    await liveClient.request("POST", `${SLIDES}/${pid}:batchUpdate`, shapeReq(first));
    await expect(apply()).rejects.toThrow("manual edits since the last build");
    expect((await cli("plan", deck)).screen).toEqual(["manual edits since the last build"]);
    expect((await apply("--force")).rebuilt).toHaveLength(21);
    const b = await snap(pid);
    expect(b.slides.flatMap((s: any) => s.els).some((e: string) => e.startsWith("live_"))).toBe(false);
    expect(b.stamp).toBe((await revision(pid, liveClient))!);
  }, LONG);

  test("ページ・ノートの書き込みは、前の書き込みが返したリビジョンを条件に送る", async () => {
    edit("コメントあり", "連鎖の確認");
    edit("ノートだけを書き換えた。", "連鎖の確認のノート。");
    const w = await watching(() => apply());
    expect(w.result).toMatchObject({ rebuilt: [6], notes_rewritten: [5] });
    expect(w.sent).toHaveLength(2);
    expect(w.sent[0]).toBeString();
    expect(w.sent.slice(1)).toEqual(w.got.slice(0, 1));
    expect((await snap(pid)).stamp).toBe((await revision(pid, liveClient))!);
  }, LONG);

  test("書き込みの途中で共同編集されたら、次の書き込みで止まり、続きのノートを書かず、次の apply も止まる", async () => {
    const a = await snap(pid);
    edit("連鎖の確認</h1>", "途中で共同編集される</h1>");
    edit("連鎖の確認のノート。", "書かれないノート。");
    const w = await watching(() => apply(), async (n, init, url, real) => {
      if (n === 1) await real(url, { ...init, body: JSON.stringify(shapeReq(a.slides[0].id)) }); // ページを書いたあと、ノートを書く前
    });
    expect(String(w.result)).toContain("does not match the latest revision");
    expect(w.sent).toHaveLength(2);
    const b = await snap(pid);
    expect(b.slides[4].notes).toBe(a.slides[4].notes);
    expect(b.slides[5].id).not.toBe(a.slides[5].id);
    expect((await cli("plan", deck)).screen).toEqual(["manual edits since the last build"]);
    expect((await apply("--force")).rebuilt).toHaveLength(21);
  }, LONG);

  test("組めなければ、new は作ったデッキをゴミ箱に移し、仮のファイルを残さない", async () => {
    const failing = join(work, "fail.html");
    writeFileSync(failing, `<section data-slide id="fail">${image}</section>`);
    const w = await watching(() => cli("new", FOLDER_ID!, `${day}_od-live-fail`, failing), async (_, init) => {
      const body = JSON.parse(String(init.body));
      for (const req of body.requests) if (req.createImage) req.createImage.url = "https://example.invalid/missing.png";
      init.body = JSON.stringify(body);
    });
    expect(String(w.result)).toContain("createImage");
    const q = encodeURIComponent(`name = '${day}_od-live-fail' and '${FOLDER_ID}' in parents and trashed = false`);
    expect((await liveClient.request("GET", `${DRIVE}/files?q=${q}&fields=files(id)`)).files).toEqual([]);
    expect(await tmpImages()).toEqual([]);
  }, LONG);

  test("thumbnails --size large --lossless: Google の PNG を 1600×900 で書く", async () => {
    const out = join(work, "thumbs"); // fixtures/parity の img と分ける
    await cli("thumbnails", pid, "--size", "large", "--lossless", "--pages", "1,17", "--out", out);
    const files = readdirSync(out).sort();
    expect(files).toEqual(["p-01.png", "p-17.png"]);
    const png = readFileSync(join(out, files[0]!));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1600, 900]);
  }, LONG);
});
