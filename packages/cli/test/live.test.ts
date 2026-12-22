// Google の実環境での確認（docs/live-check.md）。KUMU_TEST_DRIVE_FOLDER_ID にテスト専用の Drive のフォルダの ID を渡したときだけ動く（公開 CI は渡さないので、認証も Google への書き込みも要らない）。
// トークンは CLI と同じ（GOOGLE_OAUTH_ACCESS_TOKEN、なければ GOOGLE_APPLICATION_CREDENTIALS か gcloud の ADC）。作ったデッキは、終わりにゴミ箱に移す。
// 動かし方: KUMU_TEST_DRIVE_FOLDER_ID=<フォルダの ID> bun test packages/cli/test/live.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
const deck = join(work, "deck.json");
const theme = join(work, "navy.json");
cpSync(join(ROOT, "fixtures", "parity"), work, { recursive: true });

/** kumu を同じプロセスで動かし、標準出力の JSON を返す（GoogleClient の差し替えが効く）。 */
let liveClient: GoogleClient = new GoogleClient();
async function cli(...args: string[]): Promise<any> {
  const logs: unknown[] = [], log = console.log;
  console.log = (s: unknown) => { logs.push(s); };
  try {
    await main([...args, ...(args[0] === "thumbnails" || args[0] === "comments" ? [] : BRAND)], liveClient); // 読み取りだけのコマンドは組まないので、組むときの値を受けない
  } finally {
    console.log = log;
  }
  return JSON.parse(logs.join("\n"));
}
const apply = (...more: string[]) => cli("apply", deck, "--theme-dir", dirname(theme), ...more); // デッキは new が書いた deck.json の remote から読む
const edit = (file: string, f: (p: any) => void) => {
  const p = JSON.parse(readFileSync(join(work, file), "utf8"));
  f(p);
  writeFileSync(join(work, file), JSON.stringify(p));
};
const ga = (hex: string) => {
  const t = JSON.parse(readFileSync(join(ROOT, "packages", "elements", "themes", "navy.json"), "utf8"));
  t.colors.STAGE_GA = hex;
  writeFileSync(theme, JSON.stringify(t));
};
ga("00A972"); // 組み込みと同じ値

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
    edit("deck.json", (d) => { d.description = "スライドの見本"; });
    const r = await cli("new", FOLDER_ID!, `${day}_od-live`, deck, "--theme-dir", dirname(theme));
    pid = r.presentationId;
    made.push(pid);
    expect(JSON.parse(readFileSync(deck, "utf8")).remote).toEqual({ google: { fileId: pid } }); // plan・apply はここから読む
    expect(r.slides).toBe(21);
    expect(r.rebuilt).toHaveLength(21);
    expect(await tmpImages()).toEqual([]);
  }, LONG);

  test("変えていなければ、何も作り直さない", async () => {
    expect(await cli("plan", deck, "--theme-dir", dirname(theme))).toMatchObject({ theme: [], rebuild: [], kept: 21, notes: [], screen: [] });
  }, LONG);

  test("1 ページの中身と別のページのノートを変えると、そのページだけを作り直し、ほかのページの ID・ノートは残り、目印が進む", async () => {
    const a = await snap(pid);
    expect(a.description).toBe("スライドの見本");
    edit("deck.json", (d) => { d.description = "更新した見本"; });
    edit("cards.json", (p) => { p.title += "（更新）"; });
    edit("markup.json", (p) => { p.speakerNotes = "ノートだけを書き換えた。"; });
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
    const slideId = (await snap(pid)).slides[0].id;
    const content = "実環境の確認のコメント";
    const url = `${SLIDES}/${pid}:batchUpdate`;
    const result = await liveClient.request("POST", url, { requests: [{ insertComment: { objectId: slideId, content } }] });
    const { commentId } = result.replies[0].insertComment.commentThread;
    try {
      const a = await snap(pid);
      const thread = (await cli("comments", deck)).comments.find((c: any) => c.id === commentId);
      expect(thread).toMatchObject({ content, resolved: false, location: { match: "anchor", candidates: [{ page: 1, slideId }] } });
      edit("cards.json", (p) => { p.lead = "コメントがあるので、組まれない"; });
      await expect(apply()).rejects.toThrow("unresolved comments: 1");
      expect(await snap(pid)).toEqual(a);
    } finally {
      await liveClient.request("POST", url, { requests: [{ deleteComment: { commentId } }] });
    }
  }, LONG);

  test("組んだあとに画面で直されていたら止まり、--force で組み直す", async () => {
    const first = (await snap(pid)).slides[0].id;
    await liveClient.request("POST", `${SLIDES}/${pid}:batchUpdate`, shapeReq(first));
    await expect(apply()).rejects.toThrow("manual edits since the last build");
    expect((await cli("plan", deck, "--theme-dir", dirname(theme))).screen).toEqual(["manual edits since the last build"]);
    expect((await apply("--force")).rebuilt).toHaveLength(21);
    const b = await snap(pid);
    expect(b.slides.flatMap((s: any) => s.els).some((e: string) => e.startsWith("live_"))).toBe(false);
    expect(b.stamp).toBe((await revision(pid, liveClient))!);
  }, LONG);

  test("テーマ・ページ・ノートの書き込みは、前の書き込みが返したリビジョンを条件に送る", async () => {
    ga("008A5E");
    edit("cards.json", (p) => { p.lead = "テーマとページとノートを続けて書く"; });
    edit("markup.json", (p) => { p.speakerNotes = "連鎖の確認のノート。"; });
    const w = await watching(() => apply());
    expect(w.result).toMatchObject({ rebuilt: [6, 7], notes_rewritten: [5] }); // p7 は GA を使う
    expect(w.sent).toHaveLength(3);
    expect(w.sent[0]).toBeString();
    expect(w.sent.slice(1)).toEqual(w.got.slice(0, 2));
    expect((await snap(pid)).stamp).toBe((await revision(pid, liveClient))!);
  }, LONG);

  test("書き込みの途中で共同編集されたら、次の書き込みで止まり、続きのノートを書かず、次の apply も止まる", async () => {
    const a = await snap(pid);
    ga("00A972");
    edit("cards.json", (p) => { p.lead = "途中で共同編集される"; });
    edit("markup.json", (p) => { p.speakerNotes = "書かれないノート。"; });
    const w = await watching(() => apply(), async (n, init, url, real) => {
      if (n === 1) await real(url, { ...init, body: JSON.stringify(shapeReq(a.slides[0].id)) }); // テーマを書いたあと、ページを書く前
    });
    expect(String(w.result)).toContain("does not match the latest revision");
    expect(w.sent).toHaveLength(2); // ノートは送らない
    const b = await snap(pid);
    expect(b.slides[4].notes).toBe(a.slides[4].notes);
    expect(b.slides.map((s: any) => s.id)).toEqual(a.slides.map((s: any) => s.id));
    expect((await cli("plan", deck, "--theme-dir", dirname(theme))).screen).toEqual(["manual edits since the last build"]);
    expect((await apply("--force")).rebuilt).toHaveLength(21);
  }, LONG);

  test("組めなければ、new は作ったデッキをゴミ箱に移し、仮のファイルを残さない", async () => {
    const bad = join(work, "bad.json"), failing = join(work, "fail.json");
    writeFileSync(bad, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "読めない画像の URL", body: [{ type: "frame", h: 2, items: [
      { type: "image", src: "asset:gcp/bigquery.png", x: 0, y: 0, w: 1, h: 1, alt: "運ぶ画像" },
      { type: "image", src: "https://example.invalid/missing.png", x: 2, y: 0, w: 1, h: 1, alt: "読めない画像" }] }] }));
    writeFileSync(failing, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "失敗の確認", theme_name: "navy", pages: ["cover.json", "bad.json"] }));
    await expect(cli("new", FOLDER_ID!, `${day}_od-live-fail`, failing)).rejects.toThrow("createImage");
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

  test("code・src と lines・json が Google に届き、選んだソースの行を変えたページだけを作り直す", async () => {
    const input = join(work, "code-deck.json"), source = join(work, "example.ts");
    const values = [
      { type: "code", src: "example.ts", lines: [2, 3], highlightLines: [2] },
      { type: "code", json: { id: "example", color: "blue", items: [1, 2] } },
      { type: "code", code: "inline-example" },
    ];
    values.forEach((el, i) => writeFileSync(join(work, `code-${i}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: `コード ${i + 1}`, body: [el] })));
    writeFileSync(source, "omitted-before\r\nselected-first\r\nselected-second\r\nomitted-after\r\n");
    writeFileSync(input, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "code", theme_name: "navy", pages: values.map((_, i) => `code-${i}.json`) }));
    const r = await cli("new", FOLDER_ID!, `${day}_kumu-code-live`, input);
    const id = r.presentationId;
    made.push(id);
    const slides = async () => (await liveClient.request("GET", `${SLIDES}/${id}?fields=slides(objectId,pageElements)`)).slides;
    const text = (v: any): string => {
      if (Array.isArray(v)) return v.map(text).join("");
      if (!v || typeof v !== "object") return "";
      return v.textRun?.content ?? Object.values(v).map(text).join("");
    };
    const before = await slides();
    expect(before).toHaveLength(3);
    expect(text(before[0])).toContain("selected-first");
    expect(text(before[0])).toContain("selected-second");
    expect(text(before[0])).not.toContain("omitted-");
    expect(text(before[1])).toContain(JSON.stringify(values[1]!.json, null, 2));
    expect(text(before[2])).toContain("inline-example");
    expect((await cli("plan", input)).rebuild).toEqual([]);
    writeFileSync(source, "changed-outside\nselected-first\nselected-second\nomitted-after\n");
    expect((await cli("plan", input)).rebuild).toEqual([]);
    writeFileSync(source, "changed-outside\nupdated-first\nselected-second\nomitted-after\n");
    expect((await cli("plan", input)).rebuild).toEqual([1]);
    expect((await cli("apply", input)).rebuilt).toEqual([1]);
    const after = await slides();
    expect(after[0].objectId).not.toBe(before[0].objectId);
    expect(after.slice(1).map((s: any) => s.objectId)).toEqual(before.slice(1).map((s: any) => s.objectId));
    expect(text(after[0])).toContain("updated-first");
    expect(text(after[0])).not.toContain("selected-first");
  }, LONG);
});
