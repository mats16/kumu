// 利用者向けのスキル（skills/kumu-slides）の見本とリファレンスが、今の JSON の書き方からずれていないかを見る。
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { lint } from "../src/lint.ts";
import { specSchema } from "@kumu/slides-core/spec/schema";

const SKILL = join(import.meta.dir, "../../../skills/kumu-slides-composers");
const GALLERY = join(SKILL, "examples/gallery");
const REF = readFileSync(join(SKILL, "references/components.md"), "utf8");
const OPTS = { copyright: "© Example", company: "Example" };
const COMMON = new Set(["$schema", "apiVersion", "kind", "type", "id", "w", "h", "x", "y", "raw"]);

const errors = async (deck: string) => {
  const l = await loadDeck(deck, OPTS);
  return (await lint(presentationOf(l), { copyright: OPTS.copyright, warnings: l.deck.warningSources })).filter((d) => d.severity === "error");
};

test("リファレンスは、どのページの型と部品にも節があり、そのキーを全部挙げる", () => {
  const defs = (specSchema() as { $defs: Record<string, { properties: Record<string, unknown> }> }).$defs;
  const types = Object.keys(defs).filter((k) => /^(el|page)_/u.test(k));
  expect(types.length).toBeGreaterThan(20);
  for (const k of types) {
    const t = k.replace(/^(el|page)_/u, "");
    const section = REF.split(`\n### \`${t}\`\n`)[1]?.split("\n### ")[0];
    expect(section, t).toBeDefined();
    const missing = Object.keys(defs[k]!.properties).filter((key) => !COMMON.has(key) && !section!.includes(`\`${key}\``));
    expect(missing, t).toEqual([]);
  }
});

test("見本のデッキは lint の error なしに組め、どのページにも画像がある", async () => {
  expect(await errors(join(GALLERY, "deck.json"))).toEqual([]);
  const pages: string[] = JSON.parse(readFileSync(join(GALLERY, "deck.json"), "utf8")).pages;
  expect(readdirSync(join(GALLERY, "previews")).sort()).toEqual(pages.map((p) => `${basename(p, ".json")}.webp`).sort());
  const examples = readFileSync(join(SKILL, "../kumu-slides/references/reading-examples.md"), "utf8");
  for (const [, path] of (REF + examples).matchAll(/\]\(\.\.\/examples\/gallery\/([^)]+)\)/gu)) expect(existsSync(join(GALLERY, path!)), path).toBe(true);
});

test("リファレンスの JSON の例は、そのまま組める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-skill-"));
  try {
    const pages: string[] = [];
    const page = (o: object) => {
      const f = `p${pages.length + 1}.json`;
      writeFileSync(join(dir, f), JSON.stringify("apiVersion" in o ? o : { apiVersion: "slides/v1", kind: "page", title: "例", ...o }));
      pages.push(f);
    };
    // 例が指す画像と id は、ここで置く
    writeFileSync(join(dir, "photo.png"), readFileSync(join(GALLERY, "assets/logo.png")));
    mkdirSync(join(dir, "examples"));
    writeFileSync(join(dir, "examples", "composer.ts"), Array.from({ length: 20 }, (_, i) => `// ${i + 1}`).join("\n"));
    for (const [, block] of REF.matchAll(/```json\n([^]*?)```/gu)) {
      const src = block!.replaceAll(/assets\/\w+\.png/gu, "photo.png");
      // 1 つのブロックに例を並べるときは、どの例も行の頭の { から書く（続きの行は字下げする）
      for (const o of src.trim().split(/\n(?=\{)/u).map((s): Record<string, any> => JSON.parse(s))) {
        if (o.kind === "element") continue;
        if (o.type === "spotlight") { // 元のページは、focus の id の部品だけを置いて作る
          page({ body: o.focus.map((id: string) => ({ type: "tag", id, text: id })) });
          page({ ...o, base: pages.at(-1) });
        } else if (o.apiVersion) page(o);
        else if (!o.type) page(o);
        else if (o.type === "arrow") {
          const ids = [o.from, o.to].map((s: string) => s.split(".")[0]!);
          page({ body: [{ type: "frame", h: 3, items: [...ids.map((id, i) => ({ type: "tag", id, text: id, x: i * 4, y: 1, w: 2, h: 0.6 })), o] }] });
        } else page({ body: [o] });
      }
    }
    writeFileSync(join(dir, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "例", pages }));
    expect(pages.length).toBeGreaterThan(20);
    expect(await errors(join(dir, "deck.json"))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("composer のスキルの見本は、composer を付けて lint の error なしに組め、足した部品をどれも使う", async () => {
  const src = join(import.meta.dir, "../../../skills/kumu-slides-composers/examples/acme");
  const dir = mkdtempSync(join(tmpdir(), "od-skill-composer-"));
  try {
    for (const f of readdirSync(src)) writeFileSync(join(dir, f), readFileSync(join(src, f)));
    // 利用者のフォルダでは入れた @mats16/kumu を読む。ここではリポジトリの入口を読む
    writeFileSync(join(dir, "composer.ts"), readFileSync(join(src, "composer.ts"), "utf8").replace('"@mats16/kumu/compile"', JSON.stringify(join(import.meta.dir, "../../slides-core/src/compile-deck.ts"))));
    const composer = (await import(join(dir, "composer.ts"))).default;
    const l = await loadDeck(join(dir, "deck.json"), { ...OPTS, composer });
    const ds = await lint(presentationOf(l), { copyright: OPTS.copyright, warnings: l.deck.warningSources });
    // warn も出さない（表紙を置き、quiet で止めた決まりのほかは当てはまらない）。見本のページは部品を 1 つずつ見せるので、本文の下の空きは見ない
    expect(ds.filter((d) => d.rule !== "layout/bottom-gap")).toEqual([]);
    const defaults = l.deck.resolved[2]!;
    expect(defaults.kicker).toEqual({ text: "既定値", num: "01", placement: "corner" });
    expect(defaults.band).toEqual({ text: "形は sharp、本文の大きさは acme の既定値を使う", shape: "rectangle" });
    expect(defaults.els.filter((e) => e.call === "card").map((e) => [e.size, e.corner])).toEqual([[16, "square"], [12, "round"]]);
    expect(l.deck.resolved[3]!.kicker).toEqual({ text: "ページの指定が勝つ", placement: "title" });
    expect(l.deck.resolved[4]!.kicker).toEqual({ text: "共通の組み方", num: "01", placement: "corner" });
    for (const kicker of ["", " \t\n", "　", { num: "09", placement: "corner" }, { placement: "corner" }, "明示した文字", { text: "見出し上", placement: "title" }]) {
      const page = { apiVersion: "slides/v1", kind: "page", title: "明示値", kicker };
      for (const input of [page, [{ apiVersion: "slides/v1", kind: "page", type: "divider", num: "02", title: "章の題" }, page]]) {
        const parent = await loadDeck(input, { ...OPTS, composer: "sharp" });
        const child = await loadDeck(input, { ...OPTS, composer });
        expect(child.deck.resolved.at(-1)!.kicker, JSON.stringify(kicker)).toEqual(parent.deck.resolved.at(-1)!.kicker);
      }
    }
    const beforeChapter = await loadDeck({ title: "章の前" }, { ...OPTS, composer });
    expect(beforeChapter.deck.resolved[0]!.kicker).toEqual({ text: "概要", num: "00", placement: "corner" });
    const used = readdirSync(dir).filter((f) => /^\d+-.*\.json$/u.test(f)).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    for (const t of Object.keys(composer.components)) expect(used, t).toContain(`"type": "${t}"`);
    const skill = readFileSync(join(src, "../../SKILL.md"), "utf8");
    for (const [, path] of skill.matchAll(/\]\(((?:examples|references)\/[^)]+)\)/gu)) expect(existsSync(join(src, "../..", path!)), path).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
