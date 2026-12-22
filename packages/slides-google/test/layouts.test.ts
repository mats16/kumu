import { cssFixture, readCss } from "../../../tools/css-fixture.ts";
// 名前つきの版面（pageLayouts）・全体のフッター（footer）・画像の fit・ページの背景（docs/slides-layouts.md）。Google は呼ばない。
import { afterAll, describe, expect, test } from "bun:test";
import { nodeFs } from "@kumu/core/fs-node";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { EMU, INSET } from "@kumu/slides-core/layout/constants";
import { fitImage as fitPng } from "../src/fit-png.ts";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { indexPageRequests } from "../src/presentation/page-identity.ts";
import { layoutDefs } from "@kumu/elements/layouts";
import { lint } from "../src/lint.ts";
import { bandH } from "@kumu/slides-core/measure";
import { imageRatio } from "@kumu/slides-core/spec/element-layout";
import { fromGooglePresentation } from "../src/presentation/decode.ts";
import { renderScenePageToSvg } from "@kumu/render/page-svg";
import { type Dict } from "@kumu/elements/theme";
import { themeFrom, themePages } from "@kumu/slides-core/theme";
import { numberReqs } from "@kumu/slides-google/presentation/theme";

const dir = mkdtempSync(join(tmpdir(), "kumu-layouts-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const themeFile = (o: Dict, name = `t${++n}`): string => {
  const f = join(dir, `${name}.css`);
  writeFileSync(f, cssFixture({ apiVersion: "slides/v1", kind: "theme", ...o }));
  return f;
};
/** pages を theme（テーマのファイルの中身。null なら組み込みの navy）で組む */
const load = (pages: Dict[], theme: Dict | null = null, o: Dict = {}) => {
  const f = theme ? themeFile(theme) : null;
  return loadDeck(pages, { copyright: "© 2026 Example, Inc. All rights reserved.", company: "Example", run: "r0", ...(f ? { themeName: f.split("/").at(-1)!.slice(0, -4), themeDirs: [dirname(f)] } : {}), ...o });
};
const kinds = (rs: Dict[], k: string) => rs.filter((r) => k in r).map((r) => r[k]);
/** 文字 s を書いた図形の [x, y, w]（in）。 */
const at = (rs: Dict[], s: string): [number, number, number] => {
  const id = (kinds(rs, "insertText").find((v) => v.text === s) ?? kinds(rs, "insertText").find((v) => v.text.startsWith(s)))?.objectId;
  const e = kinds(rs, "createShape").find((v) => v.objectId === id)!.elementProperties;
  return [e.transform.translateX / EMU, e.transform.translateY / EMU, e.size.width.magnitude / EMU];
};
const close = (a: number[], b: number[]) => expect(a.map((v) => Math.round(v * 1000) / 1000)).toEqual(b.map((v) => Math.round(v * 1000) / 1000));
const PAGE = { type: "page", kicker: "キッカー", title: "見出し", lead: "リード", body: [{ type: "text", text: "本文" }], citation: "出典: 例" };

test.each([false, true])("領域内の stack は後から置く領域の完全な ID を優先する: %#", async (authored) => {
  const first = [{ type: "stack", items: [
    { type: "card", id: "db", title: "DB", h: 0.75 },
    { type: "card", id: "api", title: "API", h: 0.75 },
    { type: "arrow", from: "db.top", to: "api" },
  ] }];
  const second = [{ type: "card", id: "db.top", title: "外の DB", h: 0.75 }];
  const theme = { pageLayouts: { page: { areas: {
    first: { x: 1, y: 3, w: 4, h: 2.5, ...(!authored ? { content: first } : {}) },
    second: { x: 7, y: 3, w: 4, h: 2.5, ...(!authored ? { content: second } : {}) },
  } } } };
  const loaded = await load([{ type: "page", title: "領域の ID", ...(authored ? { areas: { first, second } } : {}) }], theme);
  const cards = loaded.deck.resolved[0]!.els.filter((element) => element.call === "card");
  expect(cards).toHaveLength(3);
  expect(cards[1]!.y - cards[0]!.y - cards[0]!.h!).toBeCloseTo(0.24);
});
const COVER = { type: "cover", kicker: "社内", title: "表紙", subtitle: "副題" };
const photo = fitPng(2, 1); // 横長の画像（4096 × 2048）

describe("版面とフッター", () => {
  test("書かなければ組み込みの値。組み込みと同じ値を書いても、要求は同じ", async () => {
    const a = await load([COVER, PAGE, { type: "divider", num: "01", title: "扉" }]);
    const b = await load([COVER, PAGE, { type: "divider", num: "01", title: "扉" }], { footer: { copyright: { x: 0.6, y: 7.08, w: 10.73 } },
      pageLayouts: { page: { title: { x: 0.6, y: 0.4, w: 12.13 }, body: { x: 0.6, y: 1.62, w: 12.13, h: 4.98 }, citation: { y: 6.68 } }, divider: { title: { y: 1.9 } } } });
    expect(b.requests).toEqual(a.requests);
    expect(a.deck.pageLayouts).toEqual(Object.fromEntries(a.deck.slides.map((s, i) => [s, ["cover", "page", "section"][i]])));
  });

  test("テーマで本文のページのタイトル・本文・出典と、全ページの著作権表示を動かす", async () => {
    const l = await load([COVER, PAGE], { footer: { copyright: { x: 1, y: 7.0, w: 9 } }, pageLayouts: { page: { title: { y: 0.3 }, body: { y: 1.4 }, citation: { y: 6.7 } } } });
    const rs = l.requests;
    close(at(rs, "キッカー"), [0.5, 0.3, 12.33]);
    close(at(rs, "見出し"), [0.5, 0.52, 12.33]);
    close(at(rs, "リード"), [0.5, 1.1, 12.33]);
    close(at(rs, "本文"), [0.5, 1.46, 12.33]); // リードがあれば 0.16 in 下げる（文字の枠は文字の上端より INSET 上）
    close(at(rs, "出典: 例"), [0.5, 6.7, 12.33]);
    const foot = kinds(rs, "insertText").filter((v) => v.text.startsWith("© 2026")).map((v) => v.objectId);
    expect(foot.length).toBe(2);
    for (const id of foot) {
      const e = kinds(rs, "createShape").find((v) => v.objectId === id)!.elementProperties;
      close([e.transform.translateX / EMU, e.transform.translateY / EMU, e.size.width.magnitude / EMU], [0.9, 7.0, 9.2]);
    }
  });

  test("止める: 版面の名前・extends・かたまり・領域・パターンの pageLayout", () => {
    const bad = (o: Dict) => () => readCss(themeFile(o), nodeFs());
    expect(bad({ pageLayouts: { Photo: { extends: "page" } } })).toThrow("invalid layout name \"Photo\". Use lowercase letters, digits and hyphens.");
    expect(bad({ pageLayouts: { photo: {} } })).toThrow("photo: missing extends");
    expect(bad({ pageLayouts: { photo: { extends: "image-left" } } })).toThrow("photo.extends: invalid base \"image-left\". Choose one of page, cover, divider.");
    expect(bad({ pageLayouts: { page: { extends: "cover" } } })).toThrow("built-in layout page already belongs to page. Omit extends.");
    expect(bad({ pageLayouts: { page: { title: { x: 12, w: 5 } } } })).toThrow("page.title: extends beyond the page (13.333 × 7.5 in)");
    expect(bad({ pageLayouts: { page: { body: { h: 0 } } } })).toThrow("page.body.h: invalid value 0. Expected a positive number");
    expect(bad({ pageLayouts: { page: { title: { z: 1 } } } })).toThrow("page.title: unknown key z");
    expect(bad({ pageLayouts: { photo: { extends: "page", areas: { title: { x: 0, y: 0, w: 1, h: 1 } } } } })).toThrow("area names cannot match block names (title, body, citation, company, speaker)");
    expect(bad({ pageLayouts: { photo: { extends: "page", areas: { a: { x: 0, y: 0, w: 1 } } } } })).toThrow("photo.areas.a: missing h");
    expect(bad({ pageLayouts: { page: { company: { x: 1, y: 1 } } } })).toThrow("page.company: invalid block for a page layout");
    expect(bad({ pageLayouts: { cover: { body: { y: 1 } } } })).toThrow("cover.body: invalid block for a cover layout");
    expect(bad({ cover: [{ pageLayout: "nothing" }] })).toThrow("cover[0].pageLayout: unknown layout \"nothing\". Available cover layouts: cover");
    expect(bad({ cover: [{ pageLayout: "image-left" }] })).toThrow("cover[0].pageLayout: layout \"image-left\" belongs to page");
    expect(bad({ footer: { number: {} } })).toThrow("footer: unknown key number");
  });

  test("止める: ページの pageLayout と areas。選べる名前を並べる", async () => {
    expect(load([{ ...PAGE, pageLayout: "nothing" }])).rejects.toThrow("spec[0].pageLayout: Unknown layout \"nothing\". Available body page layouts: page, image-left, image-right");
    expect(load([{ ...PAGE, pageLayout: "cover" }])).rejects.toThrow("Layout \"cover\" belongs to cover and cannot be used for a body page");
    expect(load([{ ...PAGE, areas: { image: [] } }])).rejects.toThrow("spec[0].areas.image: layout page has no area named image (this layout has no areas.");
    expect(load([{ ...PAGE, pageLayout: "image-left", areas: { photo: [] } }])).rejects.toThrow("layout image-left has no area named photo (available areas: image)");
  });

  test("部分上書きは継承後の座標と幅・高さでページの境界を確かめる", () => {
    for (const [o, at] of [
      [{ pageLayouts: { page: { title: { x: 1.5 } } } }, "page.title"],
      [{ pageLayouts: { page: { citation: { w: 13 } } } }, "page.citation"],
      [{ pageLayouts: { page: { body: { h: 6 } } } }, "page.body"],
      [{ pageLayouts: { tall: { extends: "page", body: { h: 6 } } } }, "tall.body"],
      [{ pageLayouts: { cover: { company: { w: 13 } } } }, "cover.company"],
      [{ footer: { copyright: { w: 13 } } }, "footer.copyright"],
      [{ footer: { pageNumber: { x: 12.5 } } }, "footer.pageNumber"],
    ] as [Dict, string][]) expect(() => readCss(themeFile(o), nodeFs())).toThrow(`${at}: extends beyond the page (13.333 × 7.5 in)`);
    expect(() => readCss(themeFile({ pageLayouts: { page: { title: { x: 1.5, w: 11.833 }, body: { y: 1.5, h: 6 } } },
      footer: { copyright: { x: 0.233, w: 13, y: 7.22 }, pageNumber: { y: 7.12 } } }), nodeFs())).not.toThrow();
  });

  test("フッターは余白と高さを含む枠がページ内に収まる必要がある", () => {
    for (const footer of [
      { pageNumber: { y: 7.3 } }, { copyright: { y: 7.3 } },
      { copyright: { x: 0 } }, { copyright: { x: 0.333, w: 13 } },
    ]) expect(() => readCss(themeFile({ footer }), nodeFs())).toThrow();
  });

  test("lint: フッターを上に移動しても、離れた本文の出典と社外秘の点検を続ける", async () => {
    for (const footer of [{}, { pageNumber: { y: 0.2 } }, { copyright: { y: 0.2 } }]) {
      const l = await load([{ type: "page", title: "業績", body: [{ type: "text", text: "Revenue increased by 45%." }, { type: "text", text: "Internal Only" }] }], { footer });
      const p = presentationOf(l), opts = { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs };
      const google = structuredClone(p), sid = p.slides[0].objectId, hash = "0123456789abcdef";
      google.slides[0].objectId = `remoteh${hash}`;
      for (const ds of [await lint(p, opts), await lint(google, { ...opts, local: { deck: p, hashes: { [sid]: hash } } })]) {
        expect(ds.filter((d) => d.rule === "ref/no-citation")).toHaveLength(1);
        expect(ds.filter((d) => d.rule === "text/confidential" && d.page === 1)).toHaveLength(1);
        expect(ds.filter((d) => d.rule === "layout/copyright-size")).toEqual([]);
      }
    }
  });

  test("lint: 上に移したページ番号と同じ行でも、別の枠の本文はフッターにしない", async () => {
    const l = await load([{ type: "page", title: "業績", body: [{ type: "text", text: "Revenue increased by 45%." }] }], { footer: { pageNumber: { y: 0.2 } } });
    const p = presentationOf(l), body = p.slides[0].pageElements.find((e: Dict) => JSON.stringify(e.shape?.text ?? {}).includes("Revenue"));
    body.transform.translateY = 0.3 * EMU;
    expect((await lint(p, { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs })).filter((d) => d.rule === "ref/no-citation")).toHaveLength(1);
  });

  test("lint: 著作権表示と同じ行のキッカーにも出典と社外秘の点検をかける", async () => {
    for (const copyright of [{ x: 8.5, y: 0.4, w: 3 }, { x: 0.6, y: 0.4, w: 12.13 }]) {
      const l = await load([{ type: "page", kicker: "Revenue up 45%｜Internal Only", title: "業績", body: [{ type: "text", text: "本文" }] }], { footer: { copyright } });
      const p = presentationOf(l), opts = { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs };
      const google = structuredClone(p), sid = p.slides[0].objectId, hash = "0123456789abcdef";
      google.slides[0].objectId = `remoteh${hash}`;
      for (const ds of [await lint(p, opts), await lint(p), await lint(google, { ...opts, local: { deck: p, hashes: { [sid]: hash } } })]) {
        expect(ds.filter((d) => d.rule === "ref/no-citation")).toHaveLength(1);
        expect(ds.filter((d) => d.rule === "text/confidential" && d.page === 1)).toHaveLength(1);
        expect(ds.filter((d) => d.rule === "layout/copyright-size")).toEqual([]);
      }
    }
    const notice = "Example Corporation";
    const l = await load([PAGE], { footer: { copyright: { x: 8.5, y: 0.4, w: 3 } } }, { copyright: notice });
    expect((await lint(presentationOf(l), { copyright: notice, pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs })).filter((d) => d.rule === "layout/min-size")).toEqual([]);
  });

  test("警告: フッターの copyright と pageNumber の重なり、版面の本文・領域がフッターの行に重なる", async () => {
    const l = await load([PAGE], { footer: { copyright: { w: 11.5 } }, pageLayouts: { tall: { extends: "page", body: { h: 5.6 }, areas: { a: { x: 0, y: 6, w: 2, h: 1.4 } } } } });
    expect(l.deck.warnings).toEqual(["[p0] The theme footer copyright and pageNumber overlap", "[p0] Theme layout tall block body overlaps the footer (top 7.08 in, height 0.28 in)",
      "[p0] Theme layout tall block areas.a overlaps the footer (top 7.08 in, height 0.28 in)"]);
  });

  test("目印に書いて読み戻すと、書いたとおりの値（組み込みと同じ値を明示したものも残る）。読み戻したテーマで組んでも同じ要求", async () => {
    const o = { footer: { pageNumber: { x: 11.73, y: 7.08, w: 1.0 } }, pageLayouts: { page: { title: { w: 12.13 } }, "cover-right": { extends: "cover", title: { x: 7, y: 2.3, w: 5.5 } } },
      cover: [{ tone: "light", pageLayout: "cover-right", backgroundColor: "BACKGROUND" }] };
    const f = themeFile(o, "marked");
    const t = readCss(f, nodeFs()), back = themeFrom(themePages("marked", t));
    expect(isDeepStrictEqual(back.pageLayouts, t.pageLayouts)).toBe(true);
    expect(isDeepStrictEqual(back.footer, t.footer)).toBe(true);
    expect(back.cover).toEqual(t.cover);
    const a = await loadDeck([COVER, PAGE], { copyright: "©", themeName: "marked", themeDirs: [dirname(f)], run: "r0" });
    const b = await loadDeck([COVER, PAGE], { copyright: "©", themeFromDeck: themePages("marked", t), run: "r0" });
    expect(b.requests).toEqual(a.requests);
  });

  test("表紙のタイトルの幅: テーマの title.w。書かなければ W", async () => {
    const pat = { cover: [{ tone: "light" }] };
    const width = (l: Awaited<ReturnType<typeof load>>) => at(l.requests, "表紙")[2];
    close([width(await load([COVER], pat))], [12.33]);
    const narrow = await load([COVER], { ...pat, pageLayouts: { cover: { title: { w: 5 } } } });
    close([width(narrow)], [5.2]);
    expect(narrow.deck.warnings).toEqual([]);
    close([width(await load([COVER]))], [12.33]);
  });

  test("表紙のパターン: 版面・地の色・地の明るさ・置き物をパターンごとに選ぶ。目印から読んでも同じ要求。ない番号は止める", async () => {
    const theme = {
      cover: [{}, { pageLayout: "cover-light", tone: "light", backgroundColor: "BACKGROUND" }],
      pageLayouts: {
        cover: { areas: { band: { x: 0, y: 7.2, w: 13.333, h: 0.3, content: [{ type: "box", h: 0.3, backgroundColor: "ACCENT" }] } } },
        "cover-light": { extends: "cover", title: { x: 1.5, w: 8 }, areas: { band: { x: 0, y: 7.2, w: 13.333, h: 0.3, content: [] }, // 受け継いだ中身を消す
          mark: { x: 11, y: 0.5, w: 1.5, h: 1.5, content: [{ type: "box", w: 1.5, h: 1.5, backgroundColor: "INVERSE" }] } } },
      },
    };
    const pages = [COVER, { ...COVER, title: "明るい表紙", variant: 2 }];
    const l = await load(pages, theme);
    const [s1, s2] = l.deck.slides as [string, string];
    const fill = (sid: string) => kinds(l.requests, "updatePageProperties").find((v) => v.objectId === sid)?.pageProperties.pageBackgroundFill.solidFill.color;
    expect([fill(s1), fill(s2)]).toEqual([{ themeColor: "DARK1" }, { themeColor: "LIGHT1" }]);
    expect(kinds(l.requests, "createSlide").map((v) => v.slideLayoutReference.layoutId)).toEqual(["theme_blank", "theme_blank"]); // どちらも Blank に組む
    expect(Object.values(l.deck.pageLayouts)).toEqual(["cover", "cover-light"]);
    close(at(l.requests, "明るい表紙").slice(0, 1), [1.4]);
    const boxes = (sid: string) => kinds(l.requests, "createShape").filter((v) => v.elementProperties.pageObjectId === sid && [13.333, 1.5].some((w) => Math.abs(v.elementProperties.size.width.magnitude / EMU - w) < 0.01))
      .map((v) => Math.round(v.elementProperties.transform.translateX / EMU * 100) / 100);
    expect([new Set(boxes(s1)), new Set(boxes(s2))]).toEqual([new Set([0]), new Set([11])]); // 置き物はパターンの版面のもの
    const color = (s: string) => kinds(l.requests, "updateTextStyle").find((v) => v.objectId === kinds(l.requests, "insertText").find((x) => x.text === s)!.objectId && v.style.foregroundColor)?.style.foregroundColor.opaqueColor;
    expect(color("明るい表紙")).not.toEqual(color("表紙")); // 地が明るければ、タイトルは見出しの色
    expect(l.deck.dark.has(s1)).toBe(true);
    expect(l.deck.dark.has(s2)).toBe(false);
    const f = themeFile(theme, "pat"), t = readCss(f, nodeFs());
    const a = await loadDeck(pages, { copyright: "©", themeName: "pat", themeDirs: [dirname(f)], run: "r0" });
    const b = await loadDeck(pages, { copyright: "©", themeName: "pat", themeFromDeck: themePages("pat", t), run: "r0" });
    expect(b.requests).toEqual(a.requests);
    const light = await load([{ ...COVER, variant: 2 }], theme);
    const ds = await lint(presentationOf(light), { pageLayouts: light.deck.pageLayouts, layoutDefs: light.deck.layoutDefs });
    expect(ds.filter((d) => d.rule === "structure/no-cover")).toEqual([]); // 明るい地の表紙も表紙と見る
    await expect(load([{ ...COVER, variant: 3 }], theme)).rejects.toThrow("Unknown cover variant 3. Available variants in theme field cover: 1 (background: dark), 2 (background: light)");
    await expect(load([{ ...COVER, variant: 2 }])).rejects.toThrow("Unknown cover variant 2. Available variants in theme field cover: 1");
  });

  test("表紙と扉の x だけを動かすと、元の右端までの幅を使う。文字の幅が残らなければ止める", async () => {
    for (const [type, family] of [["cover", "cover"], ["divider", "divider"]] as const) {
      const page = type === "cover" ? COVER : { type, num: "01", title: "扉" };
      for (const pattern of [false, true]) {
        const layout = pattern ? "shifted" : family;
        const pat = pattern ? { [family]: [{ tone: "dark", pageLayout: "shifted" }] } : {};
        const theme = { ...pat, pageLayouts: { [layout]: { ...(pattern ? { extends: family } : {}), title: { x: 7 } } } };
        const l = await load([page], theme), [x, , w] = at(l.requests, page.title);
        close([x, w, x + w], [6.9, 5.93, 12.83]);
        const bad = { ...pat, pageLayouts: { [layout]: { ...(pattern ? { extends: family } : {}), title: { x: 12.8 } } } };
        expect(load([page], bad)).rejects.toThrow("no room for text between title.x and the right edge");
        expect(load([page], { pageLayouts: { [family]: { title: { x: 12, w: 1.333 } } } })).rejects.toThrow("the text box exceeds the right edge of the page");
      }
    }
  });

  test("会社名と話す人の継承幅は、それぞれの x からページの右端までに収める", async () => {
    const pattern = { cover: [{ tone: "dark" }] };
    for (const blocks of [{}, { company: { x: 7 }, speaker: { x: 12 } }]) {
      const l = await load([{ ...COVER, speaker: { name: "山田", company: "Example" } }], { ...pattern, pageLayouts: { cover: { title: { x: 0.1 }, ...blocks } } });
      close(at(l.requests, "表紙"), [0, 2.7, 12.83]);
      for (const text of ["Example", "山田"]) {
        const [x, , w] = at(l.requests, text);
        close([x + w], [Object.keys(blocks).length ? 13.333 : 13.33]); // タイトルの幅を受け継ぎ、x が右なら右端で切る
      }
    }
    for (const field of ["company", "speaker"]) {
      expect(load([{ ...COVER, speaker: { name: "山田", company: "Example" } }], { ...pattern, pageLayouts: { cover: { title: { x: 0.1 }, [field]: { x: 12, w: 1.333 } } } })).rejects.toThrow("the text box exceeds the right edge of the page");
    }
  });

  test("表紙の speaker は著者の全項目をそのページだけで置き換え、著作権表示には使わない", async () => {
    const author = { name: "青木", role: "技術部長", company: "青空社" };
    const guest = { name: "田中", role: "代表", company: "ゲスト社" };
    const theme = { pageLayouts: { cover: { speaker: { x: 2, y: 5.8, w: 6 } } } };
    const l = await loadDeck([COVER, { ...COVER, speaker: { name: "佐藤" } }, { ...COVER, speaker: {} },
      { ...COVER, speaker: guest }, PAGE, COVER], { author, theme: cssFixture(theme) });
    close(at(l.requests, "青木"), [1.9, 5.8, 6.2]);
    close(at(l.requests, "佐藤"), [1.9, 5.8, 6.2]);
    const text = kinds(l.requests, "insertText").map(t => t.text);
    expect(text.filter(t => t === "青空社")).toHaveLength(2);
    expect(text).toContain("ゲスト社");
    expect(text).toContainEqual(expect.stringMatching(/田中\s+代表/));
    expect(l.deck.scene.copyright).toBe("© 2026 青空社 All rights reserved.");
    expect(JSON.stringify(l.pages)).not.toContain("青木");
    const shown = l.deck.scene.pages.map(p => JSON.stringify(p.nodes));
    for (const page of [shown[0], shown[5]]) {
      for (const value of Object.values(author)) expect(page).toContain(value);
    }
    for (const page of shown.slice(1, 5)) expect(page).not.toMatch(/青木|技術部長|青空社/);
    expect(shown[1]).toContain("佐藤");
    expect(shown[2]).not.toMatch(/佐藤|田中|代表|ゲスト社/);
    for (const value of Object.values(guest)) expect(shown[3]).toContain(value);
  });

  test("登壇者の所属はテーマの会社名も置き換える。所属の省略時は会社名を残さない", async () => {
    const l = await loadDeck([{ ...COVER, speaker: { company: "ゲスト社" } }, { ...COVER, speaker: { role: "司会" } }],
      { theme: ":root { --company: 主催社 }" });
    const text = kinds(l.requests, "insertText").map(t => t.text);
    expect(text).toContain("司会");
    expect(text.filter(t => t === "ゲスト社")).toHaveLength(1);
    expect(text).not.toContain("主催社");
    expect(l.deck.scene.copyright).toBe("© 2026 主催社 All rights reserved.");
  });

  test("氏名か役職だけでも表示し、会社名はテーマの指定を優先する", async () => {
    for (const author of [{ name: "青木" }, { role: "技術部長" }]) {
      const l = await loadDeck([COVER], { author: { ...author, company: "所属" }, theme: ":root { --company: 固定社名 }" });
      const text = kinds(l.requests, "insertText").map(t => t.text);
      expect(text).toContain(author.name ?? author.role);
      expect(text).toContain("固定社名");
      expect(l.deck.scene.copyright).toBe("© 2026 固定社名 All rights reserved.");
    }
  });

  test("表紙と扉のパターンが選んだ版面で組み、話す人（speaker）を置く", async () => {
    const l = await load([{ ...COVER, speaker: { name: "山田", company: "Example" } }, { type: "divider", num: "01", title: "扉", variant: 1 }], {
      cover: [{ tone: "dark", pageLayout: "cover-right" }], divider: [{ tone: "dark", pageLayout: "section-low" }],
      pageLayouts: { "cover-right": { extends: "cover", title: { x: 7, y: 2, w: 5.5 }, speaker: { y: 5.8 } }, "section-low": { extends: "divider", title: { y: 2.5 } } } });
    close(at(l.requests, "社内"), [6.9, 2, 5.7]);
    close(at(l.requests, "表紙"), [6.9, 2.4, 5.7]);
    close(at(l.requests, "山田"), [0.5, 5.8, 5.7]);
    close(at(l.requests, "Example"), [0.5, 6.7, 5.7]); // 会社名の幅はタイトルにそろえる
    close(at(l.requests, "扉"), [0.5, 4.05, 12.33]);
    expect(Object.values(l.deck.pageLayouts)).toEqual(["cover-right", "section-low"]);
  });
});

describe("ページ番号の枠（footer.pageNumber）", () => {
  const num = (x: number, y: number) => ({ objectId: "n", description: "", size: { width: { magnitude: 914400, unit: "EMU" }, height: { magnitude: 914400, unit: "EMU" } },
    transform: { scaleX: 1.0, scaleY: 0.28, translateX: Math.round(x * EMU), translateY: Math.round(y * EMU), unit: "EMU" }, shape: { placeholder: { type: "SLIDE_NUMBER" } } });
  const deckWith = (x: number, y: number) => {
    const p = themePages("navy", {});
    p.masters[0]!.pageElements = [{ ...num(x, y), objectId: "m_n" }];
    p.layouts[0]!.pageElements = [{ ...num(x, y), objectId: "b_n" }];
    return p;
  };
  test("書かなければ何もしない（枠が動いていても）。書けば、位置の違う枠だけを置き直す", () => {
    expect(numberReqs({}, deckWith(1, 1))).toEqual([]);
    expect(numberReqs({ footer: { pageNumber: {} } }, deckWith(11.73, 7.18))).toEqual([]); // 既定と同じ値（書いたので確かめる）
    const google = deckWith(11.73, 7.18); // Google が返す形: 3,000,000 EMU の正方形と、小数 4 けたの縮尺
    for (const e of [google.masters[0]!.pageElements[0], google.layouts[0]!.pageElements[0]]) Object.assign(e, { size: { width: { magnitude: 3000000, unit: "EMU" }, height: { magnitude: 3000000, unit: "EMU" } },
      transform: { ...e.transform, scaleX: 0.3048, scaleY: 0.0853 } });
    expect(numberReqs({ footer: { pageNumber: {} } }, google)).toEqual([]);
    const r = numberReqs({ footer: { pageNumber: {} } }, deckWith(11, 7.18));
    expect(r.map((x) => x.updatePageElementTransform.objectId)).toEqual(["m_n", "b_n"]);
    expect(r[0].updatePageElementTransform.transform).toEqual({ scaleX: 1, scaleY: 0.28, translateX: Math.round(11.73 * EMU), translateY: Math.round(7.18 * EMU), unit: "EMU" });
    const moved = numberReqs({ footer: { pageNumber: { x: 11, y: 7.0, w: 1.2 } } }, deckWith(11, 7.1));
    expect(moved[0].updatePageElementTransform.transform.scaleX).toBe(1.2);
    expect(numberReqs({ footer: { pageNumber: { x: 11, y: 7.08 } } }, deckWith(11, 7.18))).toEqual([]);
  });
});

describe("本文のページの名前つきの版面と areas", () => {
  test("image-left: 画像は領域の大きさ、本文は右の半分に流れ、領域の部品から本文へ矢印を引ける", async () => {
    const l = await load([{ type: "page", pageLayout: "image-left", title: "左に画像", body: [{ type: "card", id: "t", title: "本文", h: 1 }, { type: "arrow", from: "p", to: "t" }],
      areas: { image: [{ type: "image", id: "p", src: photo, fit: "cover", alt: "写真" }] } }]);
    const img = kinds(l.requests, "createImage")[0]!.elementProperties;
    close([img.transform.translateX, img.transform.translateY, img.size.width.magnitude, img.size.height.magnitude].map((v) => v / EMU), [0, 0, 6.667, 6.95]);
    close(at(l.requests, "本文"), [7.147, 1.81, 5.503]); // カードの見出し（カードの枠の内側）
    close(at(l.requests, "左に画像"), [6.967, 0.62, 5.863]);
    expect(kinds(l.requests, "createLine").length).toBe(1);
    expect(l.deck.resolved[0]!.pageLayout).toBe("image-left");
  });

  test("狭い版面の結論バンド: 高さは版面の幅で見積もり、描いたバンドと本文の下端の限りが同じ高さを使う", async () => {
    const band = "結論は、版面の幅が狭いと 2 行になる長さの文で、バンドの高さが変わることを確かめる";
    const l = await load([{ type: "page", pageLayout: "image-right", title: "バンド", body: [{ type: "text", text: "本文" }], takeaway: band }]);
    const h = bandH(band, null, 5.663);
    expect(h).toBeGreaterThan(bandH(band));
    const [x, y, w] = at(l.requests, "結論は"); // バンドの文字の枠（左右に BAND_PAD_X − INSET。上は行間の増分だけ下げる）
    close([x, w], [0.75, 5.363]);
    expect(y).toBeCloseTo(6.6 - h + (13 * 1.2 * 0.15) / 72, 2);
  });

  test("広げた本文の下端は、出典があるときだけ出典の行で制限し、最後の行の中央配置も同じ領域を使う", async () => {
    const theme = { pageLayouts: { page: { body: { y: 1.62, h: 5.38 } } } };
    const box = { type: "box", h: 5.1, backgroundColor: "PANEL" }, page = { type: "page", title: "本文の下端", body: [box] };
    expect((await load([page], theme)).deck.warnings).toEqual([]);
    const sourced = await load([{ ...page, citation: "出典: 例" }], theme);
    expect(sourced.deck.warnings.some((w) => w.includes("Body may overlap the citation line"))).toBe(true);
    const short = await load([page], { pageLayouts: { page: { body: { h: 4 } } } });
    expect(short.deck.warnings.some((w) => w.includes("Body may overlap the bottom of the layout body"))).toBe(true);
    for (const citation of [undefined, "出典: 例"]) {
      const l = await load([{ ...page, ...(citation ? { citation } : {}), body: [{ type: "row", valign: "middle", items: [{ ...box, h: 1 }] }] }], theme);
      close([l.deck.resolved[0]!.els.find((e) => e.call === "box")!.y], [citation ? 3.61 : 3.81]);
    }
    const band = await load([{ ...page, takeaway: "結論" }], theme);
    expect(band.deck.warnings.some((w) => w.includes("Body may overlap the takeaway band"))).toBe(true);
    const earlySource = { pageLayouts: { page: { citation: { y: 5.5 } } } };
    const both = await load([{ ...page, body: [{ ...box, h: 4 }], citation: "出典: 例", takeaway: "結論" }], earlySource);
    expect(both.deck.warnings.some((w) => w.includes("Body may overlap the citation line"))).toBe(true);
    const centered = await load([{ ...page, body: [{ type: "row", valign: "middle", items: [{ ...box, h: 1 }] }], citation: "出典: 例", takeaway: "結論" }], earlySource);
    close([centered.deck.resolved[0]!.els.find((e) => e.call === "box")!.y], [3.02]);
  });

  test("テーマで名前を足した版面の領域が 2 つ。領域を越えたら警告", async () => {
    const l = await load([{ type: "blank", pageLayout: "two", areas: { a: [{ type: "text", text: "左" }], b: [{ type: "card", title: "右", text: "長い\n本文\nの\nカード", h: 3 }] } }],
      { pageLayouts: { two: { extends: "page", areas: { a: { x: 0.6, y: 1, w: 5, h: 2 }, b: { x: 7, y: 1, w: 5, h: 2 } } } } });
    close(at(l.requests, "左"), [0.5, 0.9, 5.2]);
    expect(l.deck.warnings).toEqual(["[p1] Content may exceed area b (spec[0].areas.b bottom 4.00 in > 3.00 in). Reduce content or enlarge the layout area."]);
  });

  test("lint: 移動した見出しを大きな本文と区別し、Google のページにも対応する版面を使う", async () => {
    for (const y of [0, 0.4, 1.2]) {
      const l = await load([{ type: "page", pageLayout: "moved", title: "タイトルの一行目\nタイトルの二行目", body: [{ type: "text", text: "本文です。", fontSize: 34 }] }],
        { pageLayouts: { moved: { extends: "page", title: { y } } } });
      const p = presentationOf(l), sid = p.slides[0].objectId;
      const opts = { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs };
      const google = structuredClone(p), hash = "0123456789abcdef";
      google.slides[0].objectId = `remoteh${hash}`;
      for (const ds of [await lint(p, opts), await lint(google, { ...opts, local: { deck: p, hashes: { [sid]: hash } } })]) {
        expect(ds.filter((d) => d.rule === "layout/two-lines" && d.message.startsWith("Title"))).toHaveLength(1);
        expect(ds.filter((d) => d.rule === "structure/head-period")).toEqual([]);
      }
    }
  });

  test("lint: 狭い版面で縮小した見出しも、本文より優先する", async () => {
    for (const pageLayout of ["image-left", "image-right", "narrow"]) {
      const l = await load([{ type: "page", pageLayout, title: "これは狭い本文のページに載せる少し長めのタイトル", body: [{ type: "text", text: "本文です。", fontSize: 34 }] }],
        { pageLayouts: { narrow: { extends: "page", title: { y: 1.2, w: 5.7 } } } });
      expect(l.deck.warnings.some((w) => w.includes("Reduced heading to 18 pt"))).toBe(true);
      const p = presentationOf(l), sid = p.slides[0].objectId, hash = "0123456789abcdef";
      const google = structuredClone(p);
      google.slides[0].objectId = `remoteh${hash}`;
      const opts = { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs };
      for (const ds of [await lint(p, opts), await lint(google, { ...opts, local: { deck: p, hashes: { [sid]: hash } } })]) {
        expect(ds.filter((d) => d.rule === "structure/head-period")).toEqual([]);
        expect(ds.filter((d) => d.rule === "layout/two-lines" && d.message.startsWith("Title"))).toHaveLength(1);
      }
    }
  });

  test("lint: 表紙と扉は系統ごとのタイトル位置を使い、大きな装飾文字と区別する", async () => {
    for (const [type, family] of [["cover", "cover"], ["divider", "divider"]]) {
      const l = await load([{ type, ...(type === "cover" ? { kicker: "社内" } : { num: "01" }), title: "改善します。\n見出しの二行目", areas: { decor: [{ type: "text", text: "AI", fontSize: 48, color: "ON_INVERSE" }] } }],
        { pageLayouts: { [family!]: { title: { y: 1 }, areas: { decor: { x: 7, y: 2, w: 5, h: 2 } } } } });
      const p = presentationOf(l), sid = p.slides[0].objectId, hash = "0123456789abcdef";
      const google = structuredClone(p);
      google.slides[0].objectId = `remoteh${hash}`;
      const opts = { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs };
      for (const ds of [await lint(p, opts), await lint(google, { ...opts, local: { deck: p, hashes: { [sid]: hash } } })]) {
        expect(ds.filter((d) => d.rule === "structure/head-period")).toHaveLength(1);
        expect(ds.filter((d) => d.rule === "layout/two-lines" && d.message.startsWith("Title"))).toEqual([]);
      }
    }
  });

  test("lint: 版面のリードの位置で 2 行の見込みを見る", async () => {
    const lead = "とても長いリードの文で、版面の幅の中では 1 行に収まらず、2 行に折り返す見込みになる長さにして、版面を変えたときに lint がリードを見つけるかを確かめる。".repeat(2);
    const page = { type: "page", title: "見出し", lead, body: [{ type: "text", text: "本文" }] };
    const now = themeFile({ pageLayouts: { page: { title: { y: 1.0 } } } }, "tpl");
    const m = await loadDeck([page], { copyright: "©", themeName: "tpl", themeDirs: [dirname(now)], run: "r0" });
    const two = (ds: { rule: string; message: string }[]) => ds.filter((d) => d.rule === "layout/two-lines" && d.message.startsWith("Lead")).length;
    expect(two(await lint(presentationOf(m), { pageLayouts: m.deck.pageLayouts, layoutDefs: m.deck.layoutDefs }))).toBe(1);
    expect(two(await lint(presentationOf(m), {}))).toBe(1); // 目印に版面があれば、目印の値
  });
});

describe("画像の fit とページの背景", () => {
  test("cover の切り抜きは組む間に読んだ比率を使い、次のコンパイルや元の仮想ファイルの解放に左右されない", async () => {
    const src = "/virtual/photo.png", page = { type: "blank", body: [{ type: "image", src, w: 2, h: 4, fit: "cover" }] };
    const a = await loadDeck(page, { copyright: "", files: { [src]: readFileSync(photo) } });
    const b = await loadDeck(page, { copyright: "", files: { [src]: readFileSync(fitPng(1, 2)) } });
    const crop = (l: Awaited<ReturnType<typeof loadDeck>>) => presentationOf(l).slides[0].pageElements.find((e: Dict) => e.image).image.imageProperties?.cropProperties;
    expect(crop(a)).toEqual({ leftOffset: 0.375, rightOffset: 0.375 });
    expect(crop(b)).toBeUndefined();
    expect(crop(a)).toEqual({ leftOffset: 0.375, rightOffset: 0.375 });
  });

  test("fit を書かなければ今の要求。cover は枠と同じ比の仮の画像で作り、本物の画像に CENTER_CROP で置き換える", async () => {
    const el = { type: "image", src: photo, w: 2, h: 4, alt: "a" };
    const a = await load([{ type: "blank", body: [el] }]), b = await load([{ type: "blank", body: [{ ...el, fit: "contain" }] }]);
    expect(b.requests).toEqual(a.requests);
    expect(kinds(a.requests, "replaceImage")).toEqual([]);
    const c = await load([{ type: "blank", body: [{ ...el, fit: "cover" }] }]);
    const made = kinds(c.requests, "createImage")[0]!, rep = kinds(c.requests, "replaceImage")[0]!;
    expect(rep).toEqual({ imageObjectId: made.objectId, url: "@IMG0", imageReplaceMethod: "CENTER_CROP" });
    const ph = c.deck.images[Number(/@IMG(\d+)/.exec(made.url)![1])]!;
    expect(Math.abs(imageRatio(ph, nodeFs())! - 0.5)).toBeLessThan(0.0003);
    const png = readFileSync(ph), types: string[] = []; // チャンクが PNG の形どおりに並ぶ（Google は余った字のある PNG を画像にしない）
    let i = 8;
    while (i < png.length) { types.push(png.toString("latin1", i + 4, i + 8)); i += 12 + png.readUInt32BE(i); }
    expect([types, i]).toEqual([["IHDR", "IDAT", "IEND"], png.length]);
    // 手元の形は枠の大きさのまま、Google と同じ式の切り抜き。SVG はその切り抜きで描く
    const p = presentationOf(c), e = p.slides[0].pageElements.find((x: Dict) => x.image);
    expect(e.image).toEqual({ contentUrl: "@IMG0", imageProperties: { cropProperties: { leftOffset: 0.375, rightOffset: 0.375 } } });
    expect(renderScenePageToSvg(fromGooglePresentation(p as never), 0, { resolveImage: () => "data:image/png;base64," })).toContain('preserveAspectRatio="none"');
    // URL の画像は比が分からないので、置き換え方だけを残し、slice で描く
    const u = presentationOf(await load([{ type: "blank", body: [{ type: "image", src: "https://example.com/a.png", w: 2, h: 4, fit: "cover" }] }]));
    expect(u.slides[0].pageElements[0].image).toEqual({ contentUrl: "https://example.com/a.png", imageReplaceMethod: "CENTER_CROP" });
  });

  test("大きさを書かない本文の最後の縦長の画像は、本文の残りの高さに収める。収まる横長の画像は本文の幅で比のまま", async () => {
    const size = async (src: string) => {
      const e = kinds((await load([{ type: "page", title: "見出し", body: [{ type: "image", src }] }])).requests, "createImage").at(-1)!.elementProperties;
      return [e.transform.translateY / EMU + e.size.height.magnitude / EMU, e.size.width.magnitude / e.size.height.magnitude, e.size.width.magnitude / EMU];
    };
    const [bottom] = await size(fitPng(1, 2));
    expect(bottom).toBeLessThanOrEqual(6.6 + 0.001); // 組み込みの page の本文の下端
    const [, r, w] = await size(fitPng(4, 1));
    expect(Math.abs(r - 4)).toBeLessThan(0.001);
    expect(w).toBeCloseTo(12.13, 3); // 組み込みの page の本文の幅
  });

  test("背景: 全面の画像と半透明の四角を、ページのいちばん下に送る。地の明るさは overlay の色から（文字とフッターの色）", async () => {
    const bg = { src: photo, overlay: { color: "INVERSE", opacity: 0.55 } };
    const l = await load([{ ...PAGE, background: bg }, { type: "blank", background: { ...bg, tone: "light" }, body: [{ type: "text", text: "淡い" }] }]);
    const z = kinds(l.requests, "updatePageElementsZOrder");
    expect(z.length).toBe(2);
    const [img, ov] = z[0].pageElementObjectIds;
    expect(kinds(l.requests, "createImage").find((v) => v.objectId === img)!.elementProperties.size.width.magnitude).toBe(12192000);
    expect(kinds(l.requests, "updateShapeProperties").find((v) => v.objectId === ov)!.shapeProperties.shapeBackgroundFill.solidFill).toEqual({ color: { themeColor: "DARK1" }, alpha: 0.55 });
    expect(l.requests.findIndex((r) => "updatePageElementsZOrder" in r)).toBeGreaterThan(l.requests.findIndex((r) => r.insertText?.text?.startsWith("©")));
    const color = (s: string) => kinds(l.requests, "updateTextStyle").find((v) => v.objectId === kinds(l.requests, "insertText").find((x) => x.text === s)!.objectId && v.style.foregroundColor)!.style.foregroundColor;
    expect(color("見出し")).toEqual({ opaqueColor: { rgbColor: { red: 1, green: 1, blue: 1 } } });
    // 塗りのない本文の文字も地の明るさに従う（暗い地は白、淡い地は本文の色）
    expect(color("本文")).toEqual(color("見出し"));
    expect(color("淡い")).not.toEqual(color("見出し"));
    expect(l.deck.dark.has(l.deck.slides[0]!)).toBe(true);
    expect(l.deck.dark.has(l.deck.slides[1]!)).toBe(false);
    const p = presentationOf(l);
    expect(p.slides[0].pageElements.slice(0, 2).map((e: Dict) => e.objectId)).toEqual([img, ov]);
  });

  test("表紙の領域の画像はタイトルより下、背景はさらに下", async () => {
    const l = await load([{ ...COVER, background: { src: photo }, areas: { image: [{ type: "image", src: photo }] } }],
      { pageLayouts: { cover: { title: { w: 5.6 }, areas: { image: { x: 6.667, y: 0, w: 6.667, h: 7.5 } } } } });
    const p = presentationOf(l), ids = p.slides[0].pageElements.map((e: Dict) => e.objectId);
    const imgs = kinds(l.requests, "createImage").map((v) => v.objectId); // 背景、領域の順に作った
    expect(ids.slice(0, 2)).toEqual(imgs);
    const area = kinds(l.requests, "createImage")[1]!.elementProperties;
    close([area.transform.translateX / EMU, area.size.width.magnitude / EMU, area.size.height.magnitude / EMU], [6.667, 6.667, 7.5]); // w・h を書かなければ領域の大きさ
  });

  test("表紙と扉の領域のグループは作ってから下に送り、背景はさらに下にする", async () => {
    for (const kind of ["cover", "divider"]) for (const background of [false, true]) {
      const page = kind === "cover" ? COVER : { type: "divider", num: "01", title: "扉" };
      const l = await load([{ ...page, ...(background ? { background: { src: photo, overlay: { color: "INVERSE", opacity: 0.5 } } } : {}),
        areas: { decor: [{ type: "card", title: "領域のカード", text: "本文", h: 1.2 }] } }],
      { pageLayouts: { [kind]: { areas: { decor: { x: 7, y: 1, w: 5, h: 3 } } } } });
      const known = new Set(l.deck.slides), sid = l.deck.slides[0]!;
      for (const r of l.requests) {
        const v = r.createShape ?? r.createImage ?? r.groupObjects;
        if (r.groupObjects) for (const id of v.childrenObjectIds) expect(known.has(id)).toBe(true);
        if (v) known.add(v.objectId ?? v.groupObjectId);
        if (r.updatePageElementsZOrder) for (const id of r.updatePageElementsZOrder.pageElementObjectIds) expect(known.has(id)).toBe(true);
      }
      const { owners } = indexPageRequests(l.deck, l.requests);
      expect(new Set(owners)).toEqual(new Set([sid]));
      expect(kinds(l.requests, "groupObjects").length).toBeGreaterThan(1);
      const z = kinds(l.requests, "updatePageElementsZOrder"), ids = presentationOf(l).slides[0].pageElements.map((e: Dict) => e.objectId);
      expect(ids.slice(0, background ? 2 : 0)).toEqual(background ? z[1].pageElementObjectIds : []);
      expect(ids.slice(background ? 2 : 0, (background ? 2 : 0) + z[0].pageElementObjectIds.length)).toEqual(z[0].pageElementObjectIds);
      const title = kinds(l.requests, "insertText").find((v) => v.text === page.title)!.objectId;
      expect(ids.indexOf(title)).toBeGreaterThan(ids.indexOf(z[0].pageElementObjectIds[0]));
    }
  });

  test("lint: 画像の上の文字は、黒と白の画像に重ねた地の範囲で見る", async () => {
    const run = async (opacity: number, page: Dict) => {
      const l = await load([{ ...page, background: { src: photo, overlay: { color: "INVERSE", opacity } } }]);
      return (await lint(presentationOf(l), { pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs }))
        .filter((d) => ["layout/text-on-image", "layout/contrast"].includes(d.rule) && d.message.includes("白い文字")); // フッターも画像の上
    };
    const white = (size: number, bold = false) => ({ type: "blank", body: [{ type: "text", text: "白い文字", color: "ON_INVERSE", fontSize: size, bold }] });
    expect((await run(0, white(11))).map((d) => d.rule)).toEqual(["layout/text-on-image"]); // 不透明度 0 は、どの色の画像もありうる
    expect(await run(1, white(11))).toEqual([]); // 不透明度 1 は単色の地と同じ
    expect(await run(0.55, white(34, true))).toEqual([]); // 828E92 に対して 3.37（3 以上でよい）
    const thin = await run(0.55, white(11));
    expect(thin.map((d) => [d.rule, /\w{6} \/ \w{6}, ratio [\d.]+ \(minimum [\d.]+\)/u.exec(d.message)?.[0]])).toEqual([["layout/contrast", "FFFFFF / 828E92, ratio 3.37 (minimum 4.5)"]]);
  });
});

describe("テーマの領域の既定の中身（areas の content）", () => {
  const logoTheme = (content: Dict[]) => ({ pageLayouts: { cover: { title: { w: 8 }, areas: { logo: { x: 10, y: 0.5, w: 2.5, h: 1, content } } } } });
  const logo = join(dir, "logo.png");
  writeFileSync(logo, readFileSync(fitPng(2, 1)));
  const box = { type: "box", w: 2.5, h: 0.2, backgroundColor: "ACCENT" };

  test("ページが書かなければテーマの中身を置く。パスはテーマのファイルから。ページの同じ名前の領域が替え、[] で消す", async () => {
    const theme = logoTheme([{ type: "image", src: "logo.png", h: 0.5, fit: "contain" }, box]);
    const l = await load([COVER, { ...COVER, areas: { logo: [{ type: "text", text: "ページの中身" }] } }, { ...COVER, areas: { logo: [] } }], theme);
    const [s1, s2, s3] = l.deck.slides as [string, string, string];
    const on = (k: string, sid: string) => kinds(l.requests, k).filter((v) => v.elementProperties?.pageObjectId === sid);
    expect(l.deck.images).toContain(logo);
    expect(on("createImage", s1).map((v) => v.elementProperties.transform.translateX / EMU)).toEqual([10]);
    expect(on("createShape", s1).some((v) => v.shapeType === "RECTANGLE" && Math.abs(v.elementProperties.transform.translateX / EMU - 10) < 0.001)).toBe(true);
    expect(on("createImage", s2)).toEqual([]);
    expect(at(l.requests, "ページの中身")[0]).toBeCloseTo(10 - INSET, 3);
    expect([...on("createImage", s3), ...on("createShape", s3).filter((v) => v.shapeType === "RECTANGLE" && v.elementProperties.transform.translateX / EMU > 9)]).toEqual([]);
    const ids = presentationOf(l).slides[0].pageElements.map((e: Dict) => e.objectId);
    const title = kinds(l.requests, "insertText").find((v) => v.text === COVER.title)!.objectId, img = on("createImage", s1)[0].objectId;
    expect(ids.indexOf(img)).toBeLessThan(ids.indexOf(title)); // 置き物はタイトルより下
    expect(renderScenePageToSvg(fromGooglePresentation(presentationOf(l) as never), 0)).toContain(`data-kumu-id="${img}"`); // 手元の描画にも出る
  });

  test("中身を書かなければ、要求は変わらない", async () => {
    const theme = { pageLayouts: { cover: { areas: { logo: { x: 10, y: 0.5, w: 2.5, h: 1 } } } } };
    expect((await load([COVER], theme)).requests).toEqual((await load([COVER], { pageLayouts: {} })).requests);
  });

  test("同じパスの画像の中身を替えると、そのページのハッシュが変わる", async () => {
    const theme = logoTheme([{ type: "image", src: "logo.png" }]);
    const hash = async () => { const l = await load([COVER], theme); return Object.values(indexPageRequests(l.deck, l.requests).hashes); };
    const before = await hash();
    writeFileSync(logo, readFileSync(fitPng(1, 2)));
    try {
      expect(await hash()).not.toEqual(before);
    } finally { writeFileSync(logo, readFileSync(fitPng(2, 1))); }
  });

  test("目印には書いたとおりに入れ、目印から読んだテーマ（ファイルなし）は手元の画像で止め、URL の画像なら組む", async () => {
    const theme = logoTheme([{ type: "image", src: "logo.png" }]);
    const t = readCss(themeFile(theme, "acme"), nodeFs());
    const pages = themePages("acme", t);
    expect(themeFrom(pages).pageLayouts.cover.areas.logo.content).toEqual([{ type: "image", src: "logo.png" }]);
    await expect(loadDeck([COVER], { copyright: "©", run: "r0", themeName: "acme", themeFromDeck: pages })).rejects.toThrow("Supply the theme file via theme_file in deck.json or --theme-dir and rebuild with the image present.");
    const url = themePages("acme", readCss(themeFile(logoTheme([{ type: "image", src: "https://example.com/logo.png" }]), "acme"), nodeFs()));
    const l = await loadDeck([COVER], { copyright: "©", run: "r0", themeName: "acme", themeFromDeck: url });
    expect(kinds(l.requests, "createImage").map((v) => v.url)).toEqual(["https://example.com/logo.png"]);
  });

  test("止める: content が並びでない・知らない部品", async () => {
    expect(() => layoutDefs({ pageLayouts: { cover: { areas: { logo: { x: 0, y: 0, w: 1, h: 1, content: {} } } } } })).toThrow("areas.logo.content: expected an array of elements");
    await expect(load([COVER], logoTheme([{ type: "nope" }]))).rejects.toThrow("pageLayouts.cover.areas.logo.content[0]");
  });

  test("compileDeck: テーマのファイルと画像を files で渡す。画像がなければ、テーマのファイルの場所を付けて止める", async () => {
    const { compileDeck } = await import("@kumu/slides-core/compile-deck");
    const theme = cssFixture({ apiVersion: "slides/v1", kind: "theme", ...logoTheme([{ type: "image", src: "logo.png" }]) });
    const o = { copyright: "©", themeName: "acme", themeDirs: ["/w"] };
    const ok = await compileDeck([COVER], { ...o, files: { "/w/acme.css": theme, "/w/logo.png": new Uint8Array(readFileSync(logo)) } });
    expect(ok.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(JSON.stringify(ok.scene)).toContain("/w/logo.png");
    const bad = await compileDeck([COVER], { ...o, files: { "/w/acme.css": theme } });
    expect(bad.scene).toBeNull();
    expect(bad.diagnostics[0]).toMatchObject({ rule: "build/spec-error", file: "/w/acme.css" });
    expect(bad.diagnostics[0]!.message).toContain("image not found: /w/logo.png");
  });
});

test.each(["cover", "divider"].flatMap((kind) => [
  { kind, backgrounds: ["INVERSE", "BACKGROUND", "ACCENT"] },
  { kind, backgrounds: ["PANEL", "INVERSE", "PANEL"] },
]))("%o の領域の文字は塗りの色名によらず tone に従い、塗りの文字は自分の地に従う", async ({ kind, backgrounds }) => {
  const area = [{ type: "text", text: "既定" }, { type: "text", text: "自分の地", backgroundColor: "CARD" }];
  const theme = { colors: { PANEL: "1B3139" }, [kind]: [
    { tone: "dark", backgroundColor: backgrounds[0] },
    { tone: "light", backgroundColor: backgrounds[1] },
    { tone: "accent", backgroundColor: backgrounds[2] },
  ], pageLayouts: { [kind]: { areas: { label: { x: 1, y: 4.5, w: 3, h: 1.5, content: area } } } } };
  const page = { type: kind, title: "表題", ...(kind === "cover" ? { kicker: "案内" } : { num: "1" }) };
  const l = await load([page, { ...page, variant: 2 }, { ...page, variant: 3 },
    { ...page, background: { src: fitPng(2, 1), tone: "light" } },
    { ...page, variant: 2, background: { src: fitPng(2, 1), tone: "dark" }, areas: { label: [{ type: "text", text: "ページの中身" }] } },
    ...[1, 2, 3].map((variant) => ({ ...page, variant, areas: { label: [{ type: "text", text: "明示した中身" }] } })),
  ], theme);
  const colors = (text: string) => kinds(l.requests, "insertText").filter((r) => r.text === text).map((r) =>
    kinds(l.requests, "updateTextStyle").find((s) => s.objectId === r.objectId && s.style.foregroundColor)!.style.foregroundColor);
  const white = { opaqueColor: { rgbColor: { red: 1, green: 1, blue: 1 } } };
  expect(colors("既定")[0]).toEqual(white);
  expect(colors("既定")[1]).not.toEqual(white);
  expect(colors("既定")[2]).toEqual(white);
  expect(colors("既定")[3]).toEqual(colors("既定")[1]);
  expect(colors("ページの中身")).toEqual([white]);
  expect(colors("明示した中身")).toEqual(colors("既定").slice(0, 3));
  expect(colors("自分の地").every((c) => JSON.stringify(c) === JSON.stringify(colors("既定")[1]))).toBe(true);
});
