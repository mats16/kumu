import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { main } from "../src/docs.ts";
import { imageSize } from "@kumu/docs-core/images";
import { compileDocument } from "@kumu/docs-core/compile-document";
import { nodeFs } from "@kumu/core/fs-node";
import { fontsCacheDir } from "@kumu/core/home";
import { fetchFonts } from "@kumu/render/raster";
import { documentPreview } from "../src/document-preview.ts";
import { CHROME, firstSession, japaneseHome, liveEvents, openChrome, startLive } from "./live-server.ts";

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

test("live の言語設定を分けても書体はテスト共通のキャッシュを使う", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-fonts-"));
  try {
    const home = japaneseHome(dir);
    expect(realpathSync(fontsCacheDir(home))).toBe(realpathSync(fontsCacheDir()));
    expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8")).ui.language).toBe("ja");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

async function withLiveDoc(text: string, run: (browser: Awaited<ReturnType<typeof openChrome>>, body: string, setMargin: (mm: number) => void) => Promise<void>) {
  // 初回の書体取得をサーバーの起動待ちに含めない。
  await fetchFonts(fontsCacheDir());
  const dir = mkdtempSync(join(tmpdir(), "kumu-live-docs-")), file = join(dir, "doc.json"), body = join(dir, "body.md");
  const theme = join(dir, "standard.json");
  const setMargin = (mm: number) => writeFileSync(theme, JSON.stringify({ apiVersion: "docs/v1", kind: "theme", margins: [25, mm] }));
  setMargin(30);
  writeFileSync(file, JSON.stringify({ apiVersion: "docs/v1", kind: "document", name: "報告", body: ["body.md"] }));
  writeFileSync(body, text);
  const server = await startLive(["live", file, "--theme-file", theme, "--no-open", "--port", "0"], { home: japaneseHome(dir) });
  try {
    const browser = await openChrome(join(dir, "profile"));
    try {
      await browser.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await browser.open(server.url);
      await browser.until(`!!document.querySelector('main svg[data-kumu-id]')`, "用紙が出ない");
      await run(browser, body, setMargin);
    } finally { await browser.close(); }
  } finally { await server.stop(); rmSync(dir, { recursive: true, force: true }); }
}

test.skipIf(!existsSync(CHROME))("文書の live は更新後も入力中のページ番号を保ち、表示幅に応じて倍率ボタンを切り替える", async () => {
  const text = "# 最初\n\n本文。\n\n\\newpage\n\n# 最後\n\n末尾。";
  await withLiveDoc(text, async ({ click, key, send, evaluate, until }, body) => {
    const field = 'input[aria-label="ページ番号"]';
    const value = `document.querySelector('${field}').value`;
    await click(field);
    await key("2");
    writeFileSync(body, text + "\n\n追記。");
    await until(`document.querySelector('main').textContent.includes('追記。')`, "入力中に更新が届かない");
    expect(await evaluate(value)).toBe("2");
    await key("Enter");
    await until(`location.hash === '#p2'`, "保存前に入力したページに移動できない");
    await click(field);
    await key("1");
    await key("Escape");
    expect(await evaluate(`[location.hash, ${value}]`)).toEqual(["#p2", "2"]);

    const resize = (width: number) => send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await click('button[aria-controls="docs-outline"]');
    await resize(2560);
    await evaluate(`{ const select = document.querySelector('select[aria-label="表示倍率"]'); select.value = 'fit'; select.dispatchEvent(new Event('change', { bubbles: true })); }`);
    const plus = `document.querySelector('button[aria-label="拡大"]').disabled`;
    const minus = `document.querySelector('button[aria-label="縮小"]').disabled`;
    await until(`${plus} && !${minus}`, "幅に合わせて上限を超えても拡大できる");
    await resize(1280);
    await until(`!${plus} && !${minus}`, "表示幅を戻しても倍率ボタンが使えない");
    await resize(210);
    await until(`!${plus} && ${minus}`, "幅に合わせて下限を下回っても縮小できる");
  });
}, 45_000);

test.skipIf(!existsSync(CHROME))("狭い画面で目次から移動したら文書を矢印キーでスクロールできる", async () => {
  const text = ["最初", "途中", "最後"].map((title) => `# ${title}\n\n本文。`).join("\n\n\\newpage\n\n");
  await withLiveDoc(text, async ({ send, evaluate, key, click, until }) => {
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 700, deviceScaleFactor: 1, mobile: false });
    const main = `document.querySelector('main')`;
    await evaluate(`document.querySelectorAll('nav button')[1].focus()`);
    await key("Enter");
    await until(`location.hash === '#p2' && document.querySelector('nav').hidden`, "目次から移動できない");
    expect(await evaluate(`document.activeElement.tagName`)).toBe("MAIN");
    const top = await evaluate<number>(`${main}.scrollTop`);
    await key("ArrowDown");
    await until(`${main}.scrollTop > ${top}`, "矢印キーで文書をスクロールできない");
    await click('button[aria-controls="docs-outline"]');
    await evaluate(`document.querySelector('nav button').focus()`);
    await key("Escape");
    expect(await evaluate(`[document.querySelector('nav').hidden, document.activeElement.tagName]`)).toEqual([true, "MAIN"]);
  });
}, 45_000);

test.skipIf(!existsSync(CHROME))("狭い画面でも文書のツールバーが収まり、ページ番号と総数が一行に並ぶ", async () => {
  await withLiveDoc("本文。", async ({ send, evaluate }) => {
    for (const width of [280, 320, 390, 901]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
      const layout = await evaluate(`(() => {
        const tools = document.querySelector('.docs-tools');
        const input = tools.querySelector('input');
        const field = input.getBoundingClientRect();
        const count = input.nextElementSibling.getBoundingClientRect();
        const controls = Array.from(document.querySelectorAll('header button, header input, header select'), el => el.getBoundingClientRect());
        const status = document.querySelector('.docs-status').getBoundingClientRect();
        const bar = tools.getBoundingClientRect();
        return [controls.every(r => r.left >= 0 && r.right <= innerWidth), count.top >= field.top && count.bottom <= field.bottom,
          bar.right <= status.left || bar.top >= status.bottom];
      })()`);
      expect(layout).toEqual([true, true, true]);
    }
  });
}, 45_000);

test.skipIf(!existsSync(CHROME))("文書の live は用紙を縦に並べ、目次で選んだ場所と倍率を保存後も保つ", async () => {
  const text = "# 要旨\n\n本文。\n\n\\newpage\n\n## 次の節\n\n更新前。\n\n### 詳細\n\n続き。\n";
  await withLiveDoc(text, async (browser, body, setMargin) => {
    const { evaluate, until, click } = browser;
    expect(await evaluate(`document.querySelectorAll('main svg[data-kumu-id]').length`)).toBe(2);
    expect(await evaluate(`document.querySelector('textarea, [contenteditable], .live-chat, .kumu-viewer')`)).toBeNull();
    expect(await evaluate(`[...document.querySelectorAll('nav button span')].map(b => b.textContent)`)).toEqual(["要旨", "次の節", "詳細"]);
    const first = `document.querySelector('main section:first-child').getBoundingClientRect()`;
    const last = `document.querySelector('main section:last-child').getBoundingClientRect()`;
    expect(await evaluate(`${last}.top > ${first}.bottom && ${first}.height > ${first}.width`)).toBe(true);
    await evaluate(`document.querySelector('main section:last-child text[data-kumu-max]').dataset.kumuMax = '1'`);
    await click("nav button:last-child");
    await until(`location.hash === '#p2' && !!document.querySelector('nav button:last-child[aria-current]')`, "目次で移動できない");
    await click('button[aria-label="文書の点検"]');
    await until(`document.querySelector('#docs-checks:popover-open')?.textContent.includes('layout/width-drift')`, "表示中のページの文字のはみ出しが出ない");
    await browser.key("Escape");
    const width = await evaluate<number>(`${last}.width`);
    const heading = `Array.from(document.querySelectorAll('main [data-kumu-id^="heading_"]')).at(-1).getBoundingClientRect().top`;
    const before = await evaluate<number>(heading);
    await click('button[aria-label="拡大"]');
    await until(`${last}.width > ${width} && Math.abs(${heading} - ${before}) < 5`, "拡大で見出しの位置がずれた");
    const top = await evaluate<number>(`${last}.top`);
    writeFileSync(body, text.replace("更新前", "保存後"));
    await until(`document.querySelector('main').textContent.includes('保存後')`, "本文が更新されない");
    expect(await evaluate(`[location.hash, ${last}.width > ${width}, ${last}.top]`)).toEqual(["#p2", true, top]);
    await click('button[aria-label="前のページ"]');
    await until(`location.hash === '#p1' && ${first}.top > 0`, "前のページに戻れない");
    const zoom = (percent: number) => evaluate(`{
      const select = document.querySelector('select[aria-label="表示倍率"]');
      select.value = '${percent}';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))));
    }`);
    await zoom(50);
    await until(`${first}.height < 600`, "2 ページが見える倍率にならない");
    await evaluate(`document.querySelector("main").scrollTop = 100000`);
    await until(`location.hash === '#p2' && document.querySelector('input[aria-label="ページ番号"]').value === '2'`, "スクロールでページ番号が変わらない");
    writeFileSync(body, text.replace("更新前", "末尾で保存"));
    await until(`document.querySelector('main').textContent.includes('末尾で保存')`, "末尾での更新が届かない");
    expect(await evaluate(`location.hash`)).toBe("#p2");

    const headingLeft = `document.querySelector('main [data-kumu-id^="heading_"] text').getBoundingClientRect().left`;
    const visible = `${headingLeft} >= document.querySelector('main').getBoundingClientRect().left && ${headingLeft} < innerWidth`;
    const pan = `document.querySelector('main').scrollLeft`;
    await zoom(150);
    await click("nav button");
    await evaluate(`${pan} = 170`);
    expect(await evaluate(visible)).toBe(true);
    setMargin(20);
    await until(`${pan} < 150 && ${visible}`, "用紙の中央が変わらなくても余白を狭めたら見出しに合わせ直す");
    await zoom(250);
    await until(`${first}.width > 1800`, "用紙が拡大されない");
    await evaluate(`document.querySelector('main').scrollLeft = 100000`);
    await click("nav button");
    await until(`location.hash === '#p1' && ${visible}`, "拡大した用紙で見出しが左に隠れた");
    const initial = await evaluate<number>(pan);
    setMargin(12);
    await until(`${pan} < ${initial} - 50 && ${visible}`, "余白を狭めると見出しが左に隠れた");
    await evaluate(`${pan} = 80`);
    writeFileSync(body, text.replace("更新前", "横移動後に保存"));
    await until(`document.querySelector('main').textContent.includes('横移動後に保存')`, "横移動後の更新が届かない");
    expect(await evaluate(pan)).toBe(80);
    await evaluate(`document.querySelector('main').scrollTop += ${heading} - document.querySelector('main').getBoundingClientRect().top - 50`);
    await until(`!!document.querySelector('nav button:last-child[aria-current]')`, "見えている見出しが選ばれない");
    writeFileSync(body, text.replace("更新前", "見出しの手前で保存"));
    await until(`document.querySelector('main').textContent.includes('見出しの手前で保存')`, "見出しの手前での更新が届かない");
    expect(await evaluate(`document.querySelector('nav button:last-child').getAttribute('aria-current')`)).toBe("location");
    await browser.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await zoom(100);
    await until(`${first}.width < 800 && innerWidth === 390`, "狭い画面にならない");
    await evaluate(`document.querySelector('main').scrollLeft = 100000`);
    await click("nav button");
    await until(`document.querySelector('nav').hidden && ${visible}`, "目次を閉じると見出しが左に隠れた");
    writeFileSync(body, "見出しのない本文。");
    await until(`location.hash === '#p1' && document.querySelector('nav[aria-label="ページ一覧"]')?.querySelectorAll('button').length === 1`, "見出しがない文書のページ一覧が出ない");
  });
}, 45_000);

test.skipIf(!existsSync(CHROME))("文書の live は保存で移動した見出しを追い、ページ移動では前の節の続きを区別する", async () => {
  const text = "## 詳細\n\n前の節。\n\n# 導入\n\n本文。\n\n## 詳細\n\n次の節。\n\n\\newpage\n\n末尾。";
  await withLiveDoc(text, async ({ click, until, evaluate }, body) => {
    const selected = `document.querySelector('nav button[aria-current] span')?.textContent`;
    await click("nav button:last-child");
    await until(`!!document.querySelector('nav button:last-child[aria-current]')`, "同名の見出しを選べない");
    const longer = text.replace("本文。", "本文。\n\n\\newpage\n\n" + "導入の続き。\n\n".repeat(12));
    writeFileSync(body, longer);
    await until(`document.querySelectorAll('main section').length === 3`, "改ページが反映されない");
    expect(await evaluate(`[location.hash, document.querySelector('nav button:last-child').getAttribute('aria-current')]`)).toEqual(["#p2", "location"]);

    await evaluate(`document.querySelector('main').scrollTop = document.querySelector('main section').getBoundingClientRect().height + 16`);
    await until(`location.hash === '#p2' && ${selected} === '導入'`, "ページの途中で始まる節が先に選ばれた");
    await click("nav button:last-child");
    await click('button[aria-label="前のページ"]');
    await click('button[aria-label="次のページ"]');
    writeFileSync(body, longer.replace("本文。", "追記。"));
    await until(`document.querySelector('main').textContent.includes('追記。')`, "追記が届かない");
    expect(await evaluate(`[location.hash, ${selected}]`)).toEqual(["#p2", "導入"]);
  });
}, 45_000);

test.skipIf(!existsSync(CHROME))("A4 Viewer は縦横比を保って画面に収まり、次ページへ送れる", async () => {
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
    const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--window-size=1024,768", "--virtual-time-budget=10000", "--dump-dom", pathToFileURL(path).href], { timeout: 30_000, maxBuffer: 16 << 20 });
    expect(/<pre id="result">([^]*?)<\/pre>/.exec(stdout)?.[1] ?? stdout.slice(-1000)).toBe("pass");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 40_000);
