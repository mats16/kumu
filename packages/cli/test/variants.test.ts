// kumu variants（単一比較 HTML・manifest・安全な書き戻し）とクライアント生成物の鮮度テスト。
import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { prepareDeck } from "@kumu/slides-google/engine";
import { main as cliMain } from "../src/cli.ts";
import { main } from "../src/slides.ts";
import { bundleLiveClients } from "../tools/gen_live.ts";
import { LIVE_JS } from "../src/live-client.gen.ts";
import { applyVariantPatch, evaluateVariants, inspectTarget, resolveTargetSpec } from "../src/variants.ts";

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

test("live-client.gen.ts が今のコードからまとめたものと同じ（違えば bun packages/cli/tools/gen_live.ts）", async () => {
  expect(await bundleLiveClients()).toBe(readFileSync(join(import.meta.dir, "../src/live-client.gen.ts"), "utf8"));
});

test.each([
  [["variants", "deck.json"], "どちらか 1 つを渡す"],
  [["variants", "deck.json", "--out", ""], "--out は空にできない"],
  [["variants", "deck.json", "--out", "o", "--apply", "m.json", "--variant", "v1"], "どちらか 1 つを渡す"],
  [["variants", "deck.json", "--apply", "m.json"], "--variant <ID> で渡す"],
  [["variants", "deck.json", "--apply", "m.json", "--variant", "v1", "--target", "p01.json"], "一緒に書けない"],
  [["variants", "deck.json", "--out", "o", "--variant", "v1"], "--apply と一緒に使う"],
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
  expect(html).toContain('id="kumu-compare-data"');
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
    .rejects.toThrow("外部で変更された");
}));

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
    .rejects.toThrow("書き換えられない");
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

test("文書（docs/v1）を variants・live に渡すとスライド専用コマンドの案内で止まる", () => withTmp(async (dir) => {
  const doc = join(dir, "doc.json");
  writeFileSync(doc, JSON.stringify({ apiVersion: "docs/v1", kind: "document", title: "文書", body: "body.md" }));
  for (const cmd of ["variants", "live"]) {
    await expect(cliMain([cmd, doc, ...(cmd === "variants" ? ["--out", join(dir, "o")] : ["--no-open"])]))
      .rejects.toThrow(`${cmd} はスライド（slides/v1）のコマンド`);
  }
}));

test.skipIf(!existsSync(CHROME))("比較中のキーを背景へ渡さず、新しい書体サブセットを読み、閉じるとキー操作が戻る", () => withTmp(async (dir) => {
  const item = { id: "original", label: "元", description: "", value: {}, errors: 0, warnings: 0, diagnostics: [], svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>' };
  const fonts = [{ family: "Test", weight: 400, woff2: "A".repeat(24) + "first" }];
  const data = { file: "/page.json", target: "page.json", pointer: "", page: 1, baseHash: "test", proposalId: "test", original: item, variants: [{ ...item, id: "next", label: "次" }], fonts, ancestors: [] };
  const setup = `window.liveEvents = {};
window.fontLoads = [];
window.sentFeedback = [];
window.EventSource = class { addEventListener(name, callback) { window.liveEvents[name] = callback; } };
window.FontFace = class { constructor(family, source) { this.source = source; } async load() { window.fontLoads.push(this.source); return this; } };
document.fonts.add = () => document.fonts;
window.fetch = async (url, init) => {
  if (String(url).endsWith("/feedback")) { window.sentFeedback.push(JSON.parse(init.body)); return { ok: true, text: async () => JSON.stringify({ id: "abcdef123456", status: "queued" }) }; }
  if (String(url).endsWith("/feedback/abcdef123456")) return { ok: true, text: async () => JSON.stringify({ status: "received" }) };
  const data = ${JSON.stringify(data)};
  if (String(url).includes('/second')) data.fonts[0].woff2 = 'A'.repeat(24) + 'other';
  return { ok: true, text: async () => JSON.stringify(String(url).endsWith('/state') ? { proposalId: 'test' } : data) };
};`;
  const check = `(async () => {
    const root = document.getElementById('kumu-root');
    let backgroundKeys = 0;
    root.addEventListener('keydown', () => backgroundKeys++);
    for (let i = 0; i < 100 && !document.querySelector('header'); i++) await new Promise(r => setTimeout(r, 10));
    if (!document.querySelector('header')) throw Error('比較が開かない');
    await window.liveEvents.proposal({ data: JSON.stringify({ id: 'second' }) });
    if (window.fontLoads.length !== 2) throw Error('先頭の同じ別サブセットが読まれない');
    await window.liveEvents.proposal({ data: JSON.stringify({ id: 'second' }) });
    if (window.fontLoads.length !== 2) throw Error('同じサブセットを重複して読んだ');
    const annotate = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'コメント・手書き');
    annotate.click();
    const frame = document.querySelector('[data-live-annotation]');
    if (!frame) throw Error('注釈画面が開かない');
    frame.setPointerCapture = () => {};
    const rect = frame.getBoundingClientRect();
    const pointer = (type, x, y) => frame.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, bubbles: true, clientX: rect.left + x * rect.width, clientY: rect.top + y * rect.height }));
    pointer('pointerdown', 0.1, 0.2); pointer('pointerup', 0.1, 0.2);
    pointer('pointerdown', 0.25, 0.4); pointer('pointerup', 0.25, 0.4);
    const comment = document.querySelector('textarea[aria-label="コメント 2"]');
    comment.value = 'カードを強調'; comment.dispatchEvent(new Event('input'));
    pointer('pointerdown', 0.1, 0.1); pointer('pointermove', 0.3, 0.3); pointer('pointerup', 0.3, 0.3);
    if (!frame.querySelector('polyline')) throw Error('手書きが描けない');
    const variantCount = document.querySelectorAll('section').length;
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
    if (document.querySelectorAll('section').length !== variantCount) throw Error('注釈中に背景の比較が変わった');
    const submit = Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent === 'Agent に送信');
    submit.click();
    if (window.sentFeedback.length || !document.body.textContent.includes('コメント 1 に指示を入力するか')) throw Error('空欄を飛ばしてピン番号が変わった');
    const firstComment = document.querySelector('textarea[aria-label="コメント 1"]');
    firstComment.value = '見出しを強調'; firstComment.dispatchEvent(new Event('input'));
    submit.click();
    for (let i = 0; i < 100 && document.querySelector('[role=dialog]'); i++) await new Promise(r => setTimeout(r, 10));
    const sent = window.sentFeedback[0];
    if (sent?.variantId !== 'next' || sent.proposalId !== 'test' || sent.comments[0]?.text !== '見出しを強調' || sent.comments[1]?.text !== 'カードを強調' || sent.strokes.length !== 1) throw Error('表示中の案と注釈が届かない');
    if (!document.body.textContent.includes('Agent が受信しました')) throw Error('受信状態が反映されない');
    const note = document.querySelector('input[aria-label="Agent への指示"]');
    note.value = 'Enter で送信';
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && window.sentFeedback.length < 2; i++) await new Promise(r => setTimeout(r, 10));
    if (window.sentFeedback[1]?.prompt !== 'Enter で送信') throw Error('Enter で指示が届かない');
    root.focus();
    const key = value => root.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
    for (const value of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Home', 'End', ' ']) key(value);
    if (backgroundKeys) throw Error('背景へキーが届いた');
    key('g');
    if (!document.querySelector('section')) throw Error('比較のキー操作が届かない');
    key('Escape');
    key('ArrowRight');
    if (backgroundKeys !== 1) throw Error('閉じた後も背景が操作できない');
    return 'pass';
  })().then(value => document.getElementById('result').textContent = value, error => document.getElementById('result').textContent = String(error));`;
  const html = join(dir, "keyboard.html");
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><body><div id="kumu-root" tabindex="0"></div><pre id="result"></pre><script>${setup}</script><script>${LIVE_JS}</script><script>${check}</script></body>`);
  const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
    "--virtual-time-budget=10000", "--dump-dom", pathToFileURL(html).href], { timeout: 60_000, maxBuffer: 8 << 20 });
  expect(/<pre id="result">([^]*?)<\/pre>/.exec(stdout)?.[1] ?? stdout.slice(-2000)).toBe("pass");
}), 120_000);
