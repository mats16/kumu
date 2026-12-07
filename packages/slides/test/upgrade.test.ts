import { expect, test } from "bun:test";
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeck } from "../src/engine.ts";
import { main } from "../src/cli.ts";
import { compile } from "../src/compile.ts";
import { upgradeRaw } from "../src/upgrade.ts";

const opts = { copyright: "", run: "r0" };

test("raw の塗りを昇格すると既定の枠線が消えるカードを書き換えない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-upgrade-")), file = join(dir, "page.json");
  for (const card of [
    { text: "本文" }, { num: 1, text: "印つき" }, { items: [{ title: "項目", text: "説明" }], itemPitch: 0.5 },
  ]) {
    const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "カード", body: [
      { type: "card", ...card, raw: { fill: "PANEL" } },
    ] });
    writeFileSync(file, source);
    const before = await loadDeck(file, opts);
    await expect(upgradeRaw([file], opts, () => {})).rejects.toThrow("組む要求が変わる");
    expect(readFileSync(file, "utf8")).toBe(source);
    expect((await loadDeck(file, opts)).requests).toEqual(before.requests);
  }
});

test("途中のファイルで描画が変わると、先の安全な候補も保存しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-batch-"));
  const safe = join(dir, "safe.json"), unsafe = join(dir, "unsafe.json");
  const page = (raw: unknown) => JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "カード", body: [
    { type: "card", text: "本文", raw },
  ] });
  const a = page({ fill: "PANEL", line: "RULE" }), b = page({ fill: "PANEL" });
  writeFileSync(safe, a);
  writeFileSync(unsafe, b);
  const said: string[] = [];
  await expect(upgradeRaw([safe, unsafe], opts, (s) => said.push(s))).rejects.toThrow("組む要求が変わる");
  expect(readFileSync(safe, "utf8")).toBe(a);
  expect(readFileSync(unsafe, "utf8")).toBe(b);
  expect(said).toEqual([]);
});

test("相対参照したページと画像を同じ場所で読み、安全な昇格だけ保存する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-refs-"));
  const deck = join(dir, "deck.json"), page = join(dir, "page.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "検証", theme: "white", pages: ["page.json"] }));
  const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "カード", body: [
    { type: "card", text: "本文", raw: { fill: "PANEL", line: "RULE" } },
  ] });
  writeFileSync(page, source);
  copyFileSync(join(import.meta.dir, "../../../fixtures/assets/gcp/bigquery.png"), join(dir, "logo.png"));
  const value = JSON.parse(source);
  value.body.push({ type: "image", src: "logo.png", w: 1, h: 1 });
  writeFileSync(page, JSON.stringify(value));
  const before = await loadDeck(deck, opts), said: string[] = [];
  expect(await upgradeRaw([deck, page], { ...opts, theme: "white" }, (s) => said.push(s))).toBe(2);
  expect((await loadDeck(deck, opts)).requests).toEqual(before.requests);
  expect(JSON.parse(readFileSync(page, "utf8")).body[0]).toEqual({ type: "card", text: "本文", backgroundColor: "PANEL", borderColor: "RULE" });
  expect(said).toEqual([`${deck}: 0 個を形のキーに書き換えた`, `${page}: 2 個を形のキーに書き換えた`]);
});

test("upgrade CLI でも描画が変わる原稿を保存しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-cli-")), file = join(dir, "page.json");
  const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "カード", body: [
    { type: "card", text: "本文", raw: { fill: "PANEL" } },
  ] });
  writeFileSync(file, source);
  await expect(main(["upgrade", file])).rejects.toThrow("組む要求が変わる");
  expect(readFileSync(file, "utf8")).toBe(source);
});

test("デッキ内のページへのリンクがある候補は、デッキ全体で確かめる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-links-"));
  const deck = join(dir, "deck.json"), p1 = join(dir, "p1.json"), p2 = join(dir, "p2.json");
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "リンク", pages: ["p1.json", "p2.json"] }));
  writeFileSync(p2, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "次", body: [] }));
  for (const line of [true, false]) {
    const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "最初", body: [
      { type: "card", text: "[次へ](#p2)", raw: { fill: "PANEL", ...(line ? { line: "RULE" } : {}) } },
    ] });
    writeFileSync(p1, source);
    const before = await loadDeck(deck, opts);
    const upgrade = upgradeRaw([p1, p2, deck], opts, () => {});
    if (line) expect(await upgrade).toBe(2);
    else {
      await expect(upgrade).rejects.toThrow("組む要求が変わる");
      expect(readFileSync(p1, "utf8")).toBe(source);
    }
    expect((await loadDeck(deck, opts)).requests).toEqual(before.requests);
  }
});

test("入れ子のデッキも外側のデッキで確かめ、指定順には依存しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-nested-"));
  const root = join(dir, "root.json"), sub = join(dir, "sub.json"), p1 = join(dir, "p1.json"), p2 = join(dir, "p2.json");
  const deck = (pages: string[]) => JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "入れ子", pages });
  writeFileSync(root, deck(["sub.json", "p2.json"]));
  writeFileSync(sub, deck(["p1.json"]));
  writeFileSync(p2, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "次", body: [] }));
  for (const paths of [[root, sub, p1, p2], [p1, sub, p2, root]]) {
    writeFileSync(p1, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "最初", body: [
      { type: "card", text: "[次へ](#p2)", raw: { fill: "PANEL", line: "RULE" } },
    ] }));
    const before = await loadDeck(root, opts);
    expect(await upgradeRaw(paths, opts, () => {})).toBe(2);
    expect((await loadDeck(root, opts)).requests).toEqual(before.requests);
  }
});

test("リンクの後の .. で参照先が変わるパスは、別のファイルを保存せず拒否する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-path-"));
  mkdirSync(join(dir, "a"));
  mkdirSync(join(dir, "b", "sub"), { recursive: true });
  symlinkSync(join(dir, "b", "sub"), join(dir, "a", "link"), "dir");
  const a = join(dir, "a", "page.json"), b = join(dir, "b", "page.json");
  const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "カード", body: [
    { type: "card", text: "本文", raw: { fill: "PANEL", line: "RULE" } },
  ] });
  writeFileSync(a, source);
  writeFileSync(b, source);
  await expect(upgradeRaw([join(dir, "a", "link") + "/../page.json"], opts, () => {})).rejects.toThrow("参照先が変わる");
  expect(readFileSync(a, "utf8")).toBe(source);
  expect(readFileSync(b, "utf8")).toBe(source);
});

test("同じ実ファイルへの別名参照でも、デッキ内で描画が変わる昇格を保存しない", async () => {
  for (const kind of ["symlink", "directory", "hardlink"]) {
    const dir = mkdtempSync(join(tmpdir(), "kumu-raw-alias-"));
    mkdirSync(join(dir, "real"));
    const deck = join(dir, "deck.json"), page = join(dir, "real", "page.json"), theme = join(dir, "narrow.json");
    const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "別名", body: [
      { type: "text", text: "w".repeat(16), raw: { bold: true } },
      { type: "text", text: "次の行" },
    ] });
    writeFileSync(page, source);
    const alias = kind === "directory" ? "alias/page.json" : "alias.json";
    if (kind === "directory") symlinkSync(join(dir, "real"), join(dir, "alias"), "dir");
    else if (kind === "hardlink") linkSync(page, join(dir, alias));
    else symlinkSync(page, join(dir, alias));
    writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "別名", theme: "narrow", pages: [alias] }));
    writeFileSync(theme, JSON.stringify({ apiVersion: "slides/v1", kind: "theme", pageLayouts: { page: { body: { w: 2 } } } }));
    const o = { ...opts, themeFiles: [theme] };
    const before = await loadDeck(deck, o);
    await expect(upgradeRaw([deck, page], o, () => {})).rejects.toThrow("組む要求が変わる");
    expect(readFileSync(page, "utf8")).toBe(source);
    expect((await loadDeck(deck, o)).requests).toEqual(before.requests);
  }
});

test("別名の相対参照を保ち、同じデッキの別文脈を両方検証して実体は一度だけ昇格する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-alias-context-"));
  for (const name of ["real", "a", "b"]) mkdirSync(join(dir, name));
  const page = join(dir, "real", "page.json"), deck = join(dir, "real", "deck.json");
  writeFileSync(page, JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "別名", body: [
    { type: "card", text: "[次へ](#end)", raw: { fill: "PANEL", line: "RULE" } },
    { type: "image", src: "logo.png", w: 1, h: 1 },
  ] }));
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "文脈", pages: ["alias.json", "end.json"] }));
  const roots: string[] = [], aliases: string[] = [];
  for (const name of ["a", "b"]) {
    roots.push(join(dir, name, "deck.json"));
    aliases.push(join(dir, name, "alias.json"));
    symlinkSync(deck, roots.at(-1)!);
    symlinkSync(page, aliases.at(-1)!);
    writeFileSync(join(dir, name, "end.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "次", body: [] }));
    copyFileSync(join(import.meta.dir, "../../../fixtures/assets/gcp/bigquery.png"), join(dir, name, "logo.png"));
  }
  const before = await Promise.all(roots.map((root) => loadDeck(root, opts)));
  expect(await upgradeRaw([...roots, page, ...aliases], opts, () => {})).toBe(2);
  for (const [i, root] of roots.entries()) {
    const after = await loadDeck(root, opts);
    expect(after.requests).toEqual(before[i]!.requests);
    expect(after.deck.images).toEqual(before[i]!.deck.images);
  }
  expect(JSON.parse(readFileSync(page, "utf8")).body[0].raw).toBeUndefined();
});

test("仮想ファイルで置き換えた別名の内容は、ディスク側の昇格に巻き込まない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-virtual-alias-"));
  const deck = join(dir, "deck.json"), page = join(dir, "page.json"), alias = join(dir, "alias.json");
  const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "元", body: [
    { type: "text", text: "w".repeat(16), raw: { bold: true } },
  ] });
  writeFileSync(page, source);
  symlinkSync(page, alias);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "仮想", pages: ["alias.json"] }));
  const virtual = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "仮想", body: [{ type: "text", text: "独立した内容" }] });
  const o = { ...opts, files: { [alias]: virtual } };
  const before = await loadDeck(deck, o);
  expect(await upgradeRaw([deck, page], o, () => {})).toBe(1);
  expect((await loadDeck(deck, o)).requests).toEqual(before.requests);
  expect(o.files[alias]).toBe(virtual);
});

test("検証中に別名が同じ内容の別ファイルへ変わったら保存しない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-raw-retarget-"));
  const deck = join(dir, "deck.json"), page = join(dir, "page.json"), alias = join(dir, "alias.json");
  const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "別名", body: [
    { type: "card", text: "本文", raw: { fill: "PANEL", line: "RULE" } },
  ] });
  writeFileSync(page, source);
  symlinkSync(page, alias);
  writeFileSync(deck, JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "別名", pages: ["alias.json"] }));
  let reads = 0;
  const o = { ...opts, get theme() {
    if (++reads === 2) {
      unlinkSync(alias);
      writeFileSync(alias, source);
    }
    return "navy";
  } };
  await expect(upgradeRaw([deck, page], o, () => {})).rejects.toThrow("参照先が変わった");
  expect(readFileSync(page, "utf8")).toBe(source);
  expect(readFileSync(alias, "utf8")).toBe(source);
});

test("参照の走査を待つ間に書き込み用の別名が変わっても、入力時の実体を基準に止める", async () => {
  for (const sameContent of [false, true]) {
    const dir = mkdtempSync(join(tmpdir(), "kumu-raw-queued-retarget-"));
    const original = join(dir, "original.json"), replacement = join(dir, "replacement.json"), alias = join(dir, "alias.json");
    const source = JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "元", body: [
      { type: "card", text: "本文", raw: { fill: "PANEL", line: "RULE" } },
    ] });
    const other = sameContent ? source : JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "別の原稿", body: [] });
    writeFileSync(original, source);
    writeFileSync(replacement, other);
    symlinkSync(original, alias);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const busy = compile(async () => { await gate; });
    const upgrade = upgradeRaw([alias, original], opts, () => {});
    try {
      unlinkSync(alias);
      symlinkSync(replacement, alias);
    } finally { release(); }
    await busy;
    await expect(upgrade).rejects.toThrow("参照先が変わった");
    expect(readFileSync(original, "utf8")).toBe(source);
    expect(readFileSync(replacement, "utf8")).toBe(other);
  }
});
