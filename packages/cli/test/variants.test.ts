import { documentSource } from "@kumu/docs-core/frontmatter";
// kumu variants（単一比較 HTML・manifest・安全な書き戻し）とクライアント生成物の鮮度テスト。
import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { prepareDeck } from "@kumu/slides-google/prepare-deck";
import { main as cliMain } from "../src/cli.ts";
import { main } from "../src/slides.ts";
import { japaneseHome, openChrome, startLive } from "./live-server.ts";
import { applyVariantPatch, inspectTarget, resolveTargetSpec } from "../src/variants/target.ts";
import { evaluateVariants } from "../src/variants/evaluate.ts";

const print = console.log;
const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
afterEach(() => { console.log = print; });

function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "kumu-variants-"));
  return fn(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function writeSampleDeck(dir: string) {
  const deck = join(dir, "deck.json");
  const p1 = join(dir, "p01.json");
  const theme = join(dir, "custom-theme.json");
  writeFileSync(theme, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", colors: { ACCENT: "0055CC" } }, null, 2) + "\n");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "比較試験", theme_file: "./custom-theme.json", pages: ["p01.json"] }, null, 2) + "\n");
  writeFileSync(p1, JSON.stringify({
    apiVersion: "slides/v1",
    kind: "page",
    title: "導入効果の比較",
    body: [
      {
        type: "row",
        items: [
          { type: "card", title: "99.9%", text: "稼働率\n年間 SLA 実績" },
          { type: "card", title: "3.2x", text: "処理速度\n従来比の改善" },
          { type: "card", title: "45 件", text: "導入企業\n本番運用中" },
        ],
      },
    ],
  }, null, 2) + "\n");
  return { deck, p1, theme };
}

test.each([
  [["variants", "deck.json"], "use --out <dir> to generate comparison HTML or --apply"],
  [["variants", "deck.json", "--out", ""], "--out cannot be empty"],
  [["variants", "deck.json", "--out", "o", "--apply", "m.json", "--variant", "v1"], "Choose either --out to generate comparison HTML or --apply"],
  [["variants", "deck.json", "--apply", "m.json"], "Specify --variant <ID> with --apply"],
  [["variants", "deck.json", "--apply", "m.json", "--variant", "v1", "--target", "p01.json"], "Omit --target and --candidates with --apply"],
  [["variants", "deck.json", "--out", "o", "--variant", "v1"], "Use --variant only with --apply"],
] as [string[], string][])("variants 引数エラー %j → %s", async (argv, expected) => {
  const err = await main(argv).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(KumuError);
  expect((err as Error).message).toContain(expected);
});

test("variants で決定論的比較 HTML と manifest を生成し、--apply と --variant original で往復書き戻しできる", () => withTmp(async (dir) => {
  const { deck, p1 } = writeSampleDeck(dir);
  const before = readFileSync(p1, "utf8");
  chmodSync(p1, 0o600);
  const outDir = join(dir, "cmp");
  const printed: string[] = [];
  console.log = (s: unknown) => printed.push(String(s));

  await main(["variants", deck, "--target", "p01.json#/body/0", "--out", outDir, "--copyright", "© Example"]);
  const summary = JSON.parse(printed.at(-1)!) as { html: string; manifest: string; variants: { id: string }[]; page: number; pointer: string };
  expect(existsSync(summary.html)).toBe(true);
  expect(existsSync(summary.manifest)).toBe(true);
  expect(summary.page).toBe(1);
  expect(summary.pointer).toBe("/body/0");
  expect(summary.variants.length).toBeGreaterThanOrEqual(2);

  const html = readFileSync(summary.html, "utf8");
  expect(html).toContain("Content-Security-Policy");
  expect(html).toContain("@font-face");
  expect(html).toContain('id="kumu-boot"');
  if (existsSync(CHROME)) {
    // CSP を外さずに Chrome で開き、比較の画面を組めること（file:// でサーバーなし）
    const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
      "--virtual-time-budget=3000", "--dump-dom", pathToFileURL(summary.html).href], { timeout: 60_000, maxBuffer: 32 << 20 });
    expect(stdout).toContain("KUMU / COMPARE");
    expect(stdout.match(/class="compare-card[ "]/g)?.length).toBe(summary.variants.length + 1);
  }
  expect(readFileSync(p1, "utf8")).toBe(before); // 比較生成では元ファイルを汚さない

  // 表示案を適用しても要素型・ファイル権限を保つ
  const chosenId = summary.variants[0]!.id;
  await main(["variants", deck, "--apply", summary.manifest, "--variant", chosenId, "--copyright", "© Example"]);
  const afterApply = readFileSync(p1, "utf8");
  expect(afterApply).not.toBe(before);
  expect(afterApply.endsWith("\n")).toBe(true);
  expect(JSON.parse(afterApply).body[0].type).toBe("row");
  expect(statSync(p1).mode & 0o777).toBe(0o600);

  // original を指定すると元に戻せる
  await main(["variants", deck, "--apply", summary.manifest, "--variant", "original", "--copyright", "© Example"]);
  expect(readFileSync(p1, "utf8")).toBe(before);
  expect(statSync(p1).mode & 0o777).toBe(0o600);

  // 外部で手動変更された後は楽観ロック（baseHash 不一致）で上書きを拒否する
  writeFileSync(p1, before.replace("導入効果の比較", "手動編集済み"));
  await expect(main(["variants", deck, "--apply", summary.manifest, "--variant", chosenId, "--copyright", "© Example"]))
    .rejects.toThrow("File changed after reading");
}), 120_000);

test("比較の lint 件数はデッキの理由付き suppress を適用する", () => withTmp(async (dir) => {
  const { deck, p1 } = writeSampleDeck(dir);
  const page = JSON.parse(readFileSync(p1, "utf8"));
  page.body = [{ type: "text", text: "AIエージェントで運用する" }];
  writeFileSync(p1, JSON.stringify(page));
  const opts = { copyright: "© Example" };
  const evaluate = () => evaluateVariants(deck, inspectTarget(deck, p1, "/body/0", prepareDeck(deck, opts), 1),
    [{ label: "別案", value: { type: "text", text: "AIエージェントで構築する" } }], { loadOpts: opts });
  expect((await evaluate()).original.diagnostics.some((d) => d.rule === "text/ja-latin-space")).toBe(true);
  page.suppress = [{ rule: "text/ja-latin-space", reason: "製品名の公式表記" }];
  writeFileSync(p1, JSON.stringify(page));
  const suppressed = await evaluate();
  expect(suppressed.original.diagnostics.some((d) => d.rule === "text/ja-latin-space")).toBe(false);
  expect(suppressed.variants[0]!.diagnostics.some((d) => d.rule === "text/ja-latin-space")).toBe(false);
}), 15_000);

test("--candidates の一部失敗は rejected に記録し、テーマファイルの書き換えは拒否する", () => withTmp(async (dir) => {
  const { deck, theme } = writeSampleDeck(dir);
  const cands = join(dir, "cands.json");
  writeFileSync(cands, JSON.stringify([
    { id: "tbl", label: "表にする", description: "簡潔な表", value: { type: "table", rows: [["項目", "値"], ["稼働率", "99.9%"]] } },
    { id: "broken", label: "壊れた案", value: { type: "unknown-component" } },
  ]));
  const printed: string[] = [];
  console.log = (s: unknown) => printed.push(String(s));

  await main(["variants", deck, "--target", "p01.json#/body/0", "--candidates", cands, "--out", join(dir, "out"), "--copyright", "© Example"]);
  const res = JSON.parse(printed.at(-1)!) as { variants: { id: string }[]; rejected: { id: string; error: string }[] };
  expect(res.variants.map((v) => v.id)).toEqual(["tbl"]);
  expect(res.rejected.map((r) => r.id)).toEqual(["broken"]);

  await expect(main(["variants", deck, "--target", `${theme}#/colors`, "--out", join(dir, "bad"), "--copyright", "© Example"]))
    .rejects.toThrow("Cannot edit");
}));

test("kind: element 単体ファイルのルート置換では apiVersion・kind を自動保持する", () => withTmp(async (dir) => {
  const part = join(dir, "part.json");
  writeFileSync(part, JSON.stringify({ apiVersion: "slides/v1", kind: "element", type: "card", title: "単体", text: "本文" }, null, 2) + "\n");
  const printed: string[] = [];
  console.log = (s: unknown) => printed.push(String(s));

  await main(["variants", part, "--out", join(dir, "out"), "--copyright", "© Example"]);
  const res = JSON.parse(printed.at(-1)!) as { manifest: string; variants: { id: string }[] };
  await main(["variants", part, "--apply", res.manifest, "--variant", res.variants[0]!.id, "--copyright", "© Example"]);
  const updated = JSON.parse(readFileSync(part, "utf8"));
  expect(updated.apiVersion).toBe("slides/v1");
  expect(updated.kind).toBe("element");
}));

test("リンクの後の .. は実ファイルとして解決し、比較・検証・保存で同じ実体だけを扱う", () => withTmp(async (dir) => {
  mkdirSync(join(dir, "real/sub"), { recursive: true });
  symlinkSync(join(dir, "real/sub"), join(dir, "link"), "dir");
  const actual = join(dir, "real/page.json"), unrelated = join(dir, "page.json"), deck = join(dir, "deck.json");
  const reference = `${dir}/link/../page.json`;
  const page = (text: string) => JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "リンクの検証", body: [{ type: "text", text }] }) + "\n";
  writeFileSync(actual, page("実体本文"));
  const untouched = page("別のファイル");
  writeFileSync(unrelated, untouched);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "リンク", pages: [reference] }));
  const opts = { copyright: "© Example", logWarnings: false };
  const prepared = prepareDeck(deck, opts);
  const target = inspectTarget(deck, reference, "/body/0", prepared);
  expect(target.editable).toBe(true);
  expect(target.element).toEqual({ type: "text", text: "実体本文" });
  expect(inspectTarget(deck, unrelated, "/body/0", prepared).editable).toBe(false);
  for (const path of [reference, "link/../page.json"]) {
    const spec = resolveTargetSpec(deck, `${path}#/body/0`, prepared);
    expect(realpathSync.native(spec.file)).toBe(realpathSync.native(actual));
  }

  const next = { type: "text", text: "候補本文" };
  const result = await evaluateVariants(deck, target, [{ id: "next", label: "次", value: next }], { loadOpts: opts });
  expect(result.original.svg).toContain("実体本文");
  expect(result.variants[0]!.svg).toContain("候補本文");
  expect(readFileSync(actual, "utf8")).toBe(page("実体本文"));
  expect(readFileSync(unrelated, "utf8")).toBe(untouched);

  expect(() => applyVariantPatch(deck, { file: reference, pointer: target.pointer, baseHash: target.baseHash, value: { type: "unknown-element" } }, opts)).toThrow();
  expect(readFileSync(actual, "utf8")).toBe(page("実体本文"));
  const applied = applyVariantPatch(deck, { file: reference, pointer: target.pointer, baseHash: target.baseHash, value: next }, opts);
  expect(applied.file).toBe(realpathSync.native(actual));
  expect(JSON.parse(readFileSync(actual, "utf8")).body[0]).toEqual(next);
  expect(readFileSync(unrelated, "utf8")).toBe(untouched);

  const alias = join(dir, "alias.json");
  symlinkSync(actual, alias);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "リンク", pages: [alias] }));
  const linked = inspectTarget(deck, alias, "/body/0", prepareDeck(deck, opts));
  applyVariantPatch(deck, { file: alias, pointer: linked.pointer, baseHash: linked.baseHash, value: { type: "text", text: "再編集" } }, opts);
  expect(lstatSync(alias).isSymbolicLink()).toBe(true);
  expect(JSON.parse(readFileSync(actual, "utf8")).body[0].text).toBe("再編集");
  expect(readFileSync(unrelated, "utf8")).toBe(untouched);
}));

test("文書（docs/v1）を variants に渡すと閲覧用の live を案内する", () => withTmp(async (dir) => {
  const doc = join(dir, "doc.md");
  writeFileSync(doc, documentSource({ apiVersion: "docs/v1", kind: "document", name: "文書" }));
  await expect(cliMain(["variants", doc, "--out", join(dir, "o")])).rejects.toThrow(`kumu live ${doc}`);
}));

test.skipIf(!existsSync(CHROME))("live の編集画面: ページの一覧・要素の選択・案の切り替え・指示・注釈・反映と元に戻す・Agent の提案・スライドショー", () => withTmp(async (dir) => {
  const { deck, p1 } = writeSampleDeck(dir);
  writeFileSync(join(dir, "p02.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "二枚目", body: [{ type: "text", text: "本文" }] }));
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "編集画面", pages: ["p01.json", "p02.json"] }));
  const original = readFileSync(p1, "utf8");
  const srv = await startLive(["live", deck, "--port", "0", "--no-open", "--feedback", "--copyright", "© Example"], { home: japaneseHome(dir) });
  const chrome = await openChrome(join(dir, "profile"));
  const { evaluate, until, key } = chrome;
  const poll = (args: string[]) => {
    const child = Bun.spawnSync([process.execPath, "packages/cli/src/cli.ts", "live-poll", ...args], { cwd: join(import.meta.dir, "../../.."), stdout: "pipe", stderr: "pipe" });
    if (child.exitCode !== 0) throw new Error(child.stderr.toString());
    return JSON.parse(child.stdout.toString());
  };
  const side = `document.querySelector('aside')`, cards = `${side}.querySelectorAll('button[aria-pressed]')`;
  const current = `Array.from(document.querySelectorAll('nav button')).findIndex(b => b.getAttribute('aria-current') === 'true')`;
  try {
    await chrome.open(srv.url);
    await until(`document.querySelectorAll('nav button').length === 2 && !!document.querySelector('nav svg') && !!document.querySelector('main svg [data-kumu-path="/body/0/items/0"]')`, "ページの一覧とページが出ない");
    expect(await evaluate<boolean>(`!${side}`)).toBe(true);
    await evaluate(`window.kept = 1`);
    // サーバーに届く前・処理後のどちらで PUT が遅れても、解除や次の選択を追い越さない
    for (const phase of ["before", "after"]) for (const clear of [true, false]) {
      await evaluate(`window.originalFetch=window.fetch;window.holdSelection=true;window.releaseSelection=null;window.proposalPosts=0;window.selectionMethods=[];window.fetch=async(...args)=>{
        if(String(args[0]).endsWith('/api/slides/proposals')&&args[1]?.method==='POST')window.proposalPosts++;
        const hold=String(args[0]).endsWith('/api/slides/selection')&&args[1]?.method==='PUT'&&window.holdSelection;
        if(hold){window.holdSelection=false;if(${JSON.stringify(phase)}==='before')await new Promise(resolve=>window.releaseSelection=resolve)}
        const response=await window.originalFetch(...args);
        if(hold&&${JSON.stringify(phase)}==='after')await new Promise(resolve=>window.releaseSelection=resolve);
        if(String(args[0]).endsWith('/api/slides/selection'))window.selectionMethods.push(args[1]?.method);
        return response;
      }`);
      await chrome.click('main svg [data-kumu-path="/body/0/items/0"]');
      await until(`!!window.releaseSelection`, "選択要求を待てない");
      if (clear) await key("Escape");
      else await chrome.click('main svg [data-kumu-path="/body/0/items/1"]');
      await evaluate(`window.releaseSelection()`);
      await until(clear ? `window.selectionMethods.at(-1)==='DELETE' && !${side}` : `${cards}.length >= 2 && ${side}.textContent.includes('p01.json#/body/0/items/1')`, "解除・次の選択が反映されない");
      expect(await evaluate<number>(`window.proposalPosts`)).toBe(clear ? 0 : 1);
      expect((await (await fetch(srv.origin + "/api/slides/selection")).json()).selection?.pointer ?? null).toBe(clear ? null : "/body/0/items/1");
      await evaluate(`window.fetch=window.originalFetch`);
      if (!clear) { await key("Escape"); await until(`!${side}`, "選択が外れない"); }
    }
    // 一度失敗しても、直列キューは次の操作を受け付ける
    await evaluate(`window.originalFetch=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).endsWith('/api/slides/selection')&&args[1]?.method==='PUT')throw Error('選択の通信失敗');return window.originalFetch(...args)}`);
    await chrome.click('main svg [data-kumu-path="/body/0/items/0"]');
    await until(`document.body.textContent.includes('選択の通信失敗')`, "通信失敗を示さない");
    await evaluate(`window.fetch=window.originalFetch`);
    // 要素を押すと、その要素の案が届く
    await chrome.click('main svg [data-kumu-path="/body/0/items/0"]');
    await until(`${cards}.length >= 2 && ${side}.textContent.includes('p01.json#/body/0/items/0')`, "押した要素の案が出ない");
    if (!(await evaluate<boolean>(`${cards}[0].getAttribute('aria-pressed') === 'true'`))) throw Error("組み込みの案が元の状態から始まらない");
    await key("]");
    await until(`${cards}[1].getAttribute('aria-pressed') === 'true' && document.body.textContent.includes('案 1「')`, "] で案が替わらない");
    // キーで動かしたあとのフォーカスは見える
    expect(await evaluate<boolean>(`(() => { const b = ${cards}[0]; b.focus(); const css = getComputedStyle(b); return b.matches(':focus-visible') && css.outlineStyle !== 'none'; })()`)).toBe(true);
    await key("1");
    // 指示は Enter で送り、live-poll が表示中の案と画像を受け取る
    await evaluate(`${side}.querySelector('textarea[aria-label="Agent への指示"]').focus()`);
    await chrome.send("Input.insertText", { text: "この案を少し詰めて" });
    await key("Enter");
    const received = poll([srv.url, "--out", join(dir, "inbox")]);
    expect(received).toMatchObject({ kind: "slides", prompt: "この案を少し詰めて", pointer: "/body/0/items/0" });
    expect(received.variantId).not.toBe("original");
    await until(`${side}.textContent.includes('Agent が受信しました')`, "受信を画面に出さない");
    poll([srv.url, "--ack", received.id]);
    // 注釈: クリックでコメント、空欄は送らない
    await evaluate(`${side}.querySelectorAll('button[aria-pressed]')[0].click()`);
    await evaluate(`Array.from(${side}.querySelectorAll('button')).find(b => b.textContent === 'コメント・手書き').click()`);
    await until(`!!document.querySelector('[data-live-annotation]')`, "注釈の画面が開かない");
    await chrome.click("[data-live-annotation]");
    await until(`!!document.querySelector('textarea[aria-label="コメント 1"]')`, "コメントを足せない");
    await evaluate(`Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent === 'Agent に送信').click()`);
    await until(`document.body.textContent.includes('コメント 1 に指示を入力するか')`, "空のコメントを送った");
    await evaluate(`document.querySelector('textarea[aria-label="コメント 1"]').focus()`);
    await chrome.send("Input.insertText", { text: "ここを強調" });
    // 別の提案が届いても、注釈を開いたときの案と画像に指示を添える
    const replacement = await (await fetch(srv.origin + "/api/slides/proposals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: "p01.json#/body/0/items/1" }) })).json();
    expect(replacement.status).toBe("pending");
    await until(`${side}.textContent.includes('p01.json#/body/0/items/1')`, "新しい提案が届かない");
    await evaluate(`Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent === 'Agent に送信').click()`);
    await until(`!document.querySelector('[role=dialog]')`, "送ったあとに注釈の画面が閉じない");
    const annotated = poll([srv.url, "--out", join(dir, "inbox")]);
    expect(annotated.comments[0].text).toBe("ここを強調");
    expect(annotated.pointer).toBe("/body/0/items/0");
    expect(annotated.variantId).toBe("original");
    poll([srv.url, "--ack", annotated.id]);
    // 採用すると原稿に書き、読み直さずに描き直す。元に戻すで戻る
    await key("1");
    await evaluate(`Array.from(${side}.querySelectorAll('button')).find(b => b.textContent === 'この案を採用').click()`);
    await until(`document.body.textContent.includes('反映しました') && !${side}`, "反映しない");
    expect(readFileSync(p1, "utf8")).not.toBe(original);
    await evaluate(`Array.from(document.querySelectorAll('header button')).find(b => b.textContent === '元に戻す (Undo)').click()`);
    await until(`document.body.textContent.includes('直前の変更を元に戻しました')`, "元に戻さない");
    expect(readFileSync(p1, "utf8")).toBe(original);
    expect(await evaluate<number>(`window.kept`)).toBe(1);
    // Agent の提案は、開いている画面に届き、案 1 から見せる
    const proposal = await (await fetch(srv.origin + "/api/slides/proposals", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: "p01.json#/body/0", title: "エージェント案", variants: [{ id: "tbl", label: "表で比較", value: { type: "table", rows: [["指標", "値"], ["稼働率", "99.9%"]] } }] }) })).json();
    expect(proposal.status).toBe("pending");
    await until(`${side}?.textContent.includes('エージェント案') && ${cards}[1]?.getAttribute('aria-pressed') === 'true'`, "Agent の提案が案 1 から出ない");
    // サムネイルの中のリンクでは移動しない
    expect(await evaluate<boolean>(`(() => { const a = document.createElementNS('http://www.w3.org/2000/svg', 'a'); a.setAttribute('href', '#moved'); document.querySelector('nav svg').append(a); const e = new MouseEvent('click', { bubbles: true, cancelable: true }); a.dispatchEvent(e); return e.defaultPrevented; })()`)).toBe(true);
    await key("Escape");
    await until(`!${side}`, "Esc で選択を閉じない");
    expect((await (await fetch(srv.origin + "/api/slides/proposals/" + proposal.id)).json()).status).toBe("discarded");
    await key("ArrowDown");
    await until(`${current} === 1 && location.hash === '#p2'`, "↓ で次のページへ進まない");
    await key("Enter", 2);
    await until(`!!document.querySelector('.live-slideshow svg')`, "スライドショーが始まらない");
    // 編集画面で止めるリンクも、スライドショー内では viewer に渡す
    expect(await evaluate<boolean>(`(() => { const a=document.createElementNS('http://www.w3.org/2000/svg','a');a.setAttribute('href','https://example.com/');document.querySelector('.live-slideshow svg').append(a);let prevented;document.addEventListener('click',e=>{prevented=e.defaultPrevented;e.preventDefault()},{once:true});a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));return prevented })()`)).toBe(false);
    await key("ArrowLeft");
    await key("Escape");
    await until(`!document.querySelector('.live-slideshow')`, "Esc で編集画面に戻らない");
    expect(await evaluate<number>(current)).toBe(0); // スライドショーで送ったページに戻る
  } finally { await chrome.close(); await srv.stop(); }
}), 120_000);
