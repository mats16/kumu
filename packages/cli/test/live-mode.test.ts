// kumu live の HTTP API・SSE・セキュリティガード・Undo のテスト。
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { prepareDeck } from "@kumu/slides-google/prepare-deck";
import { svgToPng, type FontFile } from "@kumu/render/raster";
import { evaluateVariants } from "../src/variants/evaluate.ts";
import { inspectTarget } from "../src/variants/target.ts";
import { liveInbox, liveNext, pollLiveFeedback } from "../src/live-feedback.ts";
import { firstSession, japaneseHome, liveEvents, startLive } from "./live-server.ts";

const startServer = (script: string) => startLive([script], { script: true });

function writeDeck(dir: string) {
  const deck = join(dir, "deck.json"), p1 = join(dir, "p01.json"), theme = join(dir, "t.json");
  writeFileSync(theme, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", colors: { ACCENT: "0055CC" } }, null, 2) + "\n");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "Live試験", theme_file: "./t.json", pages: ["p01.json"] }, null, 2) + "\n");
  writeFileSync(p1, JSON.stringify({
    apiVersion: "slides/v1",
    kind: "page",
    title: "Live 検証",
    body: [{
      type: "row",
      items: [
        { type: "card", title: "案A", text: "特徴A" },
        { type: "card", title: "案B", text: "特徴B" },
      ],
    }],
  }, null, 2) + "\n");
  return { deck, p1, theme };
}

test.each(["ja", "en"])("Live の言語が %s でも CLI の案内と受信エラーは英語で原稿の名前はそのまま", async (language) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-language-"));
  try {
    writeFileSync(join(dir, "config.json"), JSON.stringify({ display_language: language }));
    const file = join(dir, "原稿.json");
    writeFileSync(file, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "確認" }));
    const server = await startLive(["live", file, "--no-open", "--feedback"], { home: dir });
    try {
      const [started] = await server.waitLines(1);
      expect(server.stderr).toContain(`${started.url} (watching ${file})`);
      expect(started.next).toStartWith("Keep kumu live running.");
      await expect(pollLiveFeedback(started.url, dir, "abcdef123456")).rejects.toThrow("Instruction not found");
    } finally { await server.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("kumu live: inspect・variants・selection・proposal(+wait)・apply・undo とセキュリティガードが動作する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-api-"));
  try {
    const { deck, p1, theme } = writeDeck(dir);
    const originalText = readFileSync(p1, "utf8");
    chmodSync(p1, 0o600);
    const srv = await startServer(`
      import { main } from ${JSON.stringify(join(import.meta.dir, "../src/slides.ts"))};
      await main(["live", ${JSON.stringify(deck)}, "--port", "0", "--no-open", "--feedback", "--copyright", "© Example"]);
    `);
    try {
      // 0. 起動の 1 行（標準出力の JSON）は、次に打つ live-poll を URL と保存先を埋めて示す
      const [started] = await srv.waitLines(1);
      expect(started.url).toBe(srv.origin + "/slides");
      expect(started.next).toContain(`kumu live-poll ${srv.url} --out ${liveInbox(srv.url)}`);
      expect(started.next).toContain("background");

      // 1. 画面の殻と、組んだデッキ（session）。書体は埋め込まず Google Fonts から読む（保存のたびに書体を圧縮しない）
      const shell = await fetch(srv.url);
      expect(await shell.text()).toContain('<script src="/assets/live.js"></script>');
      expect(shell.headers.get("content-security-policy")).toContain("script-src 'self'");
      expect(shell.headers.get("content-security-policy")).toContain("font-src https://fonts.gstatic.com");
      expect(await (await fetch(`${srv.origin}/assets/live.js`)).text()).toContain("スライドショー");
      const session = await firstSession(srv.url);
      expect(session).toMatchObject({ kind: "slides", file: deck, error: "", input: { webFonts: true } });
      expect(session.input.deck.pages.length).toBe(1);

      // 2. 通信の確認: 別 Origin (403)・不正 Host (403、ページと SSE も)・非 JSON Content-Type (415)
      expect((await fetch(`${srv.origin}/api/slides/selection`, { method: "PUT", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
      expect((await fetch(`${srv.origin}/api/slides/selection`, { method: "PUT", headers: { "content-type": "text/plain" }, body: "{}" })).status).toBe(415);
      for (const path of ["/slides", "/api/slides/events", "/assets/live.js"]) expect((await fetch(`${srv.origin}${path}`, { headers: { host: "evil.example" } })).status).toBe(403);
      expect((await fetch(`${srv.origin}/api/live/state`)).status).toBe(404);
      // スライドの live には Canvas の API がない
      expect((await fetch(`${srv.origin}/api/canvas/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);

      // 3. inspect（パンくずとテーマ保護）
      const ins = await (await fetch(`${srv.origin}/api/slides/inspect?file=${encodeURIComponent(p1)}&pointer=${encodeURIComponent("/body/0/items/0")}&page=1`)).json() as { editable: boolean; baseHash: string; ancestors: { pointer: string }[]; elements: string[] };
      expect(ins.editable).toBe(true);
      expect(ins.ancestors.map((a) => a.pointer)).toEqual(["", "/body/0", "/body/0/items/0"]);
      // 画面は、type を持つ要素の場所だけを選べる単位にする（グラフの棒などデータの行は選ばない）
      expect(ins.elements).toEqual(["/body/0", "/body/0/items/0", "/body/0/items/1"]);

      const themeIns = await (await fetch(`${srv.origin}/api/slides/inspect?file=${encodeURIComponent(theme)}&pointer=&page=1`)).json() as { editable: boolean };
      expect(themeIns.editable).toBe(false);

      // 4. variants を省いた提案は、組み込みの変換で作る（画面で要素を選んだとき）。開いている案は state で届く
      const events = await liveEvents(srv.url);
      const made = await (await fetch(`${srv.origin}/api/slides/proposals`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", page: 1 }),
      })).json() as { id: string; variants: { id: string }[] };
      expect(made.variants.length).toBeGreaterThanOrEqual(2);
      const opened = await events.next("state", (st) => st.proposal?.id === made.id);
      expect(opened.proposal.variants[0].svg).toContain("<svg");
      expect(opened.proposal.fonts).toBeUndefined(); // 画面は Google Fonts から読むので、書体を送らない
      const varRes = { proposalId: made.id };

      // 5. 選択の保存と取得（データの行を指しても、type を持ついちばん近い要素に上げる）
      await fetch(`${srv.origin}/api/slides/selection`, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0/items/0/text", page: 1, prompt: "表にして比較" }),
      });
      const sel = await (await fetch(`${srv.origin}/api/slides/selection`)).json() as { selection: { prompt: string; pointer: string } };
      expect(sel.selection.prompt).toBe("表にして比較");
      expect(sel.selection.pointer).toBe("/body/0/items/0");
      // 別の要素を選ぶと、前の案は閉じる
      expect((await events.next("state", (st) => st.selection?.pointer === "/body/0/items/0")).proposal).toBeNull();
      await events.close();

      // メモは上書きされる選択状態とは別にキューへ入り、実際の CLI が画像とともに受信する。
      const postFeedback = (body: object) => fetch(`${srv.origin}/api/slides/feedback`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const request = { proposalId: varRes.proposalId, variantId: "original", prompt: "カードがわかりやすいかな",
        comments: [{ x: 0.25, y: 0.4, text: "ここを強調" }], strokes: [[{ x: 0.2, y: 0.3 }, { x: 0.4, y: 0.5 }]] };
      expect((await postFeedback({ ...request, comments: [{ x: 2, y: 0, text: "範囲外" }] })).status).toBe(400);
      expect((await postFeedback({ ...request, variantId: "missing" })).status).toBe(400);
      const queued = await (await postFeedback(request)).json() as { id: string; status: string };
      expect(queued.status).toBe("queued");
      expect(readFileSync(p1, "utf8")).toBe(originalText);
      expect(statSync(p1).mode & 0o777).toBe(0o600);
      const outDir = join(dir, "feedback");
      const cli = Bun.spawn([process.execPath, "packages/cli/src/cli.ts", "live-poll", srv.url, "--out", outDir], {
        cwd: join(import.meta.dir, "../../.."), stdout: "pipe", stderr: "pipe",
      });
      const output = await new Response(cli.stdout).text();
      const cliError = await new Response(cli.stderr).text();
      expect(await cli.exited, cliError).toBe(0);
      const received = JSON.parse(output) as { id: string; status: string; prompt: string; comments: unknown[]; strokes: unknown[]; imagePath: string; feedbackPath: string; variantId: string; next: string };
      expect(received.id).toBe(queued.id);
      expect(received.status).toBe("received");
      // 次に打つ ack と、続けて待つコマンドを、実際の URL・id・フォルダで示す。指示は利用者が画面で書いたもの
      expect(received.next).toContain(`kumu live-poll ${srv.url} --ack ${queued.id}`);
      expect(received.next).toContain(`kumu live-poll ${srv.url} --out ${outDir}`);
      expect(received.next).toContain("user's prompt");
      expect(received.prompt).toBe(request.prompt);
      expect(received.comments).toEqual(request.comments);
      expect(received.strokes).toEqual(request.strokes);
      expect(received.variantId).toBe("original");
      expect(readFileSync(received.imagePath).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(JSON.parse(readFileSync(received.feedbackPath, "utf8")).id).toBe(queued.id);
      const getFeedback = () => fetch(`${srv.origin}/api/slides/feedback/next`).then((r) => r.json()) as Promise<{ feedback: { id: string; status: string } | null }>;
      expect((await getFeedback()).feedback).toMatchObject({ id: queued.id, status: "received" });
      // ack するまで再取得でき、完了後に次の指示を返す。
      const second = await (await postFeedback({ ...request, prompt: "二つ目" })).json() as { id: string };
      expect((await getFeedback()).feedback?.id).toBe(queued.id);
      const ack = Bun.spawn([process.execPath, "packages/cli/src/cli.ts", "live-poll", srv.url, "--ack", queued.id, "--out", outDir], { stdout: "pipe", stderr: "pipe" });
      const acked = JSON.parse(await new Response(ack.stdout).text());
      expect(await ack.exited).toBe(0);
      expect(acked).toMatchObject({ id: queued.id, status: "completed" });
      expect(acked.next).toContain(`kumu live-poll ${srv.url} --out ${outDir}`);
      expect((await getFeedback()).feedback?.id).toBe(second.id);
      await fetch(`${srv.origin}/api/slides/feedback/${second.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "completed" }) });
      expect((await getFeedback()).feedback).toBeNull();
      const waiting = fetch(`${srv.origin}/api/slides/feedback/next?wait=1`).then((r) => r.json()) as Promise<{ feedback: { id: string } }>;
      await Bun.sleep(25);
      const third = await (await postFeedback({ ...request, prompt: "待受へ届く" })).json() as { id: string };
      expect((await waiting).feedback.id).toBe(third.id);

      // 6. エージェント提案投入 + ?wait=1 ロングポール + Apply で即解決
      const prop = await (await fetch(`${srv.origin}/api/slides/proposals`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          target: "p01.json#/body/0",
          title: "エージェント案",
          variants: [
            { id: "tbl", label: "表で比較", value: { type: "table", rows: [["案", "特徴"], ["案A", "特徴A"], ["案B", "特徴B"]] } },
          ],
        }),
      })).json() as { id: string; baseHash: string; status: string };
      expect(prop.status).toBe("pending");

      const waitPromise = fetch(`${srv.origin}/api/slides/proposals/${prop.id}?wait=1&timeout=5000`).then((r) => r.json());
      await Bun.sleep(50);

      // 壊れた JSON の apply は 400 で弾き、ファイル無傷
      const badApply = await fetch(`${srv.origin}/api/slides/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", value: { type: "nope" }, baseHash: prop.baseHash }),
      });
      expect(badApply.status).toBe(400);
      expect(readFileSync(p1, "utf8")).toBe(originalText);
      expect(statSync(p1).mode & 0o777).toBe(0o600);

      // テーマファイルへの apply は 403
      const themeApply = await fetch(`${srv.origin}/api/slides/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: theme, pointer: "", value: {}, baseHash: "sha256:00" }),
      });
      expect(themeApply.status).toBe(403);

      const patch = {
        file: p1, pointer: "/body/0",
        value: { type: "table", rows: [["案", "特徴"], ["案A", "特徴A"], ["案B", "特徴B"]] },
        baseHash: prop.baseHash, proposalId: prop.id, variantId: "tbl",
      };
      const adopt = (overrides: object = {}) => fetch(`${srv.origin}/api/slides/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...patch, ...overrides }),
      });
      for (const overrides of [{ proposalId: made.id }, { proposalId: undefined }, { variantId: undefined }, { variantId: "original" },
        { variantId: "missing" }, { pointer: "/body/0/items/0" }, { value: { type: "text", text: "すり替え" } }]) {
        expect((await adopt(overrides)).status).toBe(409);
      }
      expect(readFileSync(p1, "utf8")).toBe(originalText);
      // 正常 Apply → ファイル書き戻し＋ロングポール解決
      const okApply = await (await adopt()).json() as { ok: boolean; undoId: string };
      expect(okApply.ok).toBe(true);
      expect(statSync(p1).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(p1, "utf8")).body[0].type).toBe("table");

      const waited = await waitPromise as { status: string; acceptedVariantId: string };
      expect(waited.status).toBe("accepted");
      expect(waited.acceptedVariantId).toBe("tbl");

      // 古い baseHash での再 apply は 409 Conflict
      const stale = await fetch(`${srv.origin}/api/slides/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", value: { type: "text", text: "x" }, baseHash: prop.baseHash }),
      });
      expect(stale.status).toBe(409);

      // 7. Undo で元ファイルへ復元
      const undo = await (await fetch(`${srv.origin}/api/slides/undo`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ undoId: okApply.undoId }),
      })).json() as { ok: boolean };
      expect(undo.ok).toBe(true);
      expect((await adopt()).status).toBe(409);
      expect(readFileSync(p1, "utf8")).toBe(originalText);
      expect(statSync(p1).mode & 0o777).toBe(0o600);

      // 8. 原稿を外で直すと、そのファイルを指す選択と案を外す（関係のないファイルの保存では外さない）
      const watch = await liveEvents(srv.url);
      await fetch(`${srv.origin}/api/slides/selection`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ file: p1, pointer: "/body/0", page: 1 }) });
      await watch.next("state", (st) => st.selection?.pointer === "/body/0");
      writeFileSync(join(dir, "notes.json"), "{}");
      writeFileSync(p1, originalText.replace("Live 検証", "Live 検証（直した）"));
      await watch.next("session", (ss) => JSON.stringify(ss.input.deck).includes("直した"));
      expect((await (await fetch(`${srv.origin}/api/slides/selection`)).json()).selection).toBeNull();
      await watch.close();
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);


test("比較案でだけ使う画像・コードの変更は、監視前の採用も、再描画後の待ち受けも止める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-inputs-"));
  const assets = mkdtempSync(join(tmpdir(), "kumu-live-images-"));
  const { deck, p1 } = writeDeck(dir), before = readFileSync(p1, "utf8");
  const image = join(assets, "shared.png"), code = join(dir, "snippet.txt");
  const png = (name: string) => readFileSync(join(import.meta.dir, "../../../fixtures/parity/img", name + ".png"));
  writeFileSync(image, png("wide"));
  writeFileSync(code, "old");
  const srv = await startLive(["live", deck, "--feedback", "--port", "0", "--no-open"], { home: japaneseHome(dir) });
  try {
    const api = srv.origin + "/api/slides/";
    const post = (path: string, body: object) => fetch(api + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const variants = [
      { id: "code", label: "例", value: { type: "code", src: code } },
      { id: "img", label: "図", value: { type: "image", src: image, w: 2, h: 1 } },
    ];
    const propose = async () => {
      const p = await (await post("proposals", { target: "p01.json#/body/0", variants })).json();
      expect(p.variants).toHaveLength(2);
      return p;
    };
    const first = await propose();
    writeFileSync(code, "new");
    const ids = { proposalId: first.id, variantId: "code" };
    expect((await post("apply", { ...ids, file: first.file, pointer: first.pointer, baseHash: first.baseHash, value: variants[0]!.value })).status).toBe(409);
    expect((await post("feedback", { ...ids, prompt: "確認" })).status).toBe(409);
    expect(readFileSync(p1, "utf8")).toBe(before);
    const second = await propose();
    const events = await liveEvents(srv.url);
    await events.next("session");
    writeFileSync(deck, readFileSync(deck, "utf8") + "\n");
    await events.next("session");
    await events.close();
    const status = (query = "") => fetch(api + "proposals/" + second.id + query).then((r) => r.json());
    expect((await status()).status).toBe("pending");
    writeFileSync(image, png("light"));
    expect((await status("?wait=1&timeout=5000")).status).toBe("discarded");
  } finally {
    await srv.stop();
    for (const folder of [dir, assets]) rmSync(folder, { recursive: true, force: true });
  }
}, 30_000);

test("原案に章番号の指定があっても、章を継承する別案には章扉の変更が影響する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-chapter-"));
  const { deck, p1 } = writeDeck(dir), p2 = join(dir, "p02.json");
  const page = { apiVersion: "slides/v1", kind: "page", title: "本文" };
  const chapter = (num: string) => writeFileSync(p1, JSON.stringify({ ...page, type: "divider", num }));
  const original = JSON.stringify({ ...page, kicker: { placement: "corner", num: "40" } });
  chapter("01");
  writeFileSync(p2, original);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "章", pages: ["p01.json", "p02.json"] }));
  const srv = await startLive(["live", deck, "--composer", "sharp", "--port", "0", "--no-open"], { home: japaneseHome(dir) });
  try {
    const post = (path: string, body: object) => fetch(srv.origin + "/api/slides/" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const candidate = { id: "inherit", label: "章を継承", value: page };
    const p = await (await post("proposals", { target: "p02.json", variants: [candidate] })).json();
    expect(p.status).toBe("pending");
    const patch = { file: p.file, pointer: "", baseHash: p.baseHash, proposalId: p.id, variantId: candidate.id, value: page };
    chapter("02");
    expect((await post("apply", patch)).status).toBe(409);
    expect(readFileSync(p2, "utf8")).toBe(original);
    expect((await (await fetch(srv.origin + "/api/slides/proposals/" + p.id)).json()).status).toBe("discarded");
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test("追加書体を使う提案の受信画像は比較時と同じ書体で描く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-fonts-"));
  try {
    const { deck, p1 } = writeDeck(dir);
    const loadOpts = { copyright: "© Example" };
    const target = inspectTarget(deck, p1, "/body/0", prepareDeck(deck, loadOpts), 1);
    const candidates = [{ id: "code", label: "コード", value: { type: "code", code: "const example = 123;" } }];
    let fonts: FontFile[] = [];
    const expected = await evaluateVariants(deck, target, candidates, { loadOpts, retainFonts: (f) => { fonts = f; } });
    expect(fonts.some((f) => f.family === "Cascadia Mono")).toBe(true);
    const srv = await startServer(`
      import { main } from ${JSON.stringify(join(import.meta.dir, "../src/slides.ts"))};
      await main(["live", ${JSON.stringify(deck)}, "--port", "0", "--no-open", "--feedback", "--copyright", "© Example"]);
    `);
    try {
      const proposal = await (await fetch(`${srv.origin}/api/slides/proposals`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ target: "p01.json#/body/0", variants: candidates }),
      })).json() as { id: string };
      for (const item of [expected.variants[0]!, expected.original]) {
        const sent = await fetch(`${srv.origin}/api/slides/feedback`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ proposalId: proposal.id, variantId: item.id, prompt: "書体確認" }),
        });
        expect(sent.status).toBe(200);
        const receipt = await (await fetch(`${srv.origin}/api/slides/feedback/next`)).json() as { feedback: { id: string; image: string } };
        expect(receipt.feedback.image).toBe(Buffer.from(await svgToPng(item.svg, fonts)).toString("base64"));
        await fetch(`${srv.origin}/api/slides/feedback/${receipt.feedback.id}`, {
          method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "completed" }),
        });
      }
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

test("live-poll の待ち切れは、同じコマンドをもう一度打つよう next で示す", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ feedback: null }) });
  try {
    const url = `http://127.0.0.1:${server.port}/slides`, dir = join(tmpdir(), "kumu-live-timeout");
    const r = await pollLiveFeedback(url, dir) as { type: string; next: string };
    expect(r.type).toBe("timeout");
    expect(r.next).toContain(`kumu live-poll ${url} --out ${dir}`);
    expect(r.next).toContain("Repeat this command");
  } finally { server.stop(true); }
});

test("既定の live は Claude を使い、外部 Agent 用の指示の受け取りを出さない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-noagent-"));
  try {
    const { deck } = writeDeck(dir);
    const srv = await startServer(`
      import { main } from ${JSON.stringify(join(import.meta.dir, "../src/slides.ts"))};
      await main(["live", ${JSON.stringify(deck)}, "--port", "0", "--no-open", "--copyright", "© Example"]);
    `);
    try {
      expect(await srv.waitLines(1)).toEqual([{ url: srv.url }]);
      expect((await firstSession(srv.url)).mode).toBe("claude");
      const post = await fetch(`${srv.origin}/api/slides/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      expect(post.status).toBe(404);
      expect((await post.json()).error).toContain("--feedback");
      expect((await fetch(`${srv.origin}/api/slides/feedback/next`)).status).toBe(404);
      // 案の比較と反映は、人だけでも使える
      expect((await fetch(`${srv.origin}/api/slides/selection`)).status).toBe(200);
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

test("next のコマンドは空白・引用符・シェルの記号を含む保存先を 1 つの引数で渡す", () => {
  const url = "http://127.0.0.1:8080/slides", dir = "/tmp/deck feedback's $name `literal`", id = "123456abcdef";
  const messages = [liveNext.start(url, dir), liveNext.feedback(url, dir, id, "image.png"), liveNext.timeout(url, dir), liveNext.ack(url, dir)];
  for (const message of messages) {
    const commands = message.match(/^kumu live-poll .+$/gm)!;
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      const child = Bun.spawnSync(["sh", "-c", `kumu() { printf '%s\\n' "$@"; }; ${command}`], { stdout: "pipe", stderr: "pipe" });
      expect(child.exitCode, child.stderr.toString()).toBe(0);
      const args = child.stdout.toString().trimEnd().split("\n");
      expect(args[args.indexOf("--out") + 1]).toBe(dir);
    }
  }
});

test("生成中の提案は公開直前に原稿を確かめ、選択がなくても保存・削除後の古い案を出さない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-pending-"));
  try {
    const { deck, p1 } = writeDeck(dir), original = readFileSync(p1, "utf8");
    const deckText = readFileSync(deck, "utf8");
    writeFileSync(join(dir, "p02.json"), original.replace("Live 検証", "二枚目"));
    const twoPages = JSON.stringify({ ...JSON.parse(deckText), pages: ["p01.json", "p02.json"] });
    writeFileSync(deck, twoPages);
    // モックを別プロセスに閉じ込め、ほかの API テストの evaluateVariants を変えない
    const child = Bun.spawn([process.execPath, "-e", `
      import { mock } from "bun:test";
      import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
      import { Hono } from "hono";
      const path = ${JSON.stringify(join(import.meta.dir, "../src/variants/evaluate.ts"))};
      const real = await import(path), evaluate = real.evaluateVariants;
      let entered, release, gate;
      mock.module(path, () => ({ ...real, evaluateVariants: async (...args) => {
        const evaluated = await evaluate(...args);
        entered(); await gate; return evaluated;
      } }));
      const { slidesLive } = await import(${JSON.stringify(join(import.meta.dir, "../src/live/server/slides.ts"))});
      const file = ${JSON.stringify(p1)}, original = ${JSON.stringify(original)};
      const deck = ${JSON.stringify(deck)}, deckText = ${JSON.stringify(twoPages)};
      const changeDeck = (change) => writeFileSync(deck, JSON.stringify({ ...JSON.parse(deckText), pages: change === "remove" ? ["p02.json"] : ["p02.json", "p01.json"] }));
      const spot = ${JSON.stringify(join(dir, "spot.json"))};
      const annotate = text => writeFileSync(spot, JSON.stringify({ apiVersion:"slides/v1", kind:"page", type:"spotlight", base:"p01.json", focus:["row"], text }));
      for (const selected of [false, true]) for (const change of ["save", "delete", "unrelated", "reorder", "remove", "restore", "beforeWatcher", "spotlight"]) {
        writeFileSync(file, original);
        writeFileSync(deck, deckText);
        if (change === "spotlight") {
          const base = JSON.parse(original);
          base.body[0].id = "row";
          writeFileSync(file, JSON.stringify(base));
          annotate("前");
          writeFileSync(deck, JSON.stringify({ ...JSON.parse(deckText), pages: ["spot.json"] }));
        }
        const live = slidesLive({ deckFile: ${JSON.stringify(deck)}, loadOpts: { copyright: "© Example" }, feedback: false });
        const app = new Hono(); live.routes(app, { signal: new AbortController().signal, url: "http://127.0.0.1:1/slides", rebuild: async () => {}, sendState() {} });
        const send = (route, method) => app.request("http://localhost/api/slides/" + route, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ target: "p01.json#/body/0" }) });
        if (selected) await send("selection", "PUT");
        const started = new Promise(resolve => entered = resolve);
        gate = new Promise(resolve => release = resolve);
        const response = send("proposals", "POST");
        await started;
        if (change === "save") writeFileSync(file, original.replace("Live 検証", "保存後"));
        if (change === "spotlight") annotate("後");
        if (change === "delete") unlinkSync(file);
        if (["reorder", "remove", "restore", "beforeWatcher"].includes(change)) changeDeck(change);
        if (change !== "beforeWatcher") live.onBuild();
        if (change === "restore") { writeFileSync(deck, deckText); live.onBuild(); }
        release();
        const result = await (await response).json(), state = live.state();
        if (result.status !== (change === "unrelated" ? "pending" : "discarded")) throw Error(JSON.stringify({ selected, change, result }));
        if (change !== "unrelated" && (state.proposal || (change !== "beforeWatcher" && state.selection))) throw Error("古い選択・案が公開された");
        if (state.building) throw Error("生成中の表示が残った");
      }
      // 公開済みの案と別のページの生成は、変更された方だけを破棄する。
      const image = ${JSON.stringify(join(dir, "example.png"))};
      const replaceImage = name => writeFileSync(image, readFileSync("fixtures/parity/img/" + name + ".png"));
      for (const changed of [1, 2]) {
        writeFileSync(deck, deckText);
        replaceImage("wide");
        const page = JSON.parse(original);
        page.body.push({ type:"image", src:"example.png", w:2, h:1 });
        writeFileSync(file, JSON.stringify(page));
        const other = ${JSON.stringify(join(dir, "p02.json"))};
        writeFileSync(other, original);
        const live = slidesLive({ deckFile: deck, loadOpts: { copyright: "© Example" }, feedback: false });
        const app = new Hono();
        live.routes(app, { signal: new AbortController().signal, url: "http://127.0.0.1:1/slides", rebuild: async () => {}, sendState() {} });
        const compare = n => app.request("http://localhost/api/slides/proposals", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target:"p0" + n + ".json#/body/0" }),
        }).then(r => r.json());
        entered = () => {}; gate = Promise.resolve();
        const first = await compare(1);
        if (first.status !== "pending") throw Error(JSON.stringify(first));
        const started = new Promise(resolve => entered = resolve);
        gate = new Promise(resolve => release = resolve);
        const second = compare(2);
        await started;
        if (changed === 1) replaceImage("light");
        else writeFileSync(other, original.replace("Live 検証", "修正済み"));
        live.onBuild();
        const state = live.state();
        if (state.building !== (changed === 1) || !!state.proposal !== (changed === 2)) throw Error("変更がない方も破棄された");
        release();
        const next = await second;
        if (next.status !== (changed === 1 ? "pending" : "discarded")) throw Error(JSON.stringify(next));
        if (live.state().proposal?.id !== (changed === 1 ? next.id : first.id)) throw Error("残す案が違う");
      }
      // 別ページと同じ画像を候補だけが使う場合も、監視の通知が届く前に確認する。
      writeFileSync(file, original);
      const alt = { type:"image", src:"example.png", w:2, h:1 };
      writeFileSync(${JSON.stringify(join(dir, "p02.json"))}, JSON.stringify({ ...JSON.parse(original), body: [alt] }));
      replaceImage("wide");
      const live = slidesLive({ deckFile: deck, loadOpts: { copyright: "© Example" }, feedback: false });
      const app = new Hono(); live.routes(app, { signal: new AbortController().signal, url: "http://127.0.0.1:1/slides", rebuild: async () => {}, sendState() {} });
      const started = new Promise(resolve => entered = resolve);
      gate = new Promise(resolve => release = resolve);
      const response = app.request("http://localhost/api/slides/proposals", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ target:"p01.json#/body/0", variants: [{ label:"画像", value:alt }] }),
      });
      await started;
      replaceImage("light");
      release();
      if ((await (await response).json()).status !== "discarded" || live.state().proposal) throw Error("画像が差し替わった案が公開された");
      // 公開済みの案と、案をまだ持たない選択にも同じ対応確認がかかる
      for (const proposal of [false, true]) for (const change of ["reorder", "remove", "unrelated", "unrelated-invalid", "target-invalid"]) {
        writeFileSync(file, original); writeFileSync(deck, deckText);
        writeFileSync(${JSON.stringify(join(dir, "p02.json"))}, original);
        const live = slidesLive({ deckFile: deck, loadOpts: { copyright: "© Example" }, feedback: false });
        const app = new Hono(); live.routes(app, { signal: new AbortController().signal, url: "http://127.0.0.1:1/slides", rebuild: async () => {}, sendState() {} });
        const send = (route, method) => app.request("http://localhost/api/slides/" + route, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ target: "p01.json#/body/0" }) });
        await send("selection", "PUT");
        entered = () => {}; gate = Promise.resolve();
        const made = proposal ? await (await send("proposals", "POST")).json() : null;
        if (change === "reorder" || change === "remove") changeDeck(change);
        if (change === "unrelated") writeFileSync(${JSON.stringify(join(dir, "p02.json"))}, original.replace("Live 検証", "無関係な本文の保存"));
        if (change === "unrelated-invalid") writeFileSync(${JSON.stringify(join(dir, "p02.json"))}, "{");
        if (change === "target-invalid") writeFileSync(file, "{");
        live.onBuild();
        const state = live.state(), keep = change.startsWith("unrelated");
        if (!!state.selection !== keep || !!state.proposal !== (keep && proposal)) throw Error(JSON.stringify({ proposal, change, state }));
        if (change === "unrelated-invalid") {
          writeFileSync(${JSON.stringify(join(dir, "p02.json"))}, original); live.onBuild();
          if (!live.state().selection || (proposal && live.state().proposal?.id !== made.id)) throw Error("修復後に無関係な選択・案が消えた");
          changeDeck("reorder"); live.onBuild();
          if (live.state().selection || live.state().proposal) throw Error("失敗後の並べ替えを見逃した");
        }
        if (made) {
          const result = await (await app.request("http://localhost/api/slides/proposals/" + made.id)).json();
          if (result.status !== (keep && change !== "unrelated-invalid" ? "pending" : "discarded")) throw Error("案の待受が解決しない");
        }
      }
      console.log("ok");
    `], { cwd: join(import.meta.dir, "../../.."), stdout: "pipe", stderr: "pipe" });
    const output = await new Response(child.stdout).text(), error = await new Response(child.stderr).text();
    expect(await child.exited, error).toBe(0);
    expect(output.trim()).toBe("ok");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
