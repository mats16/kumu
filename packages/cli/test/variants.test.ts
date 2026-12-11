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
import { htmlLoaded } from "@kumu/slides-google/html-deck";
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

test.skipIf(!existsSync(CHROME))("live の編集画面: ページの一覧・案の切り替え・案の書体・注釈と指示・スライドショー", () => withTmp(async (dir) => {
  const { deck } = writeSampleDeck(dir);
  writeFileSync(join(dir, "p02.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "二枚目", body: [{ type: "text", text: "本文" }] }));
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "編集画面", pages: ["p01.json", "p02.json"] }));
  // 埋め込みスクリプトを足すため、CSP を外した実際の index.html で動かす
  const page = (await htmlLoaded(prepareDeck(deck, { copyright: "© Example" }), { copyright: "© Example" })).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "");
  const item = { id: "original", label: "元", description: "", value: {}, errors: 0, warnings: 0, diagnostics: [], svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><text><tspan font-family="Noto Sans JP" font-weight="400">字</tspan></text></svg>' };
  const data = { file: "/page.json", target: "page.json", pointer: "", page: 1, baseHash: "test", proposalId: "test", original: item, variants: [{ ...item, id: "next", label: "次" }], ancestors: [], editable: true, elements: ["/body/0", "/body/0/items/0", "/body/0/items/1", "/body/0/items/2"] };
  const setup = `window.liveEvents = {};
window.fontLoads = [];
window.sentFeedback = [];
window.appliedVariants = [];
window.EventSource = class { addEventListener(name, callback) { window.liveEvents[name] = callback; } };
const loadFont = document.fonts.load.bind(document.fonts);
document.fonts.load = (font, text) => { window.fontLoads.push(font + "|" + text); return window.holdFont && text.includes("遅") ? window.holdFont : loadFont(font, text); };
window.fetch = async (url, init) => {
  if (String(url).endsWith("/apply")) window.appliedVariants.push(JSON.parse(init.body));
  if (String(url).endsWith("/feedback")) { window.sentFeedback.push(JSON.parse(init.body)); return { ok: true, text: async () => JSON.stringify({ id: "abcdef123456", status: "queued" }) }; }
  if (String(url).endsWith("/feedback/abcdef123456")) return { ok: true, text: async () => JSON.stringify({ status: "received" }) };
  const data = ${JSON.stringify(data)};
  return { ok: true, text: async () => JSON.stringify(String(url).endsWith('/state') ? { proposalId: 'test' } : data) };
};`;
  const check = `(async () => {
    const wait = async (ok, message) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); if (!ok()) throw Error(message); };
    const side = () => document.querySelector('body > div:not(#kumu-root) > aside');
    const cards = () => Array.from(side().querySelectorAll('button[aria-pressed]'));
    const current = () => Array.from(document.querySelectorAll('nav button')).findIndex(b => b.getAttribute('aria-current') === 'true');
    const key = (value, extra = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...extra }));
    if (document.getElementById('kumu-root').style.display !== 'none') throw Error('編集画面でビューアーが見えている');
    await wait(() => document.querySelectorAll('nav button').length === 2 && document.querySelector('nav svg'), 'ページの一覧が出ない');
    await wait(() => side() && cards().length === 2, '開いていた案が戻らない');
    if (cards()[0].getAttribute('aria-pressed') !== 'true') throw Error('戻した案が元の状態から始まらない');
    // 選択中の金の枠とは別に、Tab で移った先のフォーカスも見える
    const visibleFocus = b => {
      b.focus();
      const css = getComputedStyle(b);
      return document.activeElement === b && css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0;
    };
    if (!visibleFocus(document.querySelectorAll('nav button')[1]) || current() !== 0) throw Error('未選択のページのフォーカスが見えない');
    if (!visibleFocus(cards()[1]) || cards()[0].getAttribute('aria-pressed') !== 'true') throw Error('未選択の案のフォーカスが見えない');
    cards()[0].focus();
    if (!window.fontLoads.some(f => /"Noto Sans JP"\|字$/.test(f))) throw Error('案の字の書体をそろえない: ' + window.fontLoads);
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'second' }) });
    await wait(() => cards()[1]?.getAttribute('aria-pressed') === 'true', 'Agent の提案が最初の案から始まらない');
    key('0');
    if (cards()[0].getAttribute('aria-pressed') !== 'true') throw Error('数字のキーで案が替わらない');
    key(']');
    if (cards()[1].getAttribute('aria-pressed') !== 'true' || !document.body.textContent.includes('案 1「次」を表示中')) throw Error('[ ] で案が替わらない');
    const draft = side().querySelector('textarea[aria-label="Agent への指示"]');
    draft.value = '提案 A への下書き';
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'second' }) });
    await wait(() => cards().length === 2, '同じ提案を再表示できない');
    if (draft.value !== '提案 A への下書き') throw Error('同じ提案の再表示で下書きが消えた');
    const annotate = Array.from(side().querySelectorAll('button')).find(b => b.textContent === 'コメント・手書き');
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
    key('0'); key('ArrowDown');
    if (cards()[1].getAttribute('aria-pressed') !== 'true' || current() !== 0) throw Error('注釈中に背後の編集画面が動いた');
    const baseFetch = window.fetch;
    const response = value => ({ ok: true, text: async () => JSON.stringify(value) });
    const proposal = id => ({ ...${JSON.stringify(data)}, proposalId: id, title: id });
    window.fetch = (url, init) => String(url).includes('/replacement?') ? Promise.resolve(response(proposal('replacement'))) : baseFetch(url, init);
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'replacement' }) });
    await wait(() => side().textContent.includes('replacement'), '新しい提案が届かない');
    if (draft.value !== '') throw Error('別の提案に下書きを引き継いだ');
    const submit = Array.from(document.querySelectorAll('[role=dialog] button')).find(b => b.textContent === 'Agent に送信');
    submit.click();
    if (window.sentFeedback.length || !document.body.textContent.includes('コメント 1 に指示を入力するか')) throw Error('空欄を飛ばしてピン番号が変わった');
    const firstComment = document.querySelector('textarea[aria-label="コメント 1"]');
    firstComment.value = '見出しを強調'; firstComment.dispatchEvent(new Event('input'));
    submit.click();
    await wait(() => !document.querySelector('[role=dialog]'), '送信後に注釈画面が閉じない');
    const sent = window.sentFeedback[0];
    if (sent?.variantId !== 'next' || sent.proposalId !== 'test' || sent.comments[0]?.text !== '見出しを強調' || sent.comments[1]?.text !== 'カードを強調' || sent.strokes.length !== 1) throw Error('表示中の案と注釈が届かない');
    await wait(() => document.body.textContent.includes('Agent が受信しました'), '受信状態が反映されない');
    const note = side().querySelector('textarea[aria-label="Agent への指示"]');
    note.value = 'Enter で送信';
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait(() => window.sentFeedback.length === 2, 'Enter で指示が届かない');
    if (window.sentFeedback[1].prompt !== 'Enter で送信' || window.sentFeedback[1].proposalId !== 'replacement') throw Error('指示の文か対象が違う');
    draft.value = 'ページ 1 の下書き';
    const adoptOnPage1 = Array.from(side().querySelectorAll('button')).find(b => b.textContent === 'この案を採用');
    const annotateOnPage1 = Array.from(side().querySelectorAll('button')).find(b => b.textContent === 'コメント・手書き');
    const sendOnPage1 = side().querySelector('button[aria-label="Agent に送信"]');
    document.querySelectorAll('nav button')[1].click();
    if (current() !== 1 || cards().length || !side().textContent.includes('ページ 2 / 2') || side().textContent.includes('この案を採用') || side().querySelector('textarea')) throw Error('ページ移動後も別のページの操作欄が残った');
    adoptOnPage1.click(); annotateOnPage1.click(); sendOnPage1.click(); key('1');
    if (window.appliedVariants.length || window.sentFeedback.length !== 2 || document.querySelector('[role=dialog]') || current() !== 1) throw Error('表示していないページの操作が有効になった');
    document.querySelectorAll('nav button')[0].focus();
    document.querySelectorAll('nav button')[0].click();
    if (cards()[1]?.getAttribute('aria-pressed') !== 'true' || draft.value !== 'ページ 1 の下書き') throw Error('元のページに戻ると案か下書きを失った');
    key('ArrowDown');
    if (document.activeElement !== document.querySelectorAll('nav button')[1]) throw Error('キーでページを移っても一覧のフォーカスが前のページに残った');
    if (cards().length || side().querySelector('textarea')) throw Error('キーでのページ移動後も操作欄が残った');
    if (current() !== 1 || location.hash !== '#p2') throw Error('↓ で次のページへ進まない');
    key('Escape');
    if (cards().length || !side().textContent.includes('ページ 2 / 2') || draft.value !== '') throw Error('Esc で選択と下書きが閉じない');
    const viewer = document.getElementById('kumu-root');
    let fullscreenRequests = 0;
    viewer.requestFullscreen = async () => { fullscreenRequests++; };
    key('Enter', { ctrlKey: true });
    if (viewer.style.display !== 'flex') throw Error('スライドショーが始まらない');
    if (fullscreenRequests) throw Error('既定のスライドショーが全画面になった');
    key('ArrowUp');
    if (current() !== 1) throw Error('スライドショー中のキーが編集画面に届いた');
    key('Escape');
    if (viewer.style.display !== 'none' || current() !== 1) throw Error('Esc で編集画面に戻らない');
    document.querySelector('button[aria-label="スライドショーの開始の仕方"]').click();
    Array.from(document.querySelectorAll('[role=menuitem]')).find(b => b.textContent.startsWith('全画面で開始')).click();
    if (viewer.style.display !== 'flex' || fullscreenRequests !== 1 || document.querySelector('[role=menu]').style.display !== 'none') throw Error('メニューから全画面で始まらない');
    key('Escape');
    if (viewer.style.display !== 'none') throw Error('全画面のスライドショーを Esc で閉じない');
    const pause = () => new Promise(r => setTimeout(r, 50));
    let finishSlow;
    window.fetch = (url, init) => {
      if (String(url).includes('/slow?')) return new Promise(resolve => { finishSlow = () => resolve(response(proposal('slow'))); });
      if (String(url).includes('/fast?')) return Promise.resolve(response(proposal('fast')));
      return baseFetch(url, init);
    };
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'slow' }) });
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'fast' }) });
    await wait(() => side().textContent.includes('fast'), '新しい案を開けない');
    finishSlow(); await pause();
    if (!side().textContent.includes('fast')) throw Error('遅い旧提案が新しい案を上書きした');
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'slow' }) });
    key('Escape'); finishSlow(); await pause();
    if (cards().length) throw Error('閉じた提案が応答後に復活した');
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'slow' }) });
    key('Escape'); finishSlow(); await pause();
    if (cards().length) throw Error('未選択から開いた提案を Esc で取り消せない');

    const clickThumbnailLink = svg => {
      const link = document.createElementNS('http://www.w3.org/2000/svg', 'a');
      link.setAttribute('href', '#unexpected-navigation');
      svg.append(link);
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      if (!event.defaultPrevented) throw Error('サムネイル内のリンクで移動を止めない');
    };
    clickThumbnailLink(document.querySelector('nav svg'));
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'fast' }) });
    await wait(() => cards().length === 2, 'サムネイル比較の案を開けない');
    clickThumbnailLink(cards()[1].querySelector('svg'));
    key('Escape');

    const clickLink = () => {
      const svg = document.querySelector('main svg');
      const link = document.createElementNS('http://www.w3.org/2000/svg', 'a');
      link.setAttribute('href', '#unexpected-navigation');
      link.setAttribute('data-kumu-file', '/page.json');
      link.setAttribute('data-kumu-path', '/body/0');
      svg.append(link);
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      if (!event.defaultPrevented) throw Error('編集画面でリンクの通常動作を止めない');
    };
    let finishInspect;
    const writes = [];
    window.fetch = (url, init) => {
      if (String(url).startsWith('/api/live/inspect')) return new Promise(resolve => { finishInspect = () => resolve(response(${JSON.stringify(data)})); });
      if (init?.method === 'POST') writes.push(url);
      return baseFetch(url, init);
    };
    clickLink(); key('Escape'); finishInspect(); await pause();
    if (writes.length || cards().length) throw Error('取り消した inspect が選択を保存した');

    let finishFont;
    window.holdFont = new Promise(resolve => { finishFont = () => resolve([]); });
    const slow = { ...proposal('font-pending') };
    slow.original = { ...slow.original, svg: slow.original.svg.replace('字', '遅') };
    const discarded = [];
    window.fetch = (url, init) => {
      if (String(url) === '/api/live/variants' || String(url).startsWith('/api/live/proposals/font-pending?')) return Promise.resolve(response(slow));
      if (init?.method === 'DELETE') discarded.push(url);
      return baseFetch(url, init);
    };
    clickLink();
    await wait(() => window.fontLoads.some(f => f.includes('遅')), '書体の待機に入らない');
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'font-pending' }) });
    await pause();
    if (discarded.includes('/api/live/proposals/font-pending')) throw Error('同じ提案を再取得すると破棄する');
    key('Escape'); finishFont(); await pause();
    if (cards().length || !discarded.includes('/api/live/proposals/font-pending')) throw Error('閉じた案が書体の読み込み後に復活した');

    let finishVariants, variantCalls = 0;
    const selectionWrites = [];
    window.fetch = (url, init) => {
      if (String(url) === '/api/live/selection') selectionWrites.push(init.method);
      if (String(url) === '/api/live/variants') {
        variantCalls++;
        if (variantCalls === 1) return new Promise(resolve => { finishVariants = () => resolve(response(proposal('cancelled'))); });
        return Promise.resolve(response(proposal('latest-target')));
      }
      return baseFetch(url, init);
    };
    clickLink(); await wait(() => finishVariants, '案の作成が始まらない');
    key('Escape'); clickLink(); await pause();
    if (variantCalls !== 1) throw Error('選択の変更を並列で保存した');
    finishVariants();
    await wait(() => side().textContent.includes('latest-target'), '後の選択が表示されない');
    if (selectionWrites.join(',') !== 'POST,DELETE,POST') throw Error('選択の保存順が逆転した: ' + selectionWrites);

    // inspect 前の名前と、inspect 後のパンくずも表示中のページだけに出す
    key('Escape'); await pause();
    let finishLoadingInspect, finishLoadingVariants;
    let loadingInspectCalls = 0;
    const loadingInfo = { ...${JSON.stringify(data)}, target: 'loading-page1#/body/0', pointer: '/body/0', ancestors: [{ pointer: '', label: 'ページ全体' }, { pointer: '/body/0', label: '読み込み中の行' }] };
    window.fetch = (url, init) => {
      if (String(url).startsWith('/api/live/inspect') && new URL(String(url), location.href).searchParams.get('pointer')) {
        loadingInspectCalls++;
        return new Promise(resolve => { finishLoadingInspect = () => resolve(response(loadingInfo)); });
      }
      if (String(url) === '/api/live/variants') return new Promise(resolve => { finishLoadingVariants = () => resolve(response(proposal('loaded-page1'))); });
      return baseFetch(url, init);
    };
    clickLink();
    if (!side().querySelector('[role=status]')) throw Error('inspect 前に読み込み状態が出ない');
    key('ArrowDown');
    if (!side().textContent.includes('ページ 2 / 2') || side().querySelector('[role=status]')) throw Error('inspect 前の選択が別のページに出た');
    key('ArrowUp');
    if (!side().querySelector('[role=status]')) throw Error('元のページで inspect 待ちの選択が戻らない');
    finishLoadingInspect();
    await wait(() => finishLoadingVariants, '案の読み込みが始まらない');
    const oldBreadcrumb = Array.from(side().querySelectorAll('button')).find(b => b.textContent === '読み込み中の行');
    if (!oldBreadcrumb || !side().textContent.includes('loading-page1')) throw Error('同じページの読み込み中に名前とパンくずが消えた');
    key('ArrowDown');
    if (!side().textContent.includes('ページ 2 / 2') || side().textContent.includes('loading-page1') || side().querySelector('[role=status]')) throw Error('案の読み込み中に別ページの操作欄が残った');
    oldBreadcrumb.click(); await pause();
    if (loadingInspectCalls !== 1 || current() !== 1) throw Error('別ページの古いパンくずから選択を始めた');
    key('ArrowUp');
    if (!side().textContent.includes('読み込み中の行') || !side().querySelector('[role=status]')) throw Error('戻ったページで読み込み中のパンくずが復元されない');
    finishLoadingVariants();
    await wait(() => cards().length === 2, '同じページの案が表示されない');

    // グラフの棒のようなデータの行は、いちばん近い要素に上げる。図形のないすき間は、その点を含むいちばん小さい要素を選ぶ
    key('Escape');
    const picked = [];
    window.fetch = (url, init) => {
      const u = new URL(String(url), location.href);
      if (u.pathname === '/api/live/inspect' && u.searchParams.get('pointer')) picked.push(u.searchParams.get('pointer'));
      return baseFetch(url, init);
    };
    const NS = 'http://www.w3.org/2000/svg', row = document.createElementNS(NS, 'g'), bar = document.createElementNS(NS, 'rect');
    row.setAttribute('data-kumu-path', '/body/0/items/0/rows/0');
    row.append(bar);
    document.querySelector('main svg').append(row);
    bar.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(() => picked.includes('/body/0/items/0'), 'データの行を指しても要素に上がらない: ' + picked);
    key('Escape'); await pause();
    const svg = document.querySelector('main svg');
    const rectOf = p => {
      const rs = Array.from(svg.querySelectorAll('[data-kumu-path]')).filter(n => n.getAttribute('data-kumu-path') === p || n.getAttribute('data-kumu-path').startsWith(p + '/')).map(n => n.getBoundingClientRect()).filter(r => r.width || r.height);
      return { left: Math.min(...rs.map(r => r.left)), right: Math.max(...rs.map(r => r.right)), top: Math.min(...rs.map(r => r.top)), bottom: Math.max(...rs.map(r => r.bottom)) };
    };
    const first = rectOf('/body/0/items/0'), second = rectOf('/body/0/items/1');
    const gx = (first.right + second.left) / 2, gy = (first.top + first.bottom) / 2;
    document.elementFromPoint(gx, gy).dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: gx, clientY: gy }));
    await wait(() => picked.includes('/body/0'), 'すき間でそこを含む要素を選ばない: ' + picked);

    // 一覧がまだない単体要素でも、データの行を保存せずルートの type にそろえる
    key('Escape'); await pause();
    const chartInspects = [], chartWrites = [];
    const chart = { ...proposal('chart'), file: '/chart.json', elements: [''], pointer: '', element: { type: 'bars' } };
    window.fetch = (url, init) => {
      const u = new URL(String(url), location.href);
      if (u.pathname === '/api/live/inspect' && u.searchParams.get('file') === '/chart.json') {
        chartInspects.push(u.searchParams.get('pointer'));
        return Promise.resolve(response({ ...chart, pointer: u.searchParams.get('pointer') }));
      }
      if (u.pathname === '/api/live/selection' && init.method === 'POST') chartWrites.push(JSON.parse(init.body));
      if (u.pathname === '/api/live/variants') return Promise.resolve(response(chart));
      return baseFetch(url, init);
    };
    const clickChartData = (file = '/chart.json') => {
      const bar = document.createElementNS(NS, 'rect');
      bar.setAttribute('data-kumu-file', file);
      bar.setAttribute('data-kumu-path', '/items/0');
      document.querySelector('main svg').append(bar);
      bar.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    clickChartData();
    await wait(() => chartWrites.length === 1 && cards().length === 2, '一覧取得前の選択が終わらない');
    if (chartInspects.join(',') !== '/items/0,' || chartWrites[0].pointer !== '') throw Error('一覧取得前にデータの行を選択した: ' + JSON.stringify({ chartInspects, chartWrites }));
    key('Escape'); await pause();
    chartInspects.length = 0;
    clickChartData();
    await wait(() => chartWrites.length === 2 && cards().length === 2, '単体要素を再選択できない');
    if (chartInspects.length !== 1 || chartInspects[0] !== '' || chartWrites[1].pointer !== '') throw Error('単体要素のルートに上がらない');

    key('Escape'); await pause();
    let finishNormalize;
    const chartFetch = window.fetch;
    window.fetch = (url, init) => {
      const u = new URL(String(url), location.href);
      if (u.pathname === '/api/live/inspect' && u.searchParams.get('file') === '/cancel-chart.json') {
        const info = { ...chart, file: '/cancel-chart.json', pointer: u.searchParams.get('pointer') };
        return info.pointer ? Promise.resolve(response(info)) : new Promise(resolve => { finishNormalize = () => resolve(response(info)); });
      }
      return chartFetch(url, init);
    };
    clickChartData('/cancel-chart.json');
    await wait(() => finishNormalize, 'ルートへの正規化を待たない');
    key('Escape'); finishNormalize(); await pause();
    if (chartWrites.length !== 2 || cards().length) throw Error('正規化中に閉じた選択を保存した');

    // 応答を待っている提案の ID も閉じる時点で破棄し、再読み込みの復元対象に残さない
    key('Escape'); await pause();
    let finishDetail, finishProposalInspect, serverActive = 'detail-cancel';
    const cancelledIds = [];
    window.fetch = (url, init) => {
      const u = new URL(String(url), location.href);
      if (u.pathname.startsWith('/api/live/proposals/') && init?.method === 'DELETE') {
        const id = u.pathname.split('/').pop();
        cancelledIds.push(id);
        if (serverActive === id) serverActive = undefined;
        return Promise.resolve(response({}));
      }
      if (u.pathname === '/api/live/state') return Promise.resolve(response({ proposalId: serverActive }));
      if (u.pathname === '/api/live/proposals/detail-cancel') return new Promise(resolve => { finishDetail = () => resolve(response(proposal('detail-cancel'))); });
      if (u.pathname === '/api/live/proposals/inspect-cancel') return Promise.resolve(response(proposal('inspect-cancel')));
      if (u.pathname === '/api/live/inspect') return new Promise(resolve => { finishProposalInspect = () => resolve(response(${JSON.stringify(data)})); });
      return baseFetch(url, init);
    };
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'detail-cancel' }) });
    key('Escape');
    await wait(() => cancelledIds.includes('detail-cancel'), '詳細取得中の提案を破棄しない');
    finishDetail(); await pause();
    if ((await (await window.fetch('/api/live/state')).text()).includes('detail-cancel') || cards().length) throw Error('閉じた提案が復元対象に残った');
    serverActive = 'inspect-cancel';
    window.liveEvents.proposal({ data: JSON.stringify({ id: 'inspect-cancel' }) });
    await wait(() => finishProposalInspect, '提案の inspect 待ちにならない');
    key('Escape');
    await wait(() => cancelledIds.includes('inspect-cancel'), 'inspect 中の提案を破棄しない');
    finishProposalInspect(); await pause();
    if (serverActive || cards().length) throw Error('inspect 中に閉じた提案が復活した');
    return 'pass';
  })().then(value => document.getElementById('result').textContent = value, error => document.getElementById('result').textContent = String(error));`;
  const html = join(dir, "live.html");
  writeFileSync(html, page.replace("</body>", () => `<pre id="result"></pre><script>${setup}</script><script>${LIVE_JS}</script><script>${check}</script></body>`));
  const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
    "--virtual-time-budget=10000", "--dump-dom", pathToFileURL(html).href], { timeout: 60_000, maxBuffer: 32 << 20 });
  expect(/<pre id="result">([^]*?)<\/pre>/.exec(stdout)?.[1] ?? stdout.slice(-2000)).toBe("pass");
}), 120_000);
