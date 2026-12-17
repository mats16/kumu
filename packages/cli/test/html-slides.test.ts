import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { japaneseHome, liveEvents, startLive, openChrome, CHROME } from "./live-server.ts";

test("HTML の WebP 出力は取得できないアイコン名を標準エラーに出す", () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-icon-warning-"));
  try {
    const file = join(dir, "slides.html");
    writeFileSync(file, '<section data-slide id="one"><img data-icon="tabler:missing" style="position:absolute;left:0px;top:0px;width:48px;height:48px"></section>');
    for (const args of [["--out", dir, "--changed"], ["--base64"]]) {
      const script = `import { main } from "./packages/cli/src/slides.ts";
        const request = globalThis.fetch;
        globalThis.fetch = (url, init) => url.startsWith("https://wsrv.nl/") ? new Response(null, {status: 503}) : request(url, init);
        await main(${JSON.stringify(["render", file, "--copyright", "© Example", ...args])});`;
      const result = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, KUMU_HOME: japaneseHome(dir) } });
      expect(result.stderr.toString()).toContain("Warning: Could not draw icon: tabler:missing");
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout.toString())).toBeTruthy();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Live はサーバーで HTML を解析し、保存すると変更したページを読み直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-html-live-"));
  const file = join(dir, "slides.html");
  const css = join(dir, "theme.css");
  writeFileSync(css, ":root{--accent:#112233}");
  const save = (text: string) =>
    writeFileSync(
      file,
      `<title>運行状況</title><link rel="stylesheet" href="theme.css"><section data-slide id="one"><article id="card"><p style="color:var(--accent)">${text}</p></article><p><a href="#two">Next</a></p><img data-icon="tabler:database" style="position:absolute;top:100px;left:60px;width:48px;height:48px;color:var(--accent)" alt="DB"></section><section data-slide id="two"><p>Two</p></section>`,
    );
  save("One");
  try {
    const live = await startLive(["live", file, "--no-open", "--copyright", "© Example"], { home: japaneseHome(dir) });
    try {
      const shell = await fetch(live.url);
      expect(shell.headers.get("content-security-policy")).toMatch(/img-src [^;]*https:\/\/api\.iconify\.design/);
      const events = await liveEvents(live.url);
      try {
        const first = await events.next("session");
        expect(first.error).toBe("");
        expect(first.input.deck.pages[0].nodes[0].paragraphs[0].runs[0].text).toBe("One");
        const plan = await fetch(live.origin + "/api/slides/publish/plan", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: live.origin, "X-Kumu-Preview": first.previewId },
          body: JSON.stringify({ revision: first.revision }),
        });
        expect(await plan.json()).toMatchObject({ kind: "new", name: expect.stringMatching(/_運行状況$/) });
        const publish = await fetch(live.origin + "/api/slides/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: live.origin, "X-Kumu-Preview": first.previewId },
          body: JSON.stringify({ revision: first.revision, action: "new", name: "" }),
        });
        expect(publish.status).toBe(400);
        expect(first.mode).toBe("claude");
        expect(first.input.pageSources[0][first.file]).toBeTruthy();
        expect((await fetch(live.origin + "/api/slides/selection")).status).toBe(404);
        const chat = (htmlStart: number) => fetch(live.origin + "/api/slides/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: live.origin, "X-Kumu-Preview": first.previewId },
          body: JSON.stringify({ page: 1, revision: first.revision, htmlStart, prompt: "Edit" }),
        });
        expect((await chat(first.input.htmlPages[1].root.source.range[0])).status).toBe(400);
        if (existsSync(CHROME)) {
          const chrome = await openChrome(join(dir, "profile"));
          try {
            await chrome.open(live.url);
            await chrome.until(
              '!!document.querySelector(".live-stage-frame .kumu-html-page")?.shadowRoot?.textContent.includes("One")',
              "HTML を直接表示できない",
            );
            const icon = 'document.querySelector(".live-stage-frame .kumu-html-page").shadowRoot.querySelector("img")';
            expect(await chrome.evaluate(icon + ".src")).toBe("https://api.iconify.design/tabler/database.svg?color=%23112233");
            expect(await chrome.evaluate(icon + ".alt")).toBe("DB");
            expect(await chrome.evaluate('!!document.querySelector(".live-stage-frame svg")')).toBeFalse();
            await chrome.until('!!document.querySelector(".live-rail")', "スライドが開かない");
            await chrome.evaluate('document.querySelector(".live-stage-frame .kumu-html-page").shadowRoot.querySelector("p").click()');
            await chrome.until('document.querySelector(".live-chip:last-child")?.textContent.includes("p · L1")', "HTML 要素が選択されない");
            await chrome.click(".live-chip:first-child");
            await chrome.until('document.querySelector(".live-chip:only-child")?.textContent.includes("#card")', "親のカードを選択できない");
            await chrome.evaluate('document.querySelector(".live-stage-frame .kumu-html-page").shadowRoot.querySelector("a").click()');
            await chrome.until(
              'document.querySelector(".live-stage-frame .kumu-html-page").shadowRoot.textContent.includes("Two")',
              "リンク先に進まない",
            );
            await chrome.click('[aria-label="ページの点検"]');
            await chrome.until('!!document.querySelector(".live-side")', "点検欄が開かない");
            expect(await chrome.evaluate('document.querySelector(".live-side .live-hint").textContent')).toContain("チャット");
          } finally {
            await chrome.close();
          }
        }
        save("New");
        const next = await events.next("session", s => s.revision !== first.revision);
        expect(next.error).toBe("");
        expect((await chat(first.input.htmlPages[0].root.children[0].source.range[0])).status).toBe(409);
        expect(next.input.deck.pages[0].nodes[0].paragraphs[0].runs[0].text).toBe("New");
        expect(next.input.deck.pages[1]).toEqual(first.input.deck.pages[1]);
        writeFileSync(css, ":root{--accent:#990000}");
        const styled = await events.next("session", s => s.revision !== next.revision);
        expect(styled.input.deck.pages[0].nodes[0].paragraphs[0].runs[0].color.hex).toBe("990000");
      } finally {
        await events.close();
      }
    } finally {
      await live.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("Chrome の指定は HTML のセッションに影響しない", async () => {
  const { liveClient, sessions } = await import("../src/live/sessions.ts");
  const cwd = mkdtempSync(join(tmpdir(), "kumu-chrome-")),
    live = sessions(1);
  const a = liveClient({ cwd, env: { KUMU_CHROME: "./chrome-a" } });
  const b = liveClient({ cwd, env: { KUMU_CHROME: "./chrome-b" } });
  const args = ["live", "slides.html", "--feedback", "--copyright", "© Example"];
  try {
    writeFileSync(join(cwd, "slides.html"), '<section id="a" data-slide><p>Text</p></section>');
    expect(a.env.KUMU_CHROME).toBeUndefined();
    const first = await live.open(a, args);
    const second = await live.open(b, args);
    expect(second.sessionId).toBe(first.sessionId);
    expect((await live.open(a, args)).reused).toBeTrue();
  } finally {
    live.disconnect(a);
    live.disconnect(b);
    rmSync(cwd, { recursive: true, force: true });
  }
}, 15000);

test.skipIf(!existsSync(CHROME))(
  "単体ビューアーは原稿を隔離表示し、ページリンクとノートとフッターを保つ",
  async () => {
    const { htmlSlides } = await import("@kumu/slides-google/html-deck");
    const dir = mkdtempSync(join(tmpdir(), "kumu-standalone-"));
    const chrome = await openChrome(join(dir, "profile"));
    try {
      const viewer = join(dir, "index.html");
      writeFileSync(viewer, await htmlSlides("fixtures/html/example.html", { copyright: "© Example", logWarnings: false }));
      await chrome.open(new URL("file://" + viewer).href);
      const shadow = 'document.querySelector(".kumu-html-page")?.shadowRoot';
      await chrome.until(shadow + '?.querySelector("article")?.getBoundingClientRect().width > 0', "HTML の本文が見えない");
      expect(await chrome.evaluate('!!document.querySelector(".kumu-viewer-pages svg.kumu-viewer-page")')).toBeFalse();
      expect(await chrome.evaluate(shadow + '?.querySelector("footer")?.textContent')).toBe("© Example");
      const ratio = await chrome.evaluate<number>(
        shadow +
          '?.querySelector("article").getBoundingClientRect().width/document.querySelector(".kumu-html-page").getBoundingClientRect().width',
      );
      expect(ratio).toBeCloseTo(560 / 1280, 3);
      const shift = await chrome.evaluate<number>(`parseFloat(getComputedStyle(${shadow}.querySelector("h1 span")).top)`);
      expect(shift).toBeCloseTo(-2.85, 1);
      if (await chrome.evaluate('CSS.supports("-webkit-font-smoothing", "antialiased")'))
        expect(await chrome.evaluate(`getComputedStyle(${shadow}.querySelector("h1 span")).webkitFontSmoothing`)).toBe("antialiased");
      expect(await chrome.evaluate('JSON.parse(document.querySelector("#kumu-data").textContent).deck.pages[0].notes')).toContain("再測定");
      await chrome.evaluate(shadow + '?.querySelector("a").click()');
      await chrome.until(shadow + '?.querySelector("table")?.textContent.includes("翌日")', "リンク先に進まない");
      expect(await chrome.evaluate(`getComputedStyle(${shadow}.querySelector("img")).objectFit`)).toBe("contain");
      const widths = await chrome.evaluate<number[]>(`Array.from(${shadow}.querySelectorAll("th"), c => c.getBoundingClientRect().width)`);
      expect(widths).toHaveLength(2);
      expect(widths[0]!).toBeCloseTo(widths[1]!, 1);
      expect(await chrome.evaluate(shadow + '?.querySelectorAll("footer")[1]?.textContent')).toBe("2");
    } finally {
      await chrome.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  30000,
);

test.skipIf(!existsSync(CHROME))("数字を含む書体名を単一の CSS 文字列として表示する", async () => {
  const { toHtml } = await import("@kumu/render/html");
  const { prepareInput } = await import("@kumu/slides-google/prepare-deck");
  const dir = mkdtempSync(join(tmpdir(), "kumu-font-"));
  const chrome = await openChrome(join(dir, "profile"));
  try {
    const { scene } = await prepareInput("/a.html", { files: { "/a.html": '<section data-slide id="s"><p>Text</p></section>' }, logWarnings: false });
    const viewer = join(dir, "index.html");
    writeFileSync(viewer, toHtml(scene, { fonts: [], htmlPages: [{
      lang: "en", root: { tag: "section", style: { "font-family": "M PLUS 2" }, children: ["Text"] },
    }] }));
    await chrome.open(new URL("file://" + viewer).href);
    const root = 'document.querySelector(".kumu-html-page")?.shadowRoot?.querySelector("section")';
    await chrome.until("!!" + root, "HTML の本文が見えない");
    expect(await chrome.evaluate(`getComputedStyle(${root}).fontFamily`)).toBe('"M PLUS 2"');
  } finally {
    await chrome.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("スライドの旧 JSON は Live 起動・Google 通信・出力の前に拒否する", async () => {
  const { main } = await import("../src/dispatch.ts");
  for (const file of ["fixtures/samples/cover.json", "fixtures/html/deck.json"]) {
    for (const args of [["pages", file], ["lint", file], ["requests", file], ["render", file, "--base64"],
      ["html", file, "--out", "unused"], ["live", file, "--no-open"], ["compare", file, "--presentation", "pid", "--out", "unused"],
      ["new", "folder", "20261216_test", file], ["plan", file], ["apply", file]]) {
      await expect(main(args)).rejects.toThrow(".html slide deck");
    }
    await expect(main(["refs-dump", file])).rejects.toThrow("ledger");
  }
  await expect(main(["schema", "slides"])).rejects.toThrow("HTML slides");
  await expect(main(["variants", "slides.html"])).rejects.toThrow("Unknown command");
});

test("HTML の事実 ID を台帳と照合し、本文とノートを出典別に追える", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-html-refs-"));
  try {
    const file = join(dir, "slides.html");
    const ledger = join(dir, "refs.json");
    writeFileSync(ledger, JSON.stringify({ apiVersion: "refs/v1", kind: "refs", sources: {},
      facts: { F1: { category: "hypothesis", claim: "Sales 12%" }, F2: { category: "hypothesis", claim: "UNPUBLISHED 45%" } } }));
    const html = '<meta name="kumu-refs" content="refs.json"><section data-slide id="one" data-facts="F1"><h1>Sales 45%</h1><aside data-notes>Details</aside></section>';
    writeFileSync(file, html);
    const run = (cmd: string) => Bun.spawnSync([process.execPath, "packages/cli/src/cli.ts", cmd, file], { env: { ...process.env, KUMU_HOME: japaneseHome(dir) } });
    const dump = run("refs-dump");
    expect(dump.exitCode).toBe(0);
    expect(dump.stdout.toString()).toContain("pages: p1");
    expect(dump.stdout.toString()).toContain("Sales 45%");
    expect(dump.stdout.toString()).toContain("Details");
    const lint = run("lint");
    expect(lint.stdout.toString(), lint.stderr.toString()).toContain("ref/unbacked-number");
    expect(lint.stdout.toString()).toContain("data-facts");
    expect(lint.stdout.toString()).toContain("UNPUBLISHED");
    const { htmlSlides } = await import("@kumu/slides-google/html-deck");
    for (const [source, rule] of [[html, "ref/unbacked-number"], [html.replace(' data-facts="F1"', ""), "ref/no-facts"]] as const) {
      writeFileSync(file, source);
      const viewer = await htmlSlides(file, { logWarnings: false });
      expect(viewer).toContain(rule);
      expect(viewer).not.toContain("UNPUBLISHED");
    }
    writeFileSync(file, html.replace("Sales 45%", "Source: survey 12%<br>Sales 45%"));
    expect(run("lint").stdout.toString()).toContain("ref/unbacked-number");
    writeFileSync(file, html.replace("<h1>Sales 45%</h1>", '<p style="width:200px">Sales 12%<br>Source: long survey report on sales growth 36%</p><p>出典：回答率 45%</p><table><tr><td>Sales 12%<br>Source: survey 67%</td></tr></table>'));
    const backed = run("lint");
    expect(backed.exitCode, backed.stderr.toString()).not.toBe(2);
    expect(backed.stdout.toString()).not.toContain("ref/unbacked-number");
    for (const [bad, reason] of [["F3", "Unknown ID"], ["F1 F1", "distinct"]] as const) {
      writeFileSync(file, html.replace("F1", bad));
      expect(run("refs-dump").stderr.toString()).toContain(reason);
    }
    writeFileSync(file, html.slice(html.indexOf("<section")));
    expect(run("refs-dump").stderr.toString()).toContain("kumu-refs");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20000);
