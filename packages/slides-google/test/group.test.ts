// 図形と文字を別々に座標へ置き、グループにまとめる: 座標・グループ・矢印のつなぎ先。
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMU, NUM } from "@kumu/slides-core/layout/constants";
import { SceneBuilder } from "@kumu/slides-core/layout/scene-builder";
import { makeDeck, type BuiltDeck } from "../src/presentation/deck.ts";
import { loadDeck } from "../src/prepare-deck.ts";
import { createThemeContext } from "@kumu/slides-core/theme";
import { type Dict } from "@kumu/elements/theme";

const root = join(import.meta.dir, "../../..");

/** 要求から、図形の座標（in）・グループの子・グループの親を引く。 */
function shapes(reqs: Dict[]) {
  const at = new Map<string, number[]>(), kind = new Map<string, string>(), kids = new Map<string, string[]>(), parent = new Map<string, string>();
  for (const r of reqs) {
    const v = r.createShape ?? r.createLine;
    if (v) {
      const { size, transform: t } = v.elementProperties;
      at.set(v.objectId, [t.translateX / EMU, t.translateY / EMU, size.width.magnitude / EMU, size.height.magnitude / EMU].map((n) => Math.round(n * 1e4) / 1e4));
      kind.set(v.objectId, v.shapeType ?? "LINE");
    }
    if (r.groupObjects) {
      kids.set(r.groupObjects.groupObjectId, r.groupObjects.childrenObjectIds);
      for (const c of r.groupObjects.childrenObjectIds) parent.set(c, r.groupObjects.groupObjectId);
    }
  }
  const top = (id: string): string => (parent.has(id) ? top(parent.get(id)!) : id);
  /** グループの中の、図形と線（入れ子を開く） */
  const leaves = (id: string): string[] => (kids.has(id) ? kids.get(id)!.flatMap(leaves) : [id]);
  return { at, kind, kids, parent, top, leaves };
}
const texted = (reqs: Dict[], id: string) => reqs.some((r) => r.insertText?.objectId === id);
const transparent = (reqs: Dict[], id: string) => reqs.some((r) => r.updateShapeProperties?.objectId === id && r.updateShapeProperties.shapeProperties.shapeBackgroundFill?.propertyState === "NOT_RENDERED");

const deckTheme = createThemeContext({}, { copyright: "© Example", company: "Example" });

const deck = (make: (d: SceneBuilder, sid: string) => void): BuiltDeck => {
  const d = makeDeck((b) => make(b, b.slide()), "t", { run: "r0", theme: deckTheme });
  // 組むメソッドが返す論理 ID で要求を引けるよう、物理 ID を論理 ID に戻す
  const back = new Map([...d.encoded!.idMap].map(([l, p]) => [p, l]));
  return { ...d, reqs: JSON.parse(JSON.stringify(d.reqs), (_k, v) => (typeof v === "string" && back.has(v) ? back.get(v) : v)) };
};

beforeEach(() => {});

describe("Deck", () => {
  for (const pad of [null, 0.1, 0.3])
    test(`角丸のあり・なしで、背景・つなぎ先・文字の枠の座標が同じ（pad ${pad}）`, () => {
      const got = [{ kind: "RECTANGLE" }, {}].map((k) => {
        let e = "", a = "";
        const d = deck((d, s) => {
          e = d.text(s, { x: 1, y: 1, w: 3, h: 1, parts: "文字", fill: "F0F0F0", pad, ...k })!;
          a = d.anchor!;
        });
        const g = shapes(d.reqs);
        const bg = g.leaves(g.top(e)).filter((i) => !transparent(d.reqs, i));
        const xs = bg.map((i) => g.at.get(i)!);
        const box = [Math.min(...xs.map((r) => r[0]!)), Math.min(...xs.map((r) => r[1]!)), Math.max(...xs.map((r) => r[0]! + r[2]!)), Math.max(...xs.map((r) => r[1]! + r[3]!))];
        expect(texted(d.reqs, e)).toBe(true);
        expect(g.top(a)).toBe(g.top(e)); // つなぎ先も同じグループの中
        expect(g.kids.has(a)).toBe(false); // グループにはつなげない
        return { box, anchor: g.at.get(a), frame: g.at.get(e) };
      });
      expect(got[1]).toEqual(got[0]!);
      expect(got[0]!.anchor).toEqual([1, 1, 3, 1]);
      const inner = pad === null ? 11 / 72 - 0.1 : pad - 0.1;
      // 文字の枠の大きさは Google が持つ値（縮尺の小数 4 けた）に丸める
      [1 + inner, 1, 3 - 2 * inner, 1].forEach((n, i) => expect(got[0]!.frame![i]!).toBeCloseTo(n, 3));
    });

  test("文字のない角丸の box は、背景とつなぎ先の透明の四角を 1 つのグループにする", () => {
    let a = "", anchor = null as string | null;
    const d = deck((d, s) => {
      a = d.box(s, { x: 1, y: 1, w: 2, h: 1, fill: "F0F0F0" });
      anchor = d.anchor;
    });
    const g = shapes(d.reqs);
    expect(a).toBe(anchor!);
    expect(transparent(d.reqs, a)).toBe(true);
    expect(g.at.get(a)).toEqual([1, 1, 2, 1]);
    const outer = g.top(a);
    expect(g.kids.get(outer)).toHaveLength(2); // 背景の円と四角のグループと、つなぎ先
    expect(g.leaves(outer).filter((i) => g.kind.get(i) === "ELLIPSE")).toHaveLength(4);
  });

  test("四角の box は、1 つの図形のままで、その図形につなぐ", () => {
    const d = deck((d, s) => void d.box(s, { x: 1, y: 1, w: 2, h: 1, fill: "F0F0F0", kind: "RECTANGLE" }));
    expect(d.reqs.filter((r) => r.createShape)).toHaveLength(2); // 箱と、finish の著作権表示
    expect(d.reqs.some((r) => r.groupObjects)).toBe(false);
  });

  for (const [opts, applied] of [
    [{ kind: "RECTANGLE", inner: 0 }, 0],
    [{ kind: "RECTANGLE", inner: 0.2 }, 0.2],
    [{ kind: "RECTANGLE", inner: -0.1 }, 0],
    [{ radius: null, inner: 0.2 }, 0.2],
    [{ radius: 0, inner: 0.2 }, 0],
    [{ inner: 0.2 }, 0.2],
    [{ inner: -0.1 }, -0.1],
  ] as const)
    test(`box の従来の inner を保ち、つなぎ先は箱全体（${JSON.stringify(opts)}）`, () => {
      let frame = "", anchor = "";
      const d = deck((d, sid) => {
        frame = d.box(sid, { x: 1, y: 1, w: 3, h: 1, fill: "F0F0F0", ...opts });
        anchor = d.anchor!;
      });
      const g = shapes(d.reqs);
      expect(g.at.get(frame)).toEqual([1 + applied, 1, 3 - 2 * applied, 1]);
      expect(g.at.get(anchor)).toEqual([1, 1, 3, 1]);
      expect(g.top(frame)).toBe(g.top(anchor));
    });

  test("inner のある箱の alt は従来どおり拒否し、図形を残さない", () => {
    const d = new SceneBuilder("t"), sid = d.slide(), n = d.mark(sid);
    expect(() => d.box(sid, { x: 1, y: 1, w: 3, h: 1, kind: "RECTANGLE", inner: 0.2, alt: "箱" })).toThrow("alt and title");
    expect(d.mark(sid)).toBe(n);
  });

  test("表を含むグループは拒否し、単独の表はそのままにする", () => {
    let table = "";
    const d = deck((d, sid) => {
      const m = d.mark(sid);
      d.box(sid, { x: 1, y: 1, w: 3, h: 1, kind: "RECTANGLE" });
      const tableMark = d.mark(sid);
      d.table(sid, { x: 1, y: 2, widths: [3], rows: [["表"]] });
      table = d.groupSince(sid, tableMark)!;
      expect(() => d.groupSince(sid, m)).toThrow("Tables cannot be grouped");
      const retry = d.mark(sid);
      d.box(sid, { x: 1, y: 3, w: 3, h: 1, fill: "F0F0F0" });
      expect(d.groupSince(sid, retry)).toBeTruthy();
    });
    expect(d.reqs.some((r) => r.createTable?.objectId === table)).toBe(true);
    expect(d.reqs.filter((r) => r.groupObjects).every((r) => !r.groupObjects.childrenObjectIds.includes(table))).toBe(true);
  });

  test("正円と番号の丸: 背景は円の座標、文字の枠は広げた座標。2 桁でも折り返しの警告がない", () => {
    let e = "", anchor = null as string | null;
    const d = deck((d, s) => {
      e = d.num(s, { n: 12, cx: 2, cy: 2, size: "small", shape: "round-rectangle" })!;
      anchor = d.anchor;
    });
    const g = shapes(d.reqs);
    const dia = NUM.small![0];
    const bg = g.leaves(g.top(e)).filter((i) => i !== e).map((i) => g.at.get(i)!);
    expect(Math.min(...bg.map((r) => r[1]!))).toBeCloseTo(2 - dia / 2, 4);
    const fw = g.at.get(e)![2]!;
    expect(fw).toBeGreaterThan(Math.max(...bg.map((r) => r[0]! + r[2]!)) - Math.min(...bg.map((r) => r[0]!)));
    expect(anchor).toBe(e); // 角丸の部品の番号は、文字の枠をつなぎ先にする（spec では番号につながない）
    expect(d.warnings).toEqual([]);

    const o = deck((d, s) => {
      e = d.num(s, { n: 1, cx: 2, cy: 2 })!;
      anchor = d.anchor;
    });
    const h = shapes(o.reqs);
    const [ring] = h.kids.get(h.top(e))!.filter((i) => i !== e);
    expect(h.kind.get(ring!)).toBe("ELLIPSE");
    expect(anchor).toBe(ring!);
  });

  test("Deck.card は背景・見出し・本文を 1 つのグループにし、つなぎ先は背景の四角", () => {
    let a = "";
    const d = deck((d, s) => {
      d.card(s, { x: 1, y: 1, w: 3, head: "見出し", body: "本文" });
      a = d.anchor!;
    });
    const g = shapes(d.reqs);
    const texts = d.reqs.filter((r) => r.insertText).map((r) => r.insertText.objectId as string).filter((i) => g.parent.has(i));
    expect(texts).toHaveLength(2);
    expect(new Set([a, ...texts].map(g.top)).size).toBe(1);
    expect(transparent(d.reqs, a) && !texted(d.reqs, a)).toBe(true);
    expect(g.at.get(a)!.slice(0, 3)).toEqual([1, 1, 3]);
  });

  test("空の文字で塗りも線もない text のあと、つなぎ先は null", () => {
    deck((d, s) => {
      d.box(s, { x: 1, y: 1, w: 2, h: 1, fill: "F0F0F0" });
      expect(d.text(s, { x: 1, y: 1, w: 2, h: 1, parts: "" })).toBeNull();
      expect(d.anchor).toBeNull();
    });
  });
});

describe("spec", () => {
  const load = async (body: unknown[]) => {
    const dir = mkdtempSync(join(tmpdir(), "kumu-group-"));
    writeFileSync(join(dir, "p.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "t", body }));
    const l = await loadDeck(join(dir, "p.json"), { copyright: "© Example", company: "Example", run: "r0", assetsDirs: [join(root, "fixtures/assets")] });
    return { reqs: l.requests, g: shapes(l.requests), warnings: l.deck.warnings };
  };
  const connections = (reqs: Dict[]) => reqs.flatMap((r) => {
    const p = r.updateLineProperties?.lineProperties;
    return p?.startConnection ? [[p.startConnection.connectedObjectId, p.endConnection.connectedObjectId] as [string, string]] : [];
  });

  test("囲みと子を別々に接続し、端をずらした折れ線は接続点に吸着させない", async () => {
    const { reqs } = await load([{ type: "frame", h: 3, items: [
      { type: "group", id: "cluster", x: 0, y: 0, w: 3, h: 2, items: [
        { type: "box", id: "api", x: 0.5, y: 0.5, w: 2, h: 1, borderColor: "RULE" }] },
      { type: "box", id: "db", x: 6, y: 0, w: 2, h: 2, borderColor: "RULE" },
      { type: "arrow", from: "db", to: "cluster" },
      { type: "arrow", from: "api", to: "db" },
      { type: "arrow", from: "api.right", to: "db.left", fromOffset: -0.25, toOffset: 0.5 }] }]);
    const links = connections(reqs);
    expect(links).toHaveLength(2);
    expect(links[0]![0]).not.toBe(links[1]![0]);
    expect(reqs.filter(r => r.updateLineProperties && r.updateLineProperties.lineProperties.endArrow !== "NONE")).toHaveLength(3);
  });

  for (const [mark, v] of [["icon", "tabler:database"], ["num", 1], ["image", "asset:gcp/bigquery.png"]] as const)
    test(`印のあるカード（${mark}）: 背景・印・見出し・本文が 1 つのグループに入り、矢印はカードのつなぎ先につなぐ`, async () => {
      const { reqs, g } = await load([{ type: "row", items: [
        { type: "card", id: "a", [mark]: v, title: "見出し", text: "本文" },
        { type: "card", id: "b", title: "次", text: "本文" }] },
      { type: "arrow", from: "a", to: "b" }]);
      const [[a]] = connections(reqs) as [[string, string]];
      const card = g.top(a);
      const ins = g.leaves(card);
      expect(ins.filter((i) => texted(reqs, i))).toHaveLength(mark === "num" ? 3 : 2);
      if (mark !== "num") expect(reqs.some((r) => r.createImage && g.top(r.createImage.objectId) === card)).toBe(true);
      expect(transparent(reqs, a) && !texted(reqs, a)).toBe(true);
    });

  for (const [name, arrow] of [["まっすぐ", {}], ["辺の指定", { from: "a.right", to: "b.left" }], ["折れ線", { route: "bent" }]] as const)
    test(`余白のある左寄せの tag と text の間の矢印（${name}）は、箱と同じ大きさの図形につなぐ`, async () => {
      const { reqs, g } = await load([{ type: "frame", h: 2, items: [
        { type: "tag", id: "a", text: "a", x: 0, y: 0, w: 1.5, h: 0.8, align: "left" },
        { type: "text", id: "b", text: "b", x: 3, y: 1, w: 1.5, h: 0.8, backgroundColor: "PANEL" },
        { type: "arrow", from: "a", to: "b", ...arrow }] }]);
      const c = connections(reqs);
      expect(c).toHaveLength(1);
      for (const id of c[0]!) {
        expect(g.kids.has(id)).toBe(false);
        expect(texted(reqs, id)).toBe(false);
        expect(g.at.get(id)![2]).toBeCloseTo(1.5, 4);
      }
    });
});
