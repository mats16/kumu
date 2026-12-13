import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { main } from "../src/docs.ts";
import { imageSize } from "@kumu/docs-core/images";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { nodeFs } from "@kumu/core/fs-node";
import { documentPreview } from "../src/document-preview.ts";
import { firstSession, liveEvents } from "./live-server.ts";

const quiet = async (fn: () => Promise<number>) => {
  const out: string[] = [], write = process.stdout.write;
  process.stdout.write = ((s: string) => { out.push(s); return true; }) as typeof write;
  try { expect(await fn()).toBe(0); return out.join(""); } finally { process.stdout.write = write; }
};

test("Docs は Google 認証や composer なしで WebP・変更差分・単一 HTML を生成する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-preview-")), file = join(dir, "doc.json"), old = process.env.KUMU_COMPOSER;
  writeFileSync(file, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }));
  writeFileSync(join(dir, "body.md"), "# 要旨\n\n本文です。\n\n\\newpage\n\n# 次の節\n\n次の本文です。\n");
  process.env.KUMU_COMPOSER = "/missing/composer.ts";
  try {
    const args = ["render", file, "--out", join(dir, "render"), "--changed"];
    const first = JSON.parse(await quiet(() => main(args)));
    expect(first.rendered).toHaveLength(2);
    expect(imageSize(readFileSync(first.rendered[0]))).toEqual({ w: 566, h: 800 });
    const second = JSON.parse(await quiet(() => main(args)));
    expect(second.rendered).toEqual([]); expect(second.unchanged).toHaveLength(2);
    const images = JSON.parse(await quiet(() => main(["render", file, "--pages", "2", "--size", "small", "--base64"])));
    expect(images.map((x: any) => x.page)).toEqual([2]);
    expect(imageSize(Buffer.from(images[0].data, "base64"))).toEqual({ w: 141, h: 200 });
    const htmlPath = (await quiet(() => main(["html", file, "--out", join(dir, "html")]))).trim();
    const html = readFileSync(htmlPath, "utf8");
    expect(html).toContain('"textLayout":"resolved"');
    expect(html).toContain('"pageNumbers":false');
    expect(html).toContain("data:font/woff2;base64,");
    expect(html).toContain("次の本文です。");
  } finally { if (old === undefined) delete process.env.KUMU_COMPOSER; else process.env.KUMU_COMPOSER = old; rmSync(dir, { recursive: true, force: true }); }
});

test("Docs の出力指定の誤りは原稿を読む前に止める", async () => {
  for (const args of [["render", "/missing.json"], ["render", "/missing.json", "--out", "a", "--base64"], ["render", "/missing.json", "--changed", "--base64"], ["html", "/missing.json"]]) await expect(main(args)).rejects.toThrow("--out");
});

test("プレビューは同じ URL の寸法と画素を一度の取得でそろえ、次の描画では失敗も取り直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-images-")), file = join(dir, "doc.json"), counts = new Map<string, number>();
  let failed = true;
  const png = Buffer.alloc(24); png.set([137, 80, 78, 71, 13, 10, 26, 10]); png.writeUInt32BE(200, 16); png.writeUInt32BE(100, 20);
  const server = Bun.serve({ port: 0, fetch(req) {
    const path = new URL(req.url).pathname;
    counts.set(path, (counts.get(path) ?? 0) + 1);
    return failed && path === "/retry.png" ? new Response("unavailable", { status: 503 }) : new Response(png, { headers: { "content-type": "image/png; charset=binary" } });
  } });
  const url = `http://127.0.0.1:${server.port}/image.png`, retry = `http://127.0.0.1:${server.port}/retry.png`;
  try {
    writeFileSync(file, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", cover: { lines: ["題"], logo: url }, body: ["body.md"] }));
    writeFileSync(join(dir, "body.md"), `![図](${url})\n\n![同じ図](${url})\n\n![再試行](${retry})\n\n![同じ再試行](${retry})\n`);
    const doc = compileDocument(file, { fs: nodeFs() }), warnings: string[] = [];
    const first = await documentPreview(doc, { warn: (w) => warnings.push(w.message) });
    expect(counts.get("/image.png")).toBe(1); expect(counts.get("/retry.png")).toBe(1);
    expect(first.resolveImage(url)).toBe(`data:image/png;base64,${png.toString("base64")}`);
    expect(first.resolveImage(retry)).toBeNull(); expect(warnings).toHaveLength(2);
    const images = first.scene.pages.flatMap((p) => p.nodes).filter((n) => n.kind === "image");
    expect(images).toHaveLength(3);
    for (const n of images) expect(n.rect.w / n.rect.h).toBeCloseTo(2);
    failed = false; png.writeUInt32BE(400, 20);
    const second = await documentPreview(doc);
    expect(counts.get("/image.png")).toBe(2); expect(counts.get("/retry.png")).toBe(2);
    expect(second.resolveImage(url)).toBe(`data:image/png;base64,${png.toString("base64")}`);
    expect(second.resolveImage(retry)).toBe(second.resolveImage(url));
    for (const n of second.scene.pages.flatMap((p) => p.nodes).filter((n) => n.kind === "image")) expect(n.rect.w / n.rect.h).toBeCloseTo(.5);
  } finally { server.stop(true); rmSync(dir, { recursive: true, force: true }); }
});

test("serve は欠落画像の追加・削除・再配置から復帰し、本文保存でも Viewer を更新する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-serve-")), file = join(dir, "doc.json"), body = join(dir, "body.md"), image = join(dir, "later.gif");
  writeFileSync(file, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }));
  writeFileSync(body, "更新前の本文。\n\n![図](later.gif)\n");
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/cli.ts"), "serve", file, "--port", "0", "--no-open"], { env: process.env, stdout: "pipe", stderr: "pipe" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reader = child.stderr.getReader(); let stderr = "";
    const url = await Promise.race([
      (async () => { for (;;) { const r = await reader.read(); if (r.done) throw new Error(stderr); stderr += new TextDecoder().decode(r.value); const m = /http:\/\/127\.0\.0\.1:\d+\/docs/.exec(stderr); if (m) return m[0]; } })(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("serve 起動待ち: " + stderr)), 15_000); }),
    ]);
    clearTimeout(timer);
    // 200 は組めて content を描くこと、500 は組めずに content を含む理由を出すこと（直前に組めた表示は残る）
    const events = await liveEvents(url);
    const waitFor = (status: number, content: string) => events.next("session", (s) => (status === 200 ? !s.error && JSON.stringify(s.input).includes(content) : s.error.includes(content)));
    expect((await firstSession(url)).kind).toBe("docs");
    await waitFor(500, "assets にない");
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    writeFileSync(image, gif);
    await waitFor(200, "data:image/gif;base64,");
    rmSync(image);
    await waitFor(500, "assets にない");
    writeFileSync(image, gif);
    await waitFor(200, "更新前の本文。");
    writeFileSync(body, "更新後の本文。\n");
    await waitFor(200, "更新後の本文。");
    await events.close();
  } finally { clearTimeout(timer); child.kill(); await child.exited; rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

const chrome = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
test.skipIf(!existsSync(chrome))("A4 Viewer は縦横比を保って画面に収まり、次ページへ送れる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-docs-browser-")), file = join(dir, "doc.json");
  try {
    writeFileSync(file, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "題", body: ["body.md"] }));
    writeFileSync(join(dir, "body.md"), "# 要旨\n\n最初のページ。\n\n\\newpage\n\n次のページ。\n");
    const path = (await quiet(() => main(["html", file, "--out", join(dir, "html")]))).trim();
    const script = `setTimeout(async () => {
      await document.fonts.ready;
      const svg = document.querySelector('svg[data-kumu-id="p1"]'), r = svg.getBoundingClientRect();
      const ok = r.height > r.width && Math.abs(r.width / r.height - 210 / 297) < .001 && r.x >= 0 && r.y >= 0 && r.bottom <= innerHeight + 1;
      const next = document.querySelector('button[aria-label="次のページ（→）"]'); next.focus(); next.click();
      setTimeout(() => { const result = document.createElement("pre"); result.id = "result"; result.textContent = ok && !!document.querySelector('svg[data-kumu-id="p2"]') ? "pass" : "fail " + JSON.stringify({ rect: r, height: innerHeight, ok, pages: document.querySelector("input")?.title, ids: [...document.querySelectorAll("svg[data-kumu-id]")].map((s) => s.getAttribute("data-kumu-id")), hash: location.hash }); document.body.append(result); }, 500);
    }, 1500);`;
    const hash = "'sha256-" + createHash("sha256").update(script).digest("base64") + "'";
    writeFileSync(path, readFileSync(path, "utf8").replace("script-src ", "script-src " + hash + " ").replace("</body>", "<script>" + script + "</script></body>"));
    const { stdout } = await promisify(execFile)(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--window-size=1024,768", "--virtual-time-budget=10000", "--dump-dom", pathToFileURL(path).href], { timeout: 30_000, maxBuffer: 16 << 20 });
    expect(/<pre id="result">([^]*?)<\/pre>/.exec(stdout)?.[1] ?? stdout.slice(-1000)).toBe("pass");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 40_000);
