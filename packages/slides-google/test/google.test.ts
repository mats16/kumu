// google の作業のテスト。Google は呼ばない（fetch を差し替える）。gapi.py・notes.py の selftest と、build_slides.py の selftest_diff の build の部分を写した。
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { slidesPlacedPath, thumbnailsPacePath } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { fileId } from "@kumu/core/remote";
import { ApiError, defaultFetch, DRIVE, folderId, GoogleClient, refresh, SAFE, SLIDES, SLOW, TIMEOUT, UPLOAD, windowEnd, type FetchInit } from "@kumu/google";
import { composerChange } from "@kumu/slides-google/google/revision";
import { type BuildInput, type Req } from "../src/presentation/deck.ts";
import { PAGE_HASH, indexPageRequests, PAGE_KEY, pageKey } from "../src/presentation/page-identity.ts";
import { build } from "../src/google/build.ts";
import { NOTES_FIELDS, previewBuild } from "../src/google/plan.ts";
import { pickPages } from "../src/presentation/page-selection.ts";
import { readPlaced, writePlaced } from "../src/google/image-cache.ts";
import { checkIcons, warm } from "../src/google/icons.ts";
import { STAMP, revision } from "../src/google/revision.ts";
import { noteReqs, noteText, notesOf } from "../src/presentation/notes.ts";
import { paragraphText } from "../src/presentation/elements.ts";
import { loadDeck, fixLines } from "../src/prepare-deck.ts";
import { resolveRequests } from "../src/presentation/theme.ts";
import { matchFx } from "../../../tools/fixtures.ts";

test("標準の fetch には秒単位の timeout を渡さず、同じ signal を渡す", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  try {
    const signal = AbortSignal.timeout(SLOW * 1000);
    await defaultFetch(SLIDES, { method: "POST", timeout: SLOW, signal });
    const init = request.mock.calls[0]![1]!;
    expect(init).not.toHaveProperty("timeout");
    expect(init.signal).toBe(signal);
    expect(init.method).toBe("POST");

    await defaultFetch(SLIDES, { timeout: TIMEOUT });
    const image = request.mock.calls[1]![1]!;
    expect(image).not.toHaveProperty("timeout");
    expect(image.signal).toBeInstanceOf(AbortSignal);
  } finally {
    request.mockRestore();
  }
});

const ROOT = join(import.meta.dir, "..", "..", "..");
const json = (o: unknown, status = 200) => new Response(typeof o === "string" ? o : JSON.stringify(o), { status });
const fails = async (f: () => Promise<unknown>): Promise<Error> => {
  try {
    await f();
  } catch (e) {
    return e as Error;
  }
  throw new Error("通した");
};

test.each(["default", "acme-square", "!acme-square"])("composer の復旧案内は、記録した名前 %s をモジュールのパスと取り違えない", (last) => {
  const change = () => composerChange(last, "other", { force: false, only: false });
  expect(change).toThrow("pass the module path or built-in name to --composer and rebuild the entire deck with --force");
  expect(change).not.toThrow(`--composer ${last}`);
});

test.each(["default", "acme-square", "other"])("中断した組み替えから %s に戻す・進める場合は、どれも全ページの強制再構築が要る", (want) => {
  expect(() => composerChange("!acme-square", want, { force: false, only: false })).toThrow("rebuild the entire deck with --force");
  expect(() => composerChange("!acme-square", want, { force: true, only: true })).toThrow("for selected pages");
  expect(composerChange("!acme-square", want, { force: true, only: false })).toBe(true);
});

beforeEach(() => {});

describe("gapi", () => {
  test("file_id・folder_id・refresh", async () => {
    expect(fileId("https://docs.google.com/presentation/d/1AbC-_x/edit#slide=id.p")).toBe("1AbC-_x");
    expect(fileId("1AbC")).toBe("1AbC");
    expect(folderId("https://drive.google.com/drive/folders/1Xy_z-9?usp=sharing")).toBe("1Xy_z-9");
    expect(folderId("1Xy")).toBe("1Xy");
    const e = await fails(() => refresh({ type: "service_account" }));
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toContain("authorized_user");
  });

  test("window_end", () => {
    const t0 = 1_760_000_000;
    expect(windowEnd('{"metadata": {"window_start_time": "2025-10-09T08:53:20Z"}}', t0)).toBe(t0 + 61);
    const body = '"quota_limit": "ExpensiveReadRequestsPerMinutePerUser",\n          "window_start_time": "1760000000",\n          "service": "slides.googleapis.com"'; // 429 の本文の形（2026-10-15）
    expect(windowEnd(body, t0)).toBe(t0 + 61);
    expect(windowEnd('"window_start_time": "1760000000000"', t0)).toBe(t0 + 61);
    expect(windowEnd('"window_start_time": 1760000000', t0)).toBe(t0 + 61);
    expect(windowEnd(`"window_start_time": "${t0 + 3600}"`, t0)).toBeNull(); // 1 時間先は読み違え
    expect(windowEnd("{}", t0)).toBeNull();
    expect(windowEnd('"window_start_time": "x"', t0)).toBeNull();
    expect(windowEnd('"window_start_time": "1"', t0)).toBeNull();
  });

  test("トークン: 環境変数、なければ authorized_user の refresh_token で取り、覚える", async () => {
    const env = { ...process.env };
    const d = mkdtempSync(join(tmpdir(), "gapi_"));
    try {
      delete process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
      process.env.GOOGLE_APPLICATION_CREDENTIALS = join(d, "none.json");
      const client = new GoogleClient({ err: () => {} });
      expect((await fails(() => client.token())).message).toContain("Google credentials not found");
      writeFileSync(join(d, "c.json"), JSON.stringify({ type: "authorized_user", client_id: "ci", client_secret: "cs", refresh_token: "rt" }));
      process.env.GOOGLE_APPLICATION_CREDENTIALS = join(d, "c.json");
      const sent: string[] = [];
      client.fetch = async (url, init) => {
        sent.push(`${init.method} ${url} ${init.body}`);
        return sent.length === 1 ? json("no", 400) : json({ access_token: "fresh" });
      };
      client.setToken(null);
      expect((await fails(() => client.token())).message).toStartWith("Could not obtain a token (400)");
      expect(await client.token()).toBe("fresh"); // 取れなかったものは覚えず、次に取り直す
      expect(await client.token()).toBe("fresh");
      expect(sent).toEqual(["POST https://oauth2.googleapis.com/token client_id=ci&client_secret=cs&refresh_token=rt&grant_type=refresh_token",
        "POST https://oauth2.googleapis.com/token client_id=ci&client_secret=cs&refresh_token=rt&grant_type=refresh_token"]);
      process.env.GOOGLE_OAUTH_ACCESS_TOKEN = "envtok";
      client.setToken(null);
      expect(await client.token()).toBe("envtok"); // 環境変数が先
    } finally {
      process.env = env;
      rmSync(d, { recursive: true, force: true });
    }
  });

  const defaultLock = new GoogleClient().thumbsLock;
  for (const lock of new Set([defaultLock, 0])) test(`request の取り直し（錠 ${lock}）`, async () => {
    const d = mkdtempSync(join(tmpdir(), "gapi_"));
    const log = join(d, "thumbs");
    const slept: number[] = [];
    let calls: { url: string; init: FetchInit }[] = [];
    const client = new GoogleClient({
      token: "t",
      err: () => {},
      thumbsLog: log,
      thumbsLock: lock,
      sleep: async (s) => { slept.push(s); },
    });
    try {
      client.fetch = async (url, init) => { // 1 回目は、もう明けた枠の 429。2 回目は通す
        calls.push({ url, init });
        return calls.length === 1 ? json(`"window_start_time": "${Math.floor(Date.now() / 1000 - 70)}"`, 429) : json("{}");
      };
      expect(await client.request("GET", "https://example.invalid", undefined, { paced: true })).toEqual({});
      expect(slept).toEqual([5]); // 明けた枠なら、前の 5 秒で取り直す
      expect(readFileSync(log, "utf8").trim().split(/\s+/).map(Number).length).toBe(2); // 取り直しも、上限を見越して数える
      calls = [{ url: "", init: {} }]; // 1 回目を 429 にしない
      client.holdUntil = Date.now() / 1000 + 30; // ほかの取り手が 429 で枠を待っている
      expect(await client.request("GET", "https://example.invalid")).toEqual({});
      expect(slept.at(-1)!).toBeGreaterThan(25);
      expect(slept.at(-1)!).toBeLessThanOrEqual(30);
      expect(client.waited.length).toBe(2); // 枠を待った秒も数える

      // fetch が順に返すもの（数は状態コード、Error は上げる）。最後のものを繰り返す
      const answers = (...rs: (number | Error | string)[]) => {
        calls = [];
        slept.length = 0;
        client.waited.length = 0;
        client.holdUntil = 0;
        client.fetch = async (url, init) => {
          expect(init.timeout).toBe(SAFE.has(init.method!) ? TIMEOUT : SLOW);
          const r = rs[Math.min(calls.length, rs.length - 1)]!;
          calls.push({ url, init });
          if (typeof r === "number") return json("{}", r);
          if (r instanceof Error) throw r;
          return json(r);
        };
      };
      const coded = (code: string, msg = code) => Object.assign(new Error(msg), { code });
      const remote = () => new TypeError("fetch failed", { cause: coded("ECONNRESET", "other side closed") }); // 送ったあとに切れた（RemoteDisconnected）
      answers(remote(), '{"a": 1}');
      expect(await client.request("GET", "https://example.invalid")).toEqual({ a: 1 });
      expect(slept).toEqual([5]);
      expect(client.waited).toEqual([5]);
      answers(503);
      let e = await fails(() => client.request("GET", "https://example.invalid"));
      expect(e).toBeInstanceOf(ApiError);
      expect(e.message).toStartWith("503 GET");
      expect(calls.length).toBe(5);
      expect(slept).toEqual([5, 15, 30, 60]);
      answers(new DOMException("", "TimeoutError"));
      e = await fails(() => client.request("GET", SLIDES + "/private?key=secret"));
      expect(e).toBeInstanceOf(ApiError);
      expect(e.message).toBe("GET slides.googleapis.com timed out (request timeout: 120 s)");
      expect(calls.length).toBe(5);
      answers(new DOMException("", "AbortError"));
      e = await fails(() => client.batch("private", [{}]));
      expect(e).toBeInstanceOf(ApiError);
      expect(e.message).toBe("POST slides.googleapis.com was aborted (request timeout: 600 s)");
      expect(calls.length).toBe(1);
      const sending = () => [new TypeError("fetch failed", { cause: coded("EPIPE") }), new DOMException("The operation timed out.", "TimeoutError")]; // 送る途中で切れた（どこまで届いたか分からない）
      for (const [r, method] of [[400, "GET"], [remote(), "POST"], [503, "POST"], ...sending().map((x) => [x, "POST"])] as [number | Error, string][]) { // 400 と、送ったかもしれない POST は取り直さない
        answers(r, "{}");
        await fails(() => client.request(method, "https://example.invalid", {}));
        expect(calls.length).toBe(1);
        expect(slept).toEqual([]);
      }
      for (const r of [new TypeError("fetch failed", { cause: coded("ECONNREFUSED") }), new TypeError("fetch failed", { cause: coded("ENOTFOUND") }), coded("ConnectionRefused")]) { // 送る前に止まった POST は取り直す
        answers(r, "{}");
        expect(await client.request("POST", "https://example.invalid", {})).toEqual({});
        expect(calls.length).toBe(2);
      }
      answers(...sending(), "{}"); // GET なら、送る途中で切れても取り直す
      expect(await client.request("GET", "https://example.invalid")).toEqual({});
      expect(calls.length).toBe(3);
      client.quotaProject = "q";
      answers("{}");
      await client.request("POST", `${SLIDES}/p:batchUpdate?fields=x`, { requests: [] });
      const h = calls[0]!.init.headers as Record<string, string>;
      expect(calls[0]!.url).toBe(`${SLIDES}/p:batchUpdate?fields=x`);
      expect(h.Authorization).toBe("Bearer t");
      expect(h["x-goog-user-project"]).toBe("q");
      expect(calls[0]!.init.body).toBe('{"requests":[]}');
      answers(429, 429, 429, 429, 429); // 429 も 4 回待って、5 回目で止める
      e = await fails(() => client.request("POST", `${SLIDES}/p:batchUpdate`, {}));
      expect(e.message).toStartWith("429 POST");
      expect(slept).toEqual([5, 15, 30, 60]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  for (const lock of new Set([defaultLock, 0])) test(`pace: 上限に届いたら、いちばん古い 1 回が窓を出るまで待つ（錠 ${lock}）`, async () => {
    const d = mkdtempSync(join(tmpdir(), "gapi_"));
    try {
      const log = join(d, "t");
      let clock = 1024; // 時計を差し替える（Python は本物の時計で 0.1〜0.5 秒を測る。重いと揺れるので、待つ秒を確かめる。値は 2 進で割り切れるもの）
      const client = new GoogleClient({
        thumbsLock: lock,
        now: () => clock,
        sleep: async (s) => { clock += s; },
      });
      writeFileSync(log, `${clock - 0.5} ${clock - 0.25}`);
      await client.pace(log, 3, 0.75);
      expect(client.paced.length).toBe(0);
      await client.pace(log, 3, 0.75);
      expect(client.paced.length).toBe(1);
      expect(client.paced).toEqual([0.25]); // いちばん古い 1 回（0.5 秒前）が 0.75 秒の窓を出るまで
      expect(readFileSync(log, "utf8").trim().split(/\s+/).map(Number).filter((t) => clock - t < 0.75)).toEqual([1023.75, 1024, 1024.25]);
      writeFileSync(log, Array(1002).fill(clock - 1).join(" "));
      await client.pace(log, 3, 0.75);
      expect(readFileSync(log, "utf8").trim().split(/\s+/).map(Number)).toEqual([clock]); // 追記でも、古い記録が閾値を超えたら刈る
      writeFileSync(log, "x 1.5.6"); // 壊れた中身は読み飛ばす
      await client.pace(log, 3, 0.75);
      expect(client.paced.length).toBe(1);
      const fresh = join(d, "state", "thumbnails-pace");
      for (let i = 0; i < 4; i++) await client.pace(fresh, 3, 0.75);
      expect(existsSync(fresh)).toBe(true);
      expect(client.paced).toEqual([0.25, 0.75]);
      await client.pace(join(fresh, "blocked"), 3); // 親がファイルで書けなくても止まらない
      expect(new GoogleClient().thumbsLog).toBe(thumbnailsPacePath());
      expect(new GoogleClient({ thumbsLog: fresh }).thumbsLog).toBe(fresh);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("notes", () => {
  test("ノートを読む・書く、リビジョン、ページの印", async () => {
    const s = { slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: "n" }, pageElements: [
      { objectId: "n", shape: { text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: "読み上げ\n" } }] } } }] } } };
    expect(noteText(s)).toBe("読み上げ");
    expect(notesOf([s])).toEqual({ 1: "読み上げ" });
    expect(noteReqs([s], { 1: "読み上げ" }, "Noto Sans JP")).toEqual([]);
    const revs: Record<string, unknown> = { "": { revisions: [{ id: "1" }, { id: "4" }], nextPageToken: "t+1" }, "t%2B1": { revisions: [{ id: "8" }], nextPageToken: "t2" }, t2: {} };
    const client = new GoogleClient({ token: "t", fetch: async (url) => json(revs[url.split("pageToken=")[1] ?? ""]) });
    expect(await revision("x", client)).toBe("8"); // 古い順。最後のページの最後の ID（空のページが続いても前の ID）
    expect(["データを\v見る", "Unity\vCatalog", "Databricks の \vUnity", "10\v倍"].map((t) => paragraphText([{}, [[t, {}]]]))).toEqual(["データを見る", "Unity Catalog", "Databricks の Unity", "10倍"]);
    expect(PAGE_KEY.exec(`x_k${pageKey("p01")}h${"0".repeat(16)}`)![1]).toBe(pageKey("p01"));
    expect(pageKey("p01")).toBe(createHash("sha1").update("p01").digest("hex").slice(0, 8));
  });
});

// ---- build: Python の Deck の代わりの、要求を同じ形で作る小さなデッキ（ID の先頭・リンク・画像・群・ノート） ----

let runs = 0;
const FONT = "Noto Sans JP";

class FakeDeck implements BuildInput {
  copyright = "© Example";
  slides: string[] = [];
  notes: Record<string, string> = {};
  images: string[] = [];
  run = `r${++runs}`;
  pageNames: Record<string, string> = {};
  warnings: unknown[] = [];
  reqs: Req[] = [];
  private n = 0;
  private pending: [Req, number | string][] = [];
  id() {
    return `${this.run}_${String(++this.n).padStart(4, "0")}`;
  }
  place(s: string, y: number) {
    return { pageObjectId: s, size: { width: { magnitude: 3000000, unit: "EMU" }, height: { magnitude: 914400, unit: "EMU" } },
      transform: { scaleX: 1, scaleY: 1, translateX: 457200, translateY: Math.round(y * 914400), unit: "EMU" } };
  }
  page(title: string, o: { lead?: string; name?: string; note?: string } = {}) {
    const s = this.id();
    this.slides.push(s);
    this.reqs.push({ createSlide: { objectId: s, slideLayoutReference: { layoutId: "@LAYOUT" }, placeholderIdMappings: [{ layoutPlaceholder: { type: "SLIDE_NUMBER" }, objectId: `${s}_n` }] } });
    this.reqs.push({ updateTextStyle: { objectId: `${s}_n`, textRange: { type: "ALL" }, style: { fontSize: { magnitude: 9, unit: "PT" } }, fields: "fontSize" } });
    this.text(s, title);
    if (o.lead) this.text(s, o.lead);
    if (o.name) this.pageNames[o.name] = s;
    if (o.note !== undefined) this.notes[s] = o.note;
    return s;
  }
  text(s: string, t: string, link?: number | string) {
    const e = this.id();
    this.reqs.push({ createShape: { objectId: e, shapeType: "TEXT_BOX", elementProperties: this.place(s, 1.3) } });
    this.reqs.push({ insertText: { objectId: e, insertionIndex: 0, text: t } });
    this.reqs.push({ updateTextStyle: { objectId: e, textRange: { type: "ALL" }, style: { fontFamily: FONT, foregroundColor: { opaqueColor: { rgbColor: { red: 1, green: 0.21176470588235294, blue: 0 } } } }, fields: "fontFamily,foregroundColor" } });
    if (link !== undefined) {
      const r = { updateTextStyle: { objectId: e, textRange: { type: "FIXED_RANGE", startIndex: 0, endIndex: t.length }, style: { link: { pageObjectId: "?" } }, fields: "link" } };
      this.reqs.push(r);
      this.pending.push([r, link]);
    }
    return e;
  }
  label(s: string, t: string) { // 角丸の箱と文字の枠のグループ
    const a = this.id(), b = this.id(), g = this.id();
    this.reqs.push({ createShape: { objectId: a, shapeType: "ROUND_RECTANGLE", elementProperties: this.place(s, 3) } },
      { createShape: { objectId: b, shapeType: "TEXT_BOX", elementProperties: this.place(s, 3) } }, { insertText: { objectId: b, insertionIndex: 0, text: t } },
      { groupObjects: { groupObjectId: g, childrenObjectIds: [a, b] } });
  }
  image(s: string, path: string) {
    this.images.push(path);
    this.reqs.push({ createImage: { objectId: this.id(), url: `@IMG${this.images.length - 1}`, elementProperties: this.place(s, 3) } });
  }
  /** fit: cover の画像（Deck.image と同じ形）: 枠と同じ比の仮の画像で作り、本物の画像（パスか URL）に置き換えて、いちばん下に送る */
  cover(s: string, real: string, placeholder: string) {
    const e = this.id();
    const url = real.startsWith("http") ? real : (this.images.push(real), `@IMG${this.images.length - 1}`);
    this.images.push(placeholder);
    this.reqs.push({ createImage: { objectId: e, url: `@IMG${this.images.length - 1}`, elementProperties: this.place(s, 3) } },
      { replaceImage: { imageObjectId: e, url, imageReplaceMethod: "CENTER_CROP" } },
      { updatePageElementsZOrder: { pageElementObjectIds: [e], operation: "SEND_TO_BACK" } });
    return e;
  }
  note(s: string, t: string) {
    this.notes[s] = t;
  }
  finish() { // リンクは最後に解く（あとのページへのリンクもある）。数はページの番号、文字は JSON のページの名前
    if (this.slides.length) this.reqs.push({ updatePageProperties: { objectId: this.slides[0], pageProperties: { pageBackgroundFill: { solidFill: { color: { themeColor: "DARK1" } } } }, fields: "pageBackgroundFill" } }); // 1 枚目は暗い地（Python の表紙と同じに、1 枚目かどうかで中身が変わる）
    for (const [r, to] of this.pending) r.updateTextStyle.style.link.pageObjectId = typeof to === "number" ? this.slides[to - 1] : this.pageNames[to];
    return this;
  }
}

const deckOf = (make: (d: FakeDeck) => void) => {
  const d = new FakeDeck();
  make(d);
  return d.finish();
};

const P = { title: "t", masters: [{ objectId: "M", pageProperties: { colorScheme: { colors: [] } } }],
  layouts: [{ objectId: "L", layoutProperties: { displayName: "Content E - Blank", masterObjectId: "M" }, pageElements: [{ objectId: "Ln", shape: { placeholder: { type: "SLIDE_NUMBER" } } }] }] };

const resolvedReqs = (d: BuildInput): Req[] => resolveRequests(d, P);

/** Slides と Drive の代わり。デッキのページの並びとノートだけを手元で動かす（Python の fake_batch と同じ）。 */
class FakeGoogle {
  rev = 1;
  get driveRevision() { return `rev${this.rev}`; }
  controls: (string | undefined)[] = [];
  live: string[] = [];
  notes: Record<string, string> = {};
  sent: Req[][] = [];
  stamps: unknown[] = [];
  props: Record<string, string> = {};
  deleted: string[] = [];
  made: string[][] = []; // carry に渡した画像
  fails: string[] = []; // 次の batch で断る要求の種類
  failBatch: ((reqs: Req[]) => boolean) | null = null;
  slides: (() => any[]) | null = null; // あればデッキのページをこれにする（batch で動かさない）
  oldLinks: (() => any) | null = null;
  fetch = async (url: string, init: FetchInit): Promise<Response> => {
    const m = init.method;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    if (url.startsWith(`${DRIVE}/files/`) && url.includes("/revisions?")) return json({ revisions: [{ id: this.driveRevision }] });
    if (url.startsWith(`${DRIVE}/files/`) && url.includes("/comments?")) return json({ comments: [] });
    if (m === "GET" && url.includes("fields=appProperties")) return json({ appProperties: this.props });
    if (m === "PATCH" && url.startsWith(`${DRIVE}/files/`)) {
      if (body.appProperties) this.stamps.push(body);
      Object.assign(this.props, body.appProperties);
      return json({ id: "x" });
    }
    if (m === "DELETE") {
      this.deleted.push(url.split("/files/")[1]!.split("?")[0]!);
      return json("");
    }
    if (m === "POST" && url.startsWith(UPLOAD)) return json({ id: "tmp" });
    if (m === "GET" && url.startsWith(`${SLIDES}/tmp?`)) return json({ slides: this.made.at(-1)!.map(() => ({ pageElements: [{ image: { contentUrl: "https://carried/img" } }] })) });
    if (m === "GET" && url.includes("fields=slides(objectId,pageElements)") && this.oldLinks) return json(this.oldLinks());
    if (m === "GET" && url.startsWith(SLIDES)) return json({ ...P, revisionId: String(this.rev), slides: this.slides ? this.slides() : this.live.map((o) => this.slide(o)) });
    if (m === "POST" && url.endsWith(":batchUpdate")) {
      const reqs: Req[] = body.requests;
      const required = body.writeControl?.requiredRevisionId;
      this.controls.push(required);
      if (required && required !== String(this.rev)) return json("400 revision conflict", 400);
      const kind = this.fails.pop();
      if (kind) return json(`400 Invalid requests[${reqs.findIndex((r) => kind in r)}].${kind}: There was a problem`, 400); // 断る要求の番号は、送った要求の中の位置
      if (this.failBatch?.(reqs)) return json("{}", 500);
      this.sent.push(reqs);
      if (!this.slides) for (const r of reqs) this.apply(r);
      this.rev++;
      return json({ writeControl: { requiredRevisionId: String(this.rev) } });
    }
    throw new Error(`知らない呼び出し: ${m} ${url}`);
  };
  slide(o: string) {
    return { objectId: o, slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: `${o}_sp` }, pageElements: [
      { objectId: `${o}_sp`, shape: { text: { textElements: [{ paragraphMarker: {} }, { textRun: { content: (this.notes[`${o}_sp`] ?? "") + "\n" } }] } } }] } } };
  }
  apply(r: Req) {
    const [k] = Object.keys(r), v = r[k!];
    if (k === "createSlide") this.live.push(v.objectId);
    else if (k === "deleteObject" && this.live.includes(v.objectId)) this.live.splice(this.live.indexOf(v.objectId), 1);
    else if (k === "insertText" || k === "deleteText") this.notes[v.objectId] = v.text ?? ""; // ノートの枠（<ページ>_sp）
    else if (k === "updateSlidesPosition") {
      this.live.splice(this.live.indexOf(v.slideObjectIds[0]), 1);
      this.live.splice(v.insertionIndex, 0, v.slideObjectIds[0]);
    }
  }
  clear() {
    this.sent.length = 0;
    this.made.length = 0;
  }
  client = new GoogleClient({ token: "t", err: () => {}, fetch: (url, init) => this.fetch(url, init) });
}

const PID = `tsgoogle-${process.pid}`;
const pptx = (g: FakeGoogle) => (paths: string[]) => { g.made.push(paths); return new Uint8Array([1]); };
const run = (g: FakeGoogle, d: BuildInput, o: Omit<Parameters<typeof build>[2], "client"> = {}) => build(PID, d, { make: pptx(g), client: g.client, ...o });
afterAll(() => rmSync(dirname(slidesPlacedPath(PID)), { recursive: true, force: true }));

describe("pages_of", () => {
  const make = (lead: string) => (d: FakeDeck) => {
    d.page("表紙");
    const s = d.page("見出し", { lead });
    d.text(s, "本文𝄞の太字\n2 段落目");
    d.label(s, "札");
    d.note(s, "ノート。");
    d.text(d.page("付録"), "出典: 前のページ", 2);
  };

  test("組むたびに変わる ID では変わらず、中身が変わったページと、そこへリンクするページだけが変わる", () => {
    const d = deckOf(make("リード"));
    const { hashes: h1, links } = indexPageRequests(d, resolvedReqs(d));
    const e = deckOf(make("リード"));
    expect(e.run).not.toBe(d.run); // 続けて作っても、ID の先頭は別
    const { hashes: h2 } = indexPageRequests(e, resolvedReqs(e));
    const f = deckOf(make("別のリード"));
    const { hashes: h3 } = indexPageRequests(f, resolvedReqs(f));
    expect(Object.values(h1)).toEqual(Object.values(h2));
    expect(links[d.slides[2]!]).toEqual(new Set([d.slides[1]!]));
    expect(Object.values(h1).map((a, i) => a === Object.values(h3)[i])).toEqual([true, false, false]);
    d.notes[d.slides[1]!] = "別のノート。";
    const { hashes: h4 } = indexPageRequests(d, resolvedReqs(d));
    expect(h4).toEqual(h1); // ノートはハッシュに入れない
  });

  test("1 ページの中でリンク先を入れ替えたら変わる。同じパス・同じ更新時刻のまま画像の中身を替えても変わる", () => {
    const t = mkdtempSync(join(tmpdir(), "pages_"));
    try {
      const img = join(t, "x.png");
      writeFileSync(img, "1");
      const swap = (a: number, b: number) => (d: FakeDeck) => {
        const s = d.page("S");
        d.text(s, "先 1", a);
        d.text(s, "先 2", b);
        d.image(s, img);
        d.page("二");
        d.page("三");
      };
      const hs = [swap(2, 3), swap(3, 2)].map((m) => { const e = deckOf(m); return indexPageRequests(e, resolvedReqs(e)).hashes[e.slides[0]!]; });
      expect(hs[0]).not.toBe(hs[1]);
      const st = statSync(img);
      writeFileSync(img, "2");
      utimesSync(img, st.atime, st.mtime);
      const e = deckOf(swap(2, 3));
      expect(indexPageRequests(e, resolvedReqs(e)).hashes[e.slides[0]!]).not.toBe(hs[0]!);
    } finally {
      rmSync(t, { recursive: true, force: true });
    }
  });

  test("記法を網羅した見本（fixtures/parity）: ページのハッシュが期待値（fixtures/slides/parity.json）と同じ（14pt の箇条書きの字下げ 7.0 と、行の切れ目の \\v を含む）", async () => {
    const l = await loadDeck(join(ROOT, "fixtures", "parity", "deck.json"), { copyright: "© Example", company: "Example", assetsDirs: [join(ROOT, "fixtures", "assets")] });
    await fixLines(join(ROOT, "tmp/fonts"), l); // build が送るのと同じ要求（書体のファイルで決めた行の切れ目に \v）
    const { hashes: digest } = indexPageRequests(l.deck, l.requests);
    matchFx("slides/parity.json", Object.fromEntries(Object.entries(l.deck.pageNames).map(([n, s]) => [n, digest[s]])));
  });
});

describe("build", () => {
  test("warm: 送る要求の中の wsrv.nl の URL を、重ねずに 1 回ずつ先に読む。ほかの URL は読まない。読めなくても進む", async () => {
    const u = "https://wsrv.nl/?url=https%3A%2F%2Fapi.iconify.design%2Ftabler%2Fdatabase.svg%3Fcolor%3D%2523303F47&output=png&w=512";
    const body = [{ createImage: { url: u } }, { createImage: { url: u } }, { createImage: { url: "https://x/a.png" } }];
    const got: string[] = [];
    expect(await warm(body, async (x) => { got.push(x); }, new GoogleClient())).toEqual([u]);
    expect(got).toEqual([u]);
    for (const f of [async () => { throw new TypeError("fetch failed"); }, async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); c.error(new Error("切れた")); } }))]) {
      const client = new GoogleClient({ fetch: f as GoogleClient["fetch"] }); // 事前の取得が途中で切れても、Google が画像を取る本来の処理へ進む
      expect(await warm(body, undefined, client)).toEqual([u]);
    }
  });

  test("warm は色の異なるアイコンと SVG の URL 画像・背景を読み、本文の URL は読まない", async () => {
    const l = await loadDeck({ apiVersion: "slides/v1", kind: "page", title: "画像", body: [
      { type: "icon", icon: "tabler:database", color: "TEXT", size: 0.5 },
      { type: "icon", icon: "tabler:database", color: "ACCENT", size: 0.5 },
      { type: "image", src: "https://example.com/a.svg?x=1&y=2", w: 2, h: 1, fit: "cover" },
    ] }, { copyright: "© Example", logWarnings: false });
    const background = "https://wsrv.nl/?url=background&output=png&w=1024";
    const seen: string[] = [];
    await warm([...l.requests,
      { insertText: { text: "https://wsrv.nl/?url=text" } },
      { updatePageProperties: { pageProperties: { pageBackgroundFill: { stretchedPictureFill: { contentUrl: background } } } } },
    ], async (url) => { seen.push(url); }, new GoogleClient());
    expect(seen).toHaveLength(4);
    expect(seen.filter((url) => new URL(url).searchParams.get("w") === "512")).toHaveLength(2);
    expect(seen.some((url) => new URL(url).searchParams.get("url") === "https://example.com/a.svg?x=1&y=2")).toBe(true);
    expect(seen).toContain(background);
    expect(seen.some((url) => url.includes("url=text"))).toBe(false);
  });

  test("手元の画像: 前に入れた URL と今の sourceUrl が同じ要素だけ、その contentUrl を使って運ばない", async () => {
    const t = mkdtempSync(join(tmpdir(), "build_"));
    const saved = existsSync(slidesPlacedPath(PID)) ? readFileSync(slidesPlacedPath(PID)) : null;
    try {
      const img = join(t, "x.png");
      writeFileSync(img, "png");
      const h = createHash("sha256").update("png").digest("hex").slice(0, 12);
      const oid = `r1_0002i${h}`;
      const g = new FakeGoogle();
      let image: Record<string, string> = {};
      g.slides = () => [{ objectId: "old", pageElements: [{ objectId: oid, image }] }];
      const made = () => g.sent.at(-1)!.flatMap((r) => ("createImage" in r ? [r.createImage] : []));
      const deck = () => deckOf((d) => d.image(d.page("画像"), img));
      for (const [record, url, src] of [[{ [oid]: "https://sent/before" }, "https://deck/img", "https://sent/before"], [{}, "https://carried/img", "https://sent/before"],
        [{ [oid]: "https://sent/other" }, "https://carried/img", "https://sent/before"], [{}, "https://carried/img", null]] as [Record<string, string>, string, string | null][]) { // 最後は、画面で上げた画像（sourceUrl がない）
        writePlaced(PID, record);
        image = { contentUrl: "https://deck/img", ...(src ? { sourceUrl: src } : {}) };
        g.clear();
        await run(g, deck(), { force: true });
        const nw = made();
        expect(nw.map((c) => [c.url, c.objectId.endsWith(`i${h}`)])).toEqual([[url, true]]);
        expect(g.made.length).toBe(url !== "https://deck/img" ? 1 : 0);
        expect(readPlaced(PID)).toEqual({ [nw[0].objectId]: url }); // 入れた URL を足し、消したページ（old）の ID の記録は落とす
      }
      // 使った URL を Google が読めなければ（その createImage が断られる）、運び直して 1 回だけ送り直す
      image = { contentUrl: "https://deck/img", sourceUrl: "https://sent/before" };
      writePlaced(PID, { [oid]: "https://sent/before" });
      g.clear();
      g.fails.push("createImage");
      await run(g, deck());
      expect(made().map((c) => c.url)).toEqual(["https://carried/img"]);
      expect(g.made.length).toBe(1);
      // ほかの失敗では運ばない
      writePlaced(PID, { [oid]: "https://sent/before" });
      g.clear();
      g.fails.push("createShape");
      expect(await fails(() => run(g, deck()))).toBeInstanceOf(ApiError);
      expect(g.made.length).toBe(0);
      // 記録を書けなくても、組んだリビジョンは残す（次の build が画面での修正と取り違えない）
      rmSync(slidesPlacedPath(PID), { force: true });
      mkdirSync(join(slidesPlacedPath(PID), "x"), { recursive: true }); // 記録のファイルの場所がフォルダ（書けない）
      g.stamps.length = 0;
      await run(g, deck());
      expect(g.stamps.length).toBe(1);
    } finally {
      rmSync(slidesPlacedPath(PID), { recursive: true, force: true });
      if (saved) writeFileSync(slidesPlacedPath(PID), saved);
      rmSync(t, { recursive: true, force: true });
    }
  });

  test("fit: cover の画像: ID のハッシュは本物の画像と枠の比、記録は置き換えた URL。同じ比なら使い回し、仮の画像は毎回運ぶ。置き換えの URL が読めなければ 1 回だけ運び直す", async () => {
    const t = mkdtempSync(join(tmpdir(), "build_"));
    const saved = existsSync(slidesPlacedPath(PID)) ? readFileSync(slidesPlacedPath(PID)) : null;
    try {
      const img = join(t, "photo.png"), wide = join(t, "4096x2304.png"), tall = join(t, "2304x4096.png");
      writeFileSync(img, "photo");
      writeFileSync(wide, "wide");
      writeFileSync(tall, "tall");
      const sha = (s: string) => createHash("sha256").update(s).digest("hex");
      const h = sha(sha("photo") + sha("wide")).slice(0, 12), other = sha(sha("photo") + sha("tall")).slice(0, 12);
      const g = new FakeGoogle();
      let els: any[] = [];
      g.slides = () => [{ objectId: "old", pageElements: els }];
      const deck = (ph = wide) => deckOf((d) => { const s = d.page("表紙"); d.text(s, "文字"); d.cover(s, img, ph); d.page("ほか"); });
      const sent = () => g.sent.at(-1)!;
      const ids = () => sent().flatMap((r) => ("createImage" in r ? [r.createImage.objectId] : []));
      // 1 回目: 本物と仮の画像の 2 枚を運び、記録には置き換えた URL を書く
      writePlaced(PID, {});
      g.clear();
      await run(g, deck(), { force: true });
      expect(g.made).toEqual([[img, wide]]);
      expect(ids()[0]!.endsWith(`i${h}`)).toBe(true);
      const rep = sent().find((r) => "replaceImage" in r)!.replaceImage, z = sent().find((r) => "updatePageElementsZOrder" in r)!.updatePageElementsZOrder;
      expect([rep.imageObjectId, z.pageElementObjectIds]).toEqual([ids()[0], [ids()[0]]]); // ID の振り直しが、置き換えと重なりの順にも効く
      expect(readPlaced(PID)).toEqual({ [ids()[0]!]: rep.url });
      // 2 回目: 置き換えたあとの sourceUrl が記録と同じなら、本物の画像は使い回し、仮の画像だけを運ぶ
      els = [{ objectId: `r1_0002i${h}`, image: { contentUrl: "https://deck/photo", sourceUrl: "https://sent/photo" } }];
      writePlaced(PID, { [`r1_0002i${h}`]: "https://sent/photo" });
      g.clear();
      await run(g, deck(), { force: true });
      expect(g.made).toEqual([[wide]]);
      expect(sent().find((r) => "replaceImage" in r)!.replaceImage.url).toBe("https://deck/photo");
      // 比の違う枠では使い回さない
      g.clear();
      writePlaced(PID, { [`r1_0002i${h}`]: "https://sent/photo" });
      await run(g, deck(tall), { force: true });
      expect(g.made).toEqual([[img, tall]]);
      expect(ids()[0]!.endsWith(`i${other}`)).toBe(true);
      // 使い回した URL を Google が読めなければ（replaceImage が断られる）、運び直して 1 回だけ送り直す
      writePlaced(PID, { [`r1_0002i${h}`]: "https://sent/photo" });
      g.clear();
      g.fails.push("replaceImage");
      await run(g, deck());
      expect(g.made).toEqual([[wide], [img]]);
      expect(sent().find((r) => "replaceImage" in r)!.replaceImage.url).toBe("https://carried/img");
      // 本物が URL の画像なら、ハッシュを付けず、記録も残さない
      writePlaced(PID, {});
      g.clear();
      await run(g, deckOf((d) => { d.cover(d.page("表紙"), "https://example.com/a.png", wide); }), { force: true });
      expect(ids()[0]).not.toMatch(/i[0-9a-f]{12}$/);
      expect(readPlaced(PID)).toEqual({});
    } finally {
      rmSync(slidesPlacedPath(PID), { recursive: true, force: true });
      if (saved) writeFileSync(slidesPlacedPath(PID), saved);
      rmSync(t, { recursive: true, force: true });
    }
  });

  test("fit: cover と背景の要求（replaceImage・updatePageElementsZOrder）も、持ち主のページに振り分ける。本物の画像だけを替えたページだけが変わる", () => {
    const t = mkdtempSync(join(tmpdir(), "pages_"));
    try {
      const a = join(t, "a.png"), ph = join(t, "ph.png");
      writeFileSync(a, "a");
      writeFileSync(ph, "ph");
      const make = (d: FakeDeck) => { d.text(d.page("ほか"), "x"); d.cover(d.page("背景"), a, ph); };
      const d = deckOf(make);
      const { owners: owner, hashes: h1 } = indexPageRequests(d, resolvedReqs(d));
      const reqs = resolvedReqs(d);
      expect(reqs.flatMap((r, i) => ("replaceImage" in r || "updatePageElementsZOrder" in r ? [owner[i]] : []))).toEqual([d.slides[1], d.slides[1]]);
      writeFileSync(a, "b");
      const e = deckOf(make);
      const { hashes: h2 } = indexPageRequests(e, resolvedReqs(e));
      expect(Object.values(h1).map((x, i) => x === Object.values(h2)[i])).toEqual([true, false]);
      const bad = deckOf((x) => { const s1 = x.page("1"), s2 = x.page("2"); const e1 = x.cover(s1, a, ph), e2 = x.cover(s2, a, ph);
        x.reqs.push({ updatePageElementsZOrder: { pageElementObjectIds: [e1, e2], operation: "SEND_TO_BACK" } }); });
      expect(() => indexPageRequests(bad, resolvedReqs(bad))).toThrow("across two pages");
    } finally {
      rmSync(t, { recursive: true, force: true });
    }
  });

  test("前に組んだページと同じハッシュのページは残し、変わったページだけを作って、古いページを消し、順をそろえる", async () => {
    const g = new FakeGoogle();
    const make = (lead: string) => (d: FakeDeck) => {
      d.page("表紙");
      const s = d.page("見出し", { lead });
      d.text(s, "本文");
      d.label(s, "札");
      d.note(s, "ノート。");
      d.text(d.page("付録"), "出典: 前のページ", 2);
    };
    const d = deckOf(make("リード")), f = deckOf(make("別のリード"));
    await run(g, d);
    const made = [...g.live];
    expect(made.length).toBe(3);
    expect(made.every((o) => PAGE_HASH.test(o))).toBe(true); // 初めては全部
    g.clear();
    await run(g, f); // 2 枚目のリードだけ変えた
    const nw = g.sent[0]!.flatMap((r) => ("createSlide" in r ? [r.createSlide.objectId] : []));
    expect(nw.length).toBe(2);
    expect(g.live).toEqual([made[0]!, ...nw]); // 2 枚目と、そこへリンクする 3 枚目を作り直し、古い 2 枚を消す
    expect(g.sent[0]!.find((r) => r.updateTextStyle?.style?.link)!.updateTextStyle.style.link).toEqual({ pageObjectId: nw[0] });
    expect(g.sent[0]!.some((r) => JSON.stringify(r).includes(made[0]!))).toBe(false); // 1 枚目には触らない
    g.clear();
    await run(g, deckOf(make("別のリード"))); // 変えていない
    expect(g.sent).toEqual([]); // ノートも書かない
    expect(g.live.length).toBe(3);
    const nd = deckOf(make("別のリード"));
    nd.notes[nd.slides[1]!] = "台本。[short pause]";
    const out = await run(g, nd); // ノートだけ変えた
    expect(out.notes_rewritten).toEqual([2]); // 残したページのノートを書き換えたら出す
    expect(g.sent.at(-1)!.map((r) => Object.keys(r))).toEqual([["deleteText"], ["insertText"], ["updateTextStyle"]]);
    expect(g.notes[g.live[1] + "_sp"]).toBe("台本。[short pause]");
    expect(g.sent.some((rs) => rs.some((r) => "createSlide" in r))).toBe(false); // ページは作り直さない
    expect(g.live.length).toBe(3);
    const gd = deckOf((x) => { make("別のリード")(x); x.slides.unshift(x.slides.splice(1, 1)[0]!); }); // 2 枚目を先頭に（1 枚目の扱いとリンク先が変わる）
    await run(g, gd);
    const { hashes: hg } = indexPageRequests(gd, resolvedReqs(gd));
    expect(g.live.map((o) => PAGE_HASH.exec(o)![1])).toEqual(gd.slides.map((s) => hg[s])); // デッキの順がページのファイルの順
    g.clear();
    await run(g, f, { force: true });
    expect(g.sent[0]!.filter((r) => "createSlide" in r).length).toBe(3); // --force は全部
    expect(g.live.length).toBe(3);

    const twin = (n: number, to: number) => (x: FakeDeck) => { // 1 枚目から、中身の同じ n 枚のうち to 枚目へリンクする
      x.text(x.page("S"), "出典: 先", to);
      for (let i = 0; i < n; i++) x.page("同じ");
    };
    const noted = (text: string) => (x: FakeDeck) => x.note(x.page("ノートだけ"), text); // 本文は同じで、ノートだけを変える
    await run(g, deckOf(noted("前のノート。")), { force: true });
    for (const [text, want] of [["前のノート。", []], ["手元で直したノート。", [1]]] as [string, number[]][]) {
      const got = await previewBuild(PID, deckOf(noted(text)), null, null, undefined, { client: g.client });
      expect(got.notes).toEqual(want); // ノートはページのハッシュに入らないので、rebuild でなく notes に出る
      expect(got.rebuild).toEqual([]);
    }
    await run(g, deckOf(twin(2, 3)), { force: true });
    let first = g.live[0];
    g.clear();
    await run(g, deckOf(twin(1, 2))); // 3 枚目を消し、2 枚目へリンクし直す（S のハッシュは変わらない）
    const link = g.sent.flat().find((r) => r.updateTextStyle?.style?.link)!.updateTextStyle.style.link;
    expect(g.live[0]).not.toBe(first!);
    expect(link).toEqual({ pageObjectId: g.live[1] }); // S を作り直し、残ったページを指す
    expect(g.live.length).toBe(2);
  });

  test("ファイルを選んで組む: 選んだページだけを作り直し、選んでいないページは中身が変わっていても前のスライドを残す", async () => {
    const g = new FakeGoogle();
    // JSON のページ（p1.json …）の代わり: 名前 → タイトル・ノート・リンク先。spec() が deck.json の並びのデッキを作る
    type Def = { title: string; note?: string; link?: string };
    const files: Record<string, Def> = {};
    const page = (n: string, title: string) => { files[n] = { title, note: "ノート。" }; };
    const spec = () => deckOf((d) => {
      for (const n of ["p1", "p2", "p3"]) {
        const f = files[n]!;
        const s = d.page(f.title, { name: n, ...(f.note !== undefined ? { note: f.note } : {}) });
        if (f.link) d.text(s, `${f.link} へ`, f.link);
      }
    });
    const pick = (ns: number[], dk: BuildInput) => pickPages(ns, dk).only;
    for (const n of ["p1", "p2", "p3"]) page(n, `${n} の前`);
    await run(g, spec(), { force: true });
    let before = [...g.live];
    expect(before.map((o) => PAGE_KEY.exec(o)![1])).toEqual(["p1", "p2", "p3"].map(pageKey));
    page("p2", "p2 の後");
    page("p3", "p3 の後");
    let dk = spec();
    g.props[STAMP] = "画面で直した"; // guard が「画面で直されている」と見る
    let got = await previewBuild(PID, dk, null, pick([2], dk), undefined, { client: g.client });
    g.props[STAMP] = g.driveRevision;
    expect(got).toMatchObject({ rebuild: [2], frozen: [3], kept: 1, screen: ["manual edits since the last build"], notes: [] });
    files.p1!.note = "選んでいない。";
    dk = spec();
    await run(g, dk, { only: pick([2], dk) });
    expect(g.live[0]).toBe(before[0]!);
    expect(g.live[2]).toBe(before[2]!);
    expect(g.live[1]).not.toBe(before[1]!);
    expect(PAGE_KEY.exec(g.live[1]!)![1]).toBe(pageKey("p2"));
    expect(g.notes[g.live[0] + "_sp"]).toBe("ノート。"); // 選んでいないページは、ノートも前のまま
    delete files.p3!.note; // キーを消したノート
    got = await previewBuild(PID, spec(), null, null, undefined, { client: g.client });
    expect(got.notes).toEqual([1, 3]); // 組んでいないノートの直し（選ばずに残したページ・キーを消したページは空のノートと比べる）
    page("p3", "p3 の後");
    page("p1", "p1 の前");
    expect((await fails(async () => pick([4], dk))).message).toContain("--pages 4: the deck has 3 pages");
    expect(pick([3, 1, 2], dk)).toEqual(new Set(["p1", "p2", "p3"]));
    // 選んでいないページは、中身の同じページへのリンクを持っていても前のまま（twins の作り直しは、作り直すページにだけ当てる）
    files.p1 = { title: "p1 の前", note: "ノート。", link: "p2" };
    page("p2", "同じ");
    page("p3", "同じ");
    await run(g, spec(), { force: true });
    before = [...g.live];
    dk = spec();
    await run(g, dk, { only: pick([3], dk) });
    expect(g.live).toEqual(before); // 変えていない p1
    files.p1!.title = "p1 の後";
    dk = spec();
    await run(g, dk, { only: pick([3], dk) });
    expect(g.live).toEqual(before); // 変えた p1 も
    // 前のまま残すページは、前の中身のリンク（デッキから読む）で見る: 前の p1 は p3 へリンクしていて、p3 を作り直すと p1 も作り直す
    page("p3", "p3 だけ");
    await run(g, spec(), { force: true });
    before = [...g.live];
    files.p1!.title = "p1 をまた直した";
    page("p3", "p3 を直した");
    g.oldLinks = () => ({ slides: [{ objectId: before[0], pageElements: [{ shape: { text: { textElements: [{ textRun: { style: { link: { pageObjectId: before[2] } } } }] } } }] }] });
    dk = spec();
    await run(g, dk, { only: pick([3], dk) });
    g.oldLinks = null;
    expect(g.live[0]).not.toBe(before[0]!);
    expect(g.live[1]).toBe(before[1]!);
    expect(g.live[2]).not.toBe(before[2]!);
    // 同じ中身のページがあっても、選んでいないページは前のスライドのまま（ハッシュで先に取られない）
    page("p1", "p1 だけの");
    page("p2", "同じ");
    page("p3", "同じ");
    await run(g, spec(), { force: true });
    before = [...g.live];
    page("p2", "p2 を直している");
    dk = spec();
    expect((await previewBuild(PID, dk, null, pick([1], dk), undefined, { client: g.client })).frozen).toEqual([2]);
    await run(g, dk, { only: pick([1], dk) });
    expect(g.live).toEqual(before);
    // ノートだけ違う同じ見た目のページへのリンク: 組み直すたびにリンク元を作り直さない。リンク先を替えたら作り直す
    const linker = (to: string) => { files.p1 = { title: "p1", note: "ノート。", link: to }; };
    linker("p2");
    files.p2 = { title: "同じ", note: "2 枚目のノート。" };
    files.p3 = { title: "同じ", note: "3 枚目のノート。" };
    await run(g, spec(), { force: true });
    before = [...g.live];
    g.clear();
    await run(g, spec());
    expect(g.live).toEqual(before);
    expect(g.sent.some((rs) => rs.some((r) => "createSlide" in r))).toBe(false);
    linker("p3");
    await run(g, spec());
    expect(g.live[0]).not.toBe(before[0]!);
    expect(g.live.slice(1)).toEqual(before.slice(1));
    // テーマを書いたあとでページを組めずに止まっても、次の build が自分の書き込みを画面での修正と取り違えない（書いたすぐあとにリビジョンを残す）
    g.stamps.length = 0;
    g.failBatch = (reqs) => !reqs.some((r) => r.updatePageProperties?.objectId === "M");
    expect(await fails(() => run(g, spec(), { theme: ["navy", { INVERSE: "000000", font: "M PLUS 2" }] }))).toBeInstanceOf(ApiError);
    g.failBatch = null;
    expect(g.stamps).toEqual([{ appProperties: { [STAMP]: g.driveRevision } }]);
    const e = await fails(async () => pickPages([1], deckOf((x) => { x.page("pages.py の"); })));
    expect(e).toBeInstanceOf(KumuError);
    expect(e.message).toContain("p1 has no page file and cannot be selected with --pages");
  });

  test("組んだ composer の名前を残し、違う composer は --force で全ページを組むまで止める。途中で止まれば組み替え中の印が残る", async () => {
    const g = new FakeGoogle();
    const d = deckOf((x) => { x.page("原稿"); });
    await run(g, d);
    expect(g.props.kumu_slide_composer).toBe("default"); // キーのないデッキは default で組んだものとして比べ、組んだら名前を書く
    expect(g.stamps.length).toBe(1); // リビジョンと同じ書き込み
    const sq = Object.assign(deckOf((x) => { x.page("四角の原稿"); }), { composer: "acme-square" });
    expect((await previewBuild(PID, sq, null, null, undefined, { client: g.client })).composer).toEqual({ from: "default", to: "acme-square" });
    expect((await previewBuild(PID, d, null, null, undefined, { client: g.client })).composer).toBeUndefined();
    g.clear();
    g.stamps.length = 0;
    await expect(run(g, sq)).rejects.toThrow("rebuild the entire deck with --force");
    await expect(run(g, sq, { force: true, only: new Set(["p1"]) })).rejects.toThrow("for selected pages");
    expect(g.sent).toEqual([]);
    expect(g.stamps).toEqual([]);
    g.failBatch = () => true;
    expect(await fails(() => run(g, sq, { force: true }))).toBeInstanceOf(ApiError);
    g.failBatch = null;
    expect(g.props.kumu_slide_composer).toBe("!acme-square"); // 混ざったかもしれないデッキを、どちらかの名前で記録しない
    await expect(run(g, d)).rejects.toThrow("The switch to composer \"acme-square\" was interrupted");
    await run(g, sq, { force: true });
    expect(g.props.kumu_slide_composer).toBe("acme-square");
    g.clear();
    await run(g, sq); // 同じ composer なら今までどおり
  });

  test("旧キー kumu_components だけを持つデッキは default とみなし、composer 指定なら止まり、省けば default で組む", async () => {
    const g = new FakeGoogle();
    const d = deckOf((x) => { x.page("原稿"); });
    await run(g, d);
    delete g.props.kumu_slide_composer;
    g.props.kumu_components = "acme-square";
    const sq = Object.assign(deckOf((x) => { x.page("原稿"); }), { composer: "acme-square" });
    await expect(run(g, sq)).rejects.toThrow("rebuild the entire deck with --force");
    await run(g, d);
    expect(g.props.kumu_slide_composer).toBe("default");
  });

  test("composer 変更の plan は同じ内容でも全ページの再構築とページ選択の制約を示す", async () => {
    const g = new FakeGoogle();
    const d = deckOf((x) => { x.page("同じ原稿"); x.page("同じ次のページ"); });
    await run(g, d);
    const before = [...g.live];
    const sq = Object.assign(deckOf((x) => { x.page("同じ原稿"); x.page("同じ次のページ"); }), { composer: "acme-square" });
    const normal = await previewBuild(PID, d, null, null, undefined, { client: g.client });
    expect(normal.kept).toBe(2);
    expect(normal.rebuild).toEqual([]);
    for (const last of ["default", "!acme-square"]) {
      g.props.kumu_slide_composer = last;
      const plan = await previewBuild(PID, sq, null, null, undefined, { client: g.client });
      expect(plan.composer).toEqual({ from: last, to: "acme-square" });
      expect(plan.kept).toBe(0);
      expect(plan.rebuild).toEqual([1, 2]);
      expect(plan.remove).toBe(2);
      const selected = await previewBuild(PID, sq, null, new Set(["p1"]), undefined, { client: g.client });
      expect(selected.rebuild).toEqual([1, 2]);
      expect(selected.frozen).toEqual([]);
      expect(selected.screen.join()).toContain("for selected pages");
    }
    expect(g.live).toEqual(before);
    await run(g, sq, { force: true });
    expect(g.live.every((id, i) => id !== before[i])).toBe(true);
  });

  test("画面での修正とコメントがあれば止まり、--force なら止まらない", async () => {
    const g = new FakeGoogle();
    const d = deckOf((x) => { x.page("一"); });
    await run(g, d);
    g.props[STAMP] = "画面で直した";
    const e = await fails(() => run(g, deckOf((x) => { x.page("二"); })));
    expect(e).toBeInstanceOf(KumuError);
    expect(e.message).toStartWith("Rebuilding would overwrite manual edits and detach comments: manual edits since the last build");
    g.clear();
    await run(g, deckOf((x) => { x.page("二"); }), { force: true });
    expect(g.sent[0]!.filter((r) => "createSlide" in r).length).toBe(1);
  });
});

test("通常 build は遅延中の共同編集を上書きせず、stale snapshot を使わない", async () => {
  const g = new FakeGoogle();
  g.live = ["collaborator"];
  const deck = deckOf((d) => d.page("新しいページ"));
  const result = await run(g, deck, { p: { ...P, revisionId: "stale", slides: [] } });
  expect(result.removed).toBe(1);
  expect(g.controls[0]).toBe("1");
  expect(g.stamps.length).toBe(1);
  const h = new FakeGoogle();
  h.live = ["keep-edit"];
  const original = h.fetch;
  h.client.fetch = async (url, init) => {
    // guard と計画が終わった後、最初の書き込みの直前に編集する。
    if (init.method === "POST" && url.endsWith(":batchUpdate")) h.rev++;
    return original(url, init);
  };
  await expect(run(h, deck)).rejects.toThrow("revision conflict");
  expect(h.live).toEqual(["keep-edit"]);
  expect(h.stamps.length).toBe(0);
});

for (const [step, endpoint] of [["取得", NOTES_FIELDS], ["書き込み", ":batchUpdate"]] as const) {
  test(`ページ更新後にノートの${step}に失敗しても、次の公開でノートだけを反映できる`, async () => {
    const g = new FakeGoogle();
    await run(g, deckOf(d => d.page("変更前")));
    g.clear();
    const deck = deckOf(d => d.note(d.page("変更後"), "ノート"));
    g.client.fetch = async (url, init) => g.sent.length && url.endsWith(endpoint) ? json("失敗", 403) : g.fetch(url, init);
    await expect(run(g, deck)).rejects.toBeInstanceOf(ApiError);
    g.client.fetch = g.fetch;
    expect(g.stamps.at(-1)).toEqual({ appProperties: { [STAMP]: g.driveRevision } });
    const plan = await previewBuild(PID, deck, null, null, undefined, { client: g.client });
    expect(plan).toMatchObject({ screen: [], rebuild: [], notes: [1] });
    expect(await run(g, deck)).toMatchObject({ rebuilt: [], notes_rewritten: [1] });
    expect(g.notes[g.live[0] + "_sp"]).toBe("ノート");
  });
}

test("theme・ページ・ノートの書き込みはリビジョンを引き継ぎ、共同編集をstampしない", async () => {
  const g = new FakeGoogle();
  const deck = deckOf((d) => { const s = d.page("ページ"); d.notes[s] = "ノート"; });
  await run(g, deck, { theme: ["navy", { INVERSE: "000000", font: "M PLUS 2" }] });
  expect(g.controls).toEqual(["1", "2", "3"]);
  const h = new FakeGoogle();
  const fetch = h.fetch;
  h.client.fetch = async (url, init) => {
    if (url.endsWith("?fields=revisionId")) h.rev++; // Drive を読んでから照合するまでに編集する
    return fetch(url, init);
  };
  await expect(run(h, deck)).rejects.toThrow("Concurrent edits");
  expect(h.stamps.length).toBe(0);
});

test("アイコン確認は親フォルダを作り、2 回目は HEAD せず、保存できなくても続ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-verified-"));
  let heads = 0;
  const client = new GoogleClient({ fetch: async (_url, init) => {
    expect(init.method).toBe("HEAD");
    heads++;
    return new Response("", { status: 200 });
  } });
  try {
    const file = join(dir, "nested", "icons", "verified.txt");
    await checkIcons(["tabler:database"], undefined, client, file);
    expect(readFileSync(file, "utf8")).toBe("tabler:database\n");
    await checkIcons(["tabler:database"], undefined, client, file);
    expect(heads).toBe(1);
    await checkIcons(["tabler:database"], undefined, client, join(file, "blocked"));
    expect(heads).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
