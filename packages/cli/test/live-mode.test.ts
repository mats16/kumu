// kumu live の HTTP API・SSE・セキュリティガード・Undo・kumu serve との分離テスト。
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { prepareDeck } from "@kumu/slides-google/engine";
import { svgToPng, type FontFile } from "@kumu/slides-render/raster";
import { evaluateVariants, inspectTarget } from "../src/variants.ts";

async function startServer(script: string) {
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: join(import.meta.dir, "../../.."),
    stdout: "ignore",
    stderr: "pipe",
  });
  let stderr = "";
  const drain = (async () => {
    const reader = child.stderr.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      stderr += new TextDecoder().decode(value);
    }
  })();
  let url = "";
  for (let i = 0; i < 200; i++) {
    const m = /http:\/\/127\.0\.0\.1:\d+\//.exec(stderr);
    if (m) { url = m[0]; break; }
    await Bun.sleep(25);
  }
  if (!url) { child.kill(); await child.exited; await drain; throw new Error("サーバ起動待ち失敗: " + stderr); }
  return {
    url: url.replace(/\/$/, ""),
    async stop() { child.kill(); await child.exited; await drain; },
  };
}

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

test("通常の kumu serve には /live.js や書き込み API が生えない（読み取り専用を維持）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-serve-plain-"));
  try {
    const { deck } = writeDeck(dir);
    const srv = await startServer(`
      import { main } from ${JSON.stringify(join(import.meta.dir, "../src/slides.ts"))};
      await main(["serve", ${JSON.stringify(deck)}, "--port", "0", "--no-open", "--copyright", "© Example"]);
    `);
    try {
      const html = await (await fetch(`${srv.url}/`)).text();
      expect(html).not.toContain("/live.js");
      const api = await fetch(`${srv.url}/api/live/state`);
      // live 未接続のため通常ページ応答へフォールバックし、Live JSON を返さない
      expect(api.headers.get("content-type")).toContain("text/html");
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 15_000);

test("kumu live: inspect・variants・selection・proposal(+wait)・apply・undo とセキュリティガードが動作する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-api-"));
  try {
    const { deck, p1, theme } = writeDeck(dir);
    const originalText = readFileSync(p1, "utf8");
    chmodSync(p1, 0o600);
    const srv = await startServer(`
      import { main } from ${JSON.stringify(join(import.meta.dir, "../src/slides.ts"))};
      await main(["live", ${JSON.stringify(deck)}, "--port", "0", "--no-open", "--copyright", "© Example"]);
    `);
    try {
      // 1. HTML に /live.js が注入され、/live.js が取得できる
      expect(await (await fetch(`${srv.url}/`)).text()).toContain('<script src="/live.js"></script>');
      const liveJs = await fetch(`${srv.url}/live.js`);
      expect(liveJs.status).toBe(200);
      expect(await liveJs.text()).toContain("要素を選ぶ");

      // 2. セキュリティガード: 別 Origin (403)・不正 Host (403)・非 JSON Content-Type (415)
      expect((await fetch(`${srv.url}/api/live/selection`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
      expect((await fetch(`${srv.url}/api/live/selection`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status).toBe(415);

      // 3. inspect（パンくずとテーマ保護）
      const ins = await (await fetch(`${srv.url}/api/live/inspect?file=${encodeURIComponent(p1)}&pointer=${encodeURIComponent("/body/0/items/0")}&page=1`)).json() as { editable: boolean; baseHash: string; ancestors: { pointer: string }[] };
      expect(ins.editable).toBe(true);
      expect(ins.ancestors.map((a) => a.pointer)).toEqual(["", "/body/0", "/body/0/items/0"]);

      const themeIns = await (await fetch(`${srv.url}/api/live/inspect?file=${encodeURIComponent(theme)}&pointer=&page=1`)).json() as { editable: boolean };
      expect(themeIns.editable).toBe(false);

      // 4. 決定論的バリアント生成
      const varRes = await (await fetch(`${srv.url}/api/live/variants`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", page: 1 }),
      })).json() as { variants: { id: string; svg: string }[]; fonts: unknown[]; proposalId: string };
      expect(varRes.variants.length).toBeGreaterThanOrEqual(2);
      expect(varRes.variants[0]!.svg).toContain("<svg");
      expect(varRes.fonts.length).toBeGreaterThan(0);

      // 5. 選択の保存と取得
      await fetch(`${srv.url}/api/live/selection`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", page: 1, prompt: "表にして比較" }),
      });
      const sel = await (await fetch(`${srv.url}/api/live/selection`)).json() as { selection: { prompt: string; pointer: string } };
      expect(sel.selection.prompt).toBe("表にして比較");
      expect(sel.selection.pointer).toBe("/body/0");

      // メモは上書きされる選択状態とは別にキューへ入り、実際の CLI が画像とともに受信する。
      const postFeedback = (body: object) => fetch(`${srv.url}/api/live/feedback`, {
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
      const cli = Bun.spawn([process.execPath, "packages/cli/src/cli.ts", "live-poll", `${srv.url}/`, "--out", outDir], {
        cwd: join(import.meta.dir, "../../.."), stdout: "pipe", stderr: "pipe",
      });
      const output = await new Response(cli.stdout).text();
      const cliError = await new Response(cli.stderr).text();
      expect(await cli.exited, cliError).toBe(0);
      const received = JSON.parse(output) as { id: string; status: string; prompt: string; comments: unknown[]; strokes: unknown[]; imagePath: string; feedbackPath: string; variantId: string };
      expect(received.id).toBe(queued.id);
      expect(received.status).toBe("received");
      expect(received.prompt).toBe(request.prompt);
      expect(received.comments).toEqual(request.comments);
      expect(received.strokes).toEqual(request.strokes);
      expect(received.variantId).toBe("original");
      expect(readFileSync(received.imagePath).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(JSON.parse(readFileSync(received.feedbackPath, "utf8")).id).toBe(queued.id);
      const getFeedback = () => fetch(`${srv.url}/api/live/feedback`).then((r) => r.json()) as Promise<{ feedback: { id: string; status: string } | null }>;
      expect((await getFeedback()).feedback).toMatchObject({ id: queued.id, status: "received" });
      // ack するまで再取得でき、完了後に次の指示を返す。
      const second = await (await postFeedback({ ...request, prompt: "二つ目" })).json() as { id: string };
      expect((await getFeedback()).feedback?.id).toBe(queued.id);
      const ack = Bun.spawn([process.execPath, "packages/cli/src/cli.ts", "live-poll", `${srv.url}/`, "--ack", queued.id], { stdout: "pipe", stderr: "pipe" });
      await new Response(ack.stdout).text();
      expect(await ack.exited).toBe(0);
      expect((await getFeedback()).feedback?.id).toBe(second.id);
      await fetch(`${srv.url}/api/live/feedback/${second.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "completed" }) });
      expect((await getFeedback()).feedback).toBeNull();
      const waiting = fetch(`${srv.url}/api/live/feedback?wait=1`).then((r) => r.json()) as Promise<{ feedback: { id: string } }>;
      await Bun.sleep(25);
      const third = await (await postFeedback({ ...request, prompt: "待受へ届く" })).json() as { id: string };
      expect((await waiting).feedback.id).toBe(third.id);

      // 6. エージェント提案投入 + ?wait=1 ロングポール + Apply で即解決
      const prop = await (await fetch(`${srv.url}/api/live/proposals`, {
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

      const waitPromise = fetch(`${srv.url}/api/live/proposals/${prop.id}?wait=1&timeout=5000`).then((r) => r.json());
      await Bun.sleep(50);

      // 壊れた JSON の apply は 400 で弾き、ファイル無傷
      const badApply = await fetch(`${srv.url}/api/live/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", value: { type: "nope" }, baseHash: prop.baseHash }),
      });
      expect(badApply.status).toBe(400);
      expect(readFileSync(p1, "utf8")).toBe(originalText);
      expect(statSync(p1).mode & 0o777).toBe(0o600);

      // テーマファイルへの apply は 403
      const themeApply = await fetch(`${srv.url}/api/live/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: theme, pointer: "", value: {}, baseHash: "sha256:00" }),
      });
      expect(themeApply.status).toBe(403);

      // 正常 Apply → ファイル書き戻し＋ロングポール解決
      const okApply = await (await fetch(`${srv.url}/api/live/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          file: p1, pointer: "/body/0",
          value: { type: "table", rows: [["案", "特徴"], ["案A", "特徴A"], ["案B", "特徴B"]] },
          baseHash: prop.baseHash, proposalId: prop.id, variantId: "tbl",
        }),
      })).json() as { ok: boolean; undoId: string };
      expect(okApply.ok).toBe(true);
      expect(statSync(p1).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(p1, "utf8")).body[0].type).toBe("table");

      const waited = await waitPromise as { status: string; acceptedVariantId: string };
      expect(waited.status).toBe("accepted");
      expect(waited.acceptedVariantId).toBe("tbl");

      // 古い baseHash での再 apply は 409 Conflict
      const stale = await fetch(`${srv.url}/api/live/apply`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: p1, pointer: "/body/0", value: { type: "text", text: "x" }, baseHash: prop.baseHash }),
      });
      expect(stale.status).toBe(409);

      // 7. Undo で元ファイルへ復元
      const undo = await (await fetch(`${srv.url}/api/live/undo`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ undoId: okApply.undoId }),
      })).json() as { ok: boolean };
      expect(undo.ok).toBe(true);
      expect(readFileSync(p1, "utf8")).toBe(originalText);
      expect(statSync(p1).mode & 0o777).toBe(0o600);
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);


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
      await main(["live", ${JSON.stringify(deck)}, "--port", "0", "--no-open", "--copyright", "© Example"]);
    `);
    try {
      const proposal = await (await fetch(`${srv.url}/api/live/proposals`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ target: "p01.json#/body/0", variants: candidates }),
      })).json() as { id: string };
      for (const item of [expected.variants[0]!, expected.original]) {
        const sent = await fetch(`${srv.url}/api/live/feedback`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ proposalId: proposal.id, variantId: item.id, prompt: "書体確認" }),
        });
        expect(sent.status).toBe(200);
        const receipt = await (await fetch(`${srv.url}/api/live/feedback`)).json() as { feedback: { id: string; image: string } };
        expect(receipt.feedback.image).toBe(Buffer.from(await svgToPng(item.svg, fonts)).toString("base64"));
        await fetch(`${srv.url}/api/live/feedback/${receipt.feedback.id}`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "completed" }),
        });
      }
    } finally { await srv.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
