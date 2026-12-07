// composer（組み方）。ページの装飾と JSON の部品を組み込みの JSON へ書き換えてから、今と同じ道で組む（skills/kumu-slides-composers/references/api.md）。
import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileDeck } from "../src/compile-deck.ts";
import { defineComposer, resolveComposer, SCHEMA_TYPES, type BuiltinElementJson, type Composer, type PageChrome } from "../src/composer.ts";
import { loadDeck, presentationOf } from "../src/engine.ts";
import { lint } from "../src/lint.ts";
import { specWhere } from "../src/spec/files.ts";

const o = { copyright: "c", run: "r0" };
const page = (body: unknown[], extra: Record<string, unknown> = {}) => ({ apiVersion: "slides/v1", kind: "page", title: "t", ...extra, body });
const load = (body: unknown[], composer?: string | Composer, extra: Record<string, unknown> = {}) => loadDeck([page(body, extra)], { ...o, ...(composer === undefined ? {} : { composer }) });
const els = async (body: unknown[], composer?: string | Composer) => (await load(body, composer)).deck.resolved[0]!.els as Record<string, any>[];

const square = defineComposer({
  name: "acme-square",
  quiet: ["slides-visual-018"],
  components: {
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    text: { expand: (e) => (e.backgroundColor && !e.shape ? { ...e, shape: "rectangle" } : e) },
  },
});

const parts = defineComposer({
  name: "acme-parts",
  components: {
    callout: {
      schema: { required: { text: "markup" }, optional: { tone: ["info", "warn"] } },
      expand: (e) => ({ type: "text", text: e.text, backgroundColor: e.tone === "warn" ? "ACCENT" : "PANEL" }),
    },
    // 箱にだけ id を書き、矢印を箱につなぐ
    note: {
      schema: { required: { text: "markup" } },
      expand: (e) => ({ type: "frame", h: e.h ?? 1, items: [
        { type: "box", id: e.id, x: 0, y: 0, w: 4, h: 1, backgroundColor: "PANEL" },
        { type: "icon", icon: "tabler:info-circle", x: 0.2, y: 0.3, size: 0.4 },
        { type: "text", x: 0.8, y: 0.2, w: 3, h: 0.6, text: e.text },
      ] }),
    },
    // 見出しを先頭に足し、利用者の items をその後ろに並べる
    panel: {
      schema: { required: { title: "string", items: "elements" }, optional: { size: "positiveNumber" } },
      expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: e.size ?? 14, bold: true }, ...e.items] }),
    },
  },
});

test("既定（default）と、composer を渡さないときは同じ要求を組む", async () => {
  const body = [{ type: "box", backgroundColor: "PANEL", h: 1 }, { type: "card", title: "見出し", text: "本文" }];
  expect((await load(body, "default")).requests).toEqual((await load(body)).requests);
  expect((await load(body)).deck.composer).toBe("default");
});

test("書いていないキーを埋めて既定を変える。書いたキーは利用者の値が勝つ", async () => {
  const [box, text, round] = await els([{ type: "box", backgroundColor: "PANEL", h: 1 }, { type: "text", text: "札", backgroundColor: "PANEL" }, { type: "box", backgroundColor: "PANEL", h: 1, shape: "round-rectangle" }], square);
  expect([box!.kind, text!.kind, round!.kind]).toEqual(["RECTANGLE", "RECTANGLE", "ROUND_RECTANGLE"]);
  expect((await els([{ type: "box", backgroundColor: "PANEL", h: 1 }]))[0]!.kind).toBeUndefined(); // default は Deck の既定（塗りは角丸）のまま
});

test("quiet は、composer で当てはまらない組み込みの決まりの警告だけを止める", async () => {
  const body = [{ type: "box", backgroundColor: "PANEL", h: 1, shape: "rectangle" }];
  expect((await load(body)).deck.warnings.join()).toContain("slides-visual-018");
  expect((await load(body, square)).deck.warnings.join()).not.toContain("slides-visual-018");
});

test("高さの変わる既定も、測る高さと置く位置に同じに効く", async () => {
  const big = defineComposer({ name: "big-text", components: { text: { expand: (e) => ({ fontSize: 18, ...e }) } } });
  const body = [{ type: "text", text: "一行目の文\n二行目の文\n三行目の文" }, { type: "text", text: "下の部品" }];
  const [a, b] = await els(body), [a2, b2] = await els(body, big);
  expect(a2!.size).toBe(18);
  expect(b2!.y - a2!.y).toBeGreaterThan(b!.y - a!.y); // 大きくした字の分だけ、下の部品が下がる
  expect(b2!.y).toBeGreaterThanOrEqual(a2!.y + a2!.h); // 重ならない
});

test("新しい部品は今の部品に書き換わり、id・x・y・w・h は頂上に移る", async () => {
  const frame = (el: Record<string, unknown>) => [{ type: "frame", h: 2, items: [{ id: "a", x: 1, y: 0.5, w: 3, h: 1, ...el }] }];
  expect(await els(frame({ type: "callout", text: "注意", tone: "warn" }), parts)).toEqual(await els(frame({ type: "text", text: "注意", backgroundColor: "ACCENT" })));
  const [r0, r1] = await els([{ type: "row", items: [{ type: "callout", text: "左", w: 2 }, { type: "callout", text: "右" }] }], parts);
  expect(r0!.w).toBe(2);
  expect(r1!.w).toBeGreaterThan(2);
  const [s] = await els([{ type: "stack", items: [{ type: "callout", text: "高さ", h: 1.5 }] }], parts);
  expect(s!.h).toBe(1.5);
});

test("矢印は、書き換えた木の id の部品につながる（まっすぐ・辺・折れ線・U 字）", async () => {
  const arrow = async (a: Record<string, unknown>) => (await els([{ type: "callout", id: "a", text: "注意" }, { type: "note", id: "b", text: "メモ" }, { type: "arrow", ...a }], parts)).find((e) => e.call === "arrow")!;
  expect((await arrow({ from: "a", to: "b" })).link).toBeTruthy();
  expect((await arrow({ from: "a.bottom", to: "b.top" })).link).toEqual(["spec[0].body[0]", "bottom", "spec[0].body[1].items[0]", "top"]);
  expect((await arrow({ from: "a", to: "b", route: "bent" })).link).toBeTruthy();
  expect((await els([{ type: "row", items: [{ type: "callout", id: "a", text: "左" }, { type: "callout", id: "b", text: "右" }] }, { type: "arrow", from: "a.bottom", to: "b.bottom" }], parts))
    .some((e) => e.call === "arrow")).toBe(true);
});

test("頂上の frame に同じ id は付かず、id を 2 つに書けば止める。つながらない部品はまっすぐの矢印だけ", async () => {
  await expect(load([{ type: "note", id: "b", text: "メモ" }], parts)).resolves.toBeTruthy(); // 箱と frame の重複で止まらない
  const twice = defineComposer({ name: "twice", components: { pair: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "stack", items: [{ type: "tag", id: e.id, text: e.text }, { type: "tag", id: e.id, text: e.text }] }) } } });
  await expect(load([{ type: "pair", id: "p", text: "札" }], twice)).rejects.toThrow("id「p」を 2 つの部品に書いた");
  const plain = defineComposer({ name: "plain", components: { words: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text }) } } });
  const body = (a: Record<string, unknown>) => [{ type: "words", id: "a", text: "上" }, { type: "card", id: "b", title: "下" }, { type: "arrow", from: "a", to: "b", ...a }];
  await expect(load(body({}), plain)).resolves.toBeTruthy();
  await expect(load(body({ route: "bent" }), plain)).rejects.toThrow("両端を id でつなげる部品");
});

test("生まれた部品の誤りは元の部品を指し、動いた利用者の部品は元の場所を指す", async () => {
  const bad = defineComposer({ name: "bad-panel", extends: parts, components: { panel: { expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: -1 }, ...e.items] }) } } });
  const ours = (await compileDeck(page([{ type: "panel", title: "見出し", items: [{ type: "text", text: "x" }] }]), { copyright: "c", composer: bad })).diagnostics[0]!;
  expect(ours.path).toBe("/body/0"); // 生まれた見出しの items[0] を、元の items[0]（利用者の text）と取り違えない
  expect(ours.message).toContain("panel を書き換えた部品の items[0]");
  const theirs = (await compileDeck(page([{ type: "panel", title: "見出し", items: [{ type: "text", text: "x", bogus: 1 }] }]), { copyright: "c", composer: parts })).diagnostics[0]!;
  expect(theirs.path).toBe("/body/0/items/0/bogus"); // 書き換えた木では items[1] にいるが元のキー位置を指す
  expect(theirs.origin?.pointer).toBe("/body/0/items/0/bogus");
  expect(theirs.message).toStartWith("spec.body[0].items[0]（text）");
});

test("返した頂上が別の id を持っていても、元の id を引き継ぐ", async () => {
  const renamed = defineComposer({ name: "preserve-id", components: {
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", id: `${e.id}-target`, text: e.text, backgroundColor: "PANEL" }) },
  } });
  const body = (from: string) => [{ type: "callout", id: "a", text: "上" }, { type: "callout", id: "b", text: "下" }, { type: "arrow", from, to: "b", route: "bent" }];
  expect((await els(body("a"), renamed)).find((e) => e.call === "arrow")!.link).toBeTruthy();
  await expect(load(body("a-target"), renamed)).rejects.toThrow("id「a-target」の部品がない");
});

test("viewer の odPath も元の部品を指す", async () => {
  const c = await compileDeck(page([{ type: "panel", title: "見出し", items: [{ type: "text", text: "利用者の文" }] }]), { copyright: "c", composer: parts });
  const paths: string[] = [];
  const walk = (e: any): void => {
    if (e?.odPath && e.shape?.text) paths.push(`${e.odPath} ${e.shape.text.textElements.map((t: any) => t.textRun?.content ?? "").join("").trim()}`);
    if (e && typeof e === "object") for (const v of Object.values(e)) for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x === "object") walk(x);
  };
  walk(c.presentation!.slides![0]);
  expect(paths).toContain("/body/0 見出し");
  expect(paths).toContain("/body/0/items/0 利用者の文");
});

test("書き換えた親の中で位置が変わらない子も、診断と odPath が元の子を指す", async () => {
  const composer = defineComposer({ name: "stationary-child", components: {
    stack: { expand: (e) => ({ gap: 0.2, ...e }) },
    panel: { schema: { required: { items: "elements" } }, expand: (e) => ({ type: "stack", items: e.items }) },
  } });
  for (const type of ["stack", "panel"]) {
    const input = (extra = {}) => page([{ type, items: [{ type: "text", text: "元の子", ...extra }] }]);
    const bad = await compileDeck(input({ bogus: 1 }), { copyright: "c", composer });
    expect(bad.diagnostics[0]!.path).toBe("/body/0/items/0/bogus");
    expect(bad.diagnostics[0]!.origin?.pointer).toBe("/body/0/items/0/bogus");
    expect(bad.diagnostics[0]!.message).toStartWith("spec.body[0].items[0]（text）");
    const good = await compileDeck(input(), { copyright: "c", composer });
    expect(JSON.stringify(good.presentation)).toContain('"odPath":"/body/0/items/0"');
  }
});

test("同じ種類を返すと継いだ composer、最後は組み込みが受け取り、書き換えは回り続けない", async () => {
  const base = defineComposer({ name: "base", components: { box: { expand: (e) => ({ backgroundColor: "PANEL", ...e }) } } });
  const child = defineComposer({ name: "child", extends: base, components: { box: { expand: (e) => ({ shape: "rectangle", ...e }) } } });
  expect(await els([{ type: "box", h: 1 }], child)).toEqual(await els([{ type: "box", h: 1, shape: "rectangle", backgroundColor: "PANEL" }]));
  const loop = defineComposer({ name: "loop", components: {
    card: { expand: (e) => ({ type: "callout", text: e.title }) },
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "card", title: e.text }) },
  } });
  expect((await els([{ type: "card", title: "回る" }], loop))[0]!.call).toBe("card");
});

test("部品 1 つのファイルも書き換える", async () => {
  const l = await loadDeck({ apiVersion: "slides/v1", kind: "element", type: "callout", text: "注意" }, { ...o, composer: parts });
  expect((l.deck.resolved[0]!.els as any[])[0].call).toBe("text");
});

test("元の部品を子にして包んでも止まり、別の元の子には独立して既定がかかる", async () => {
  const base = defineComposer({ name: "wrapped-base", components: { text: { expand: (e) => ({ ...e, fontSize: 18 }) } } });
  const wrapped = defineComposer({ name: "wrapped", extends: base, components: {
    stack: { expand: (e) => ({ type: "stack", items: [e] }) },
    text: { expand: (e) => ({ type: "stack", items: [e] }) },
  } });
  const words = [{ type: "text", text: "上" }, { type: "text", text: "下" }];
  const actual = await els([{ type: "stack", items: words }], wrapped);
  const expected = await els([{ type: "stack", items: words.map((e) => ({ ...e, fontSize: 18 })) }]);
  const drawing = (items: Record<string, any>[]) => items.map(({ loc, ...e }) => e);
  expect(drawing(actual)).toEqual(drawing(expected));
});

test("継承先で必須キーを使い切ってから、継いだ部品に渡せる", async () => {
  const base = defineComposer({ name: "tone-base", components: {
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text }) },
  } });
  const child = defineComposer({ name: "tone-child", extends: base, components: {
    callout: { schema: { required: { text: "markup", tone: ["info", "warn"] } }, expand: ({ tone, ...e }) => ({ ...e, text: `${tone}: ${e.text}` }) },
  } });
  expect(await els([{ type: "callout", text: "注意", tone: "warn" }], child)).toEqual(await els([{ type: "text", text: "warn: 注意" }]));
  await expect(load([{ type: "callout", text: "注意" }], child)).rejects.toThrow("tone がない");
  const redirected = defineComposer({ name: "redirected", extends: child, components: {
    notice: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "callout", text: e.text }) },
  } });
  await expect(load([{ type: "notice", text: "注意" }], redirected)).rejects.toThrow("tone がない");
});

test("型の名前と組み込みの部品のキーは tsc でも確かめ、継いだ側が使うキーを付けた返り値は通す", async () => {
  const typed = {
    name: "typed",
    components: {
      callout: { schema: { required: { text: "markup" }, optional: { tone: ["info", "warn"] as const, size: "positiveNumber", kind: ["a", "b"] } }, expand: (e) => ({ type: "text", text: e.text, fontSize: 12 }) satisfies BuiltinElementJson },
      // @ts-expect-error 知らない型の名前
      oops: { schema: { required: { text: "string!" } }, expand: (e) => e },
      // @ts-expect-error slides/v1 の中の名前
      legacy: { schema: { required: { text: "md" } }, expand: (e) => e },
    },
  } satisfies Composer;
  expect(Object.keys(typed.components)).toEqual(["callout", "oops", "legacy"]);
  ({ type: "text", text: "a", fontSize: 12, w: 2, raw: { zebra: false } }) satisfies BuiltinElementJson;
  ({ type: "frame", items: [], h: 1 }) satisfies BuiltinElementJson;
  ({ type: "text", text: "a", align: "center", valign: "middle", shape: "round-rectangle", backgroundColor: "ACCENT" }) satisfies BuiltinElementJson;
  ({ type: "num", num: 1, size: "xsmall", shape: "round-rectangle" }) satisfies BuiltinElementJson;
  ({ type: "tag", text: "a", w: "fit" }) satisfies BuiltinElementJson;
  ({ type: "stat", value: 1, shape: "rectangle" }) satisfies BuiltinElementJson;
  ({ type: "code", code: "x", shape: "rectangle" }) satisfies BuiltinElementJson;
  ({ type: "gantt", periods: ["1月"], rows: [{ name: "a" }], shape: "rectangle" }) satisfies BuiltinElementJson;
  // @ts-expect-error 横の寄せの書き間違い
  ({ type: "text", text: "a", align: "centre" }) satisfies BuiltinElementJson;
  // @ts-expect-error 縦の寄せの書き間違い
  ({ type: "text", text: "a", valign: "center" }) satisfies BuiltinElementJson;
  // @ts-expect-error 輪郭は JSON の名前で書く
  ({ type: "box", shape: "round_rectangle" }) satisfies BuiltinElementJson;
  // @ts-expect-error 番号の輪郭は JSON の名前で書く
  ({ type: "num", num: 1, shape: "round_rectangle" }) satisfies BuiltinElementJson;
  // @ts-expect-error 番号にない大きさ
  ({ type: "num", num: 1, size: "huge" }) satisfies BuiltinElementJson;
  // @ts-expect-error 色の役割の書き間違い
  ({ type: "text", text: "a", backgroundColor: "ACENT" }) satisfies BuiltinElementJson;
  // @ts-expect-error fit は tag の幅だけ
  ({ type: "box", w: "fit" }) satisfies BuiltinElementJson;
  // @ts-expect-error 書き間違えたキー
  ({ type: "text", text: "a", fontSzie: 12 }) satisfies BuiltinElementJson;
  // @ts-expect-error 要るキーがない
  ({ type: "text" }) satisfies BuiltinElementJson;
  // @ts-expect-error icon に w はない
  ({ type: "icon", icon: "x", w: 1 }) satisfies BuiltinElementJson;
  // @ts-expect-error 組み込みにない種類
  ({ type: "callout", text: "a" }) satisfies BuiltinElementJson;
  // 継いだ composer が text に足した tone を付けて返す（satisfies を付けなければ通る）
  const base = defineComposer({ name: "tone-text", components: { text: { schema: { optional: { tone: ["info", "warn"] } }, expand: ({ tone, ...e }) => ({ ...e, ...(tone === "warn" ? { backgroundColor: "ACCENT_SOFT" } : {}) }) } } });
  const child = defineComposer({ name: "tone-note", extends: base, components: { note: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text, tone: "warn" }) } } });
  expect(await els([{ type: "note", text: "注意" }], child)).toEqual(await els([{ type: "text", text: "注意", backgroundColor: "ACCENT_SOFT" }]));
});

test("ctx は元の場所とテーマの値と章を渡し、warn は場所を付けて組むときの警告に出す", async () => {
  let seen: unknown;
  const d = defineComposer({ name: "warns", components: { callout: { schema: { required: { text: "markup" } }, expand: (e, ctx) => {
    seen = [ctx.loc, ctx.theme.cornerRadius, ctx.theme.colors.ACCENT, ctx.chapter];
    ctx.warn("短くする");
    return { type: "text", text: e.text };
  } } } });
  const l = await load([{ type: "callout", text: "注意" }], d);
  expect(seen).toEqual(["spec[0].body[0]", 0.1, expect.stringMatching(/^[0-9A-F]{6}$/i), null]);
  expect(l.deck.warnings.join()).toContain("spec[0].body[0]（callout）: 短くする");
});

test("composer の誤りを、どの composer のどこかを付けて知らせる", async () => {
  expect(() => defineComposer({ name: "default" })).toThrow("組み込みの composer の名前と同じにできない");
  expect(() => defineComposer({ name: "sharp" })).toThrow("組み込みの composer の名前と同じにできない");
  expect(() => defineComposer({ name: "x y" })).toThrow("name は英数字で始まる");
  expect(() => defineComposer({ name: "x", quiet: ["slides-visual-999"] })).toThrow("quiet に書けるのは");
  expect(() => defineComposer({ name: "x", page: {} as never })).toThrow("page: expand(p, ctx) を書く");
  expect(() => defineComposer({ name: "x", page: { expand: (p: PageChrome) => p, extra: 1 } as never })).toThrow("page: 知らないキー extra");
  expect(() => defineComposer({ name: "x", components: { callout: { expand: (e) => e } } })).toThrow("新しい部品には schema を書く");
  expect(() => defineComposer({ name: "x", components: { text: { expand: (e) => e, schema: { required: { tone: "string" } } } } })).toThrow("optional に書く");
  const typed = (ty: unknown) => () => defineComposer({ name: "x", components: { text: { expand: (e) => e, schema: { optional: { tone: ty as "string" } } } } });
  expect(typed("nope")).toThrow('"nope" は型の名前ではない');
  expect(typed("positivNumber")).toThrow("近いもの: positiveNumber");
  expect(typed("md")).toThrow("近いもの: markup"); // slides/v1 の中の名前は書けない
  expect(typed("fills")).toThrow('"fills" は型の名前ではない');
  await expect(load([], "nope")).rejects.toThrow("composer「nope」はない");
  await expect(load([{ type: "callout", text: "注意", tone: "loud" }], parts)).rejects.toThrow("spec[0].body[0]（callout）.tone");
  await expect(load([{ type: "callout" }], parts)).rejects.toThrow("text がない");
  const thrown = defineComposer({ name: "thrown", components: { callout: { schema: { required: { text: "markup" } }, expand: () => { throw new Error("壊れた"); } } } });
  await expect(load([{ type: "callout", text: "注意" }], thrown)).rejects.toThrow("composer「thrown」の expand が止まった（壊れた）");
  const nothing = defineComposer({ name: "nothing", components: { callout: { schema: { required: { text: "markup" } }, expand: () => null as never } } });
  await expect(load([{ type: "callout", text: "注意" }], nothing)).rejects.toThrow("expand は部品（{\"type\": …}）を返す");
});

test("今の部品に足したキーは型を確かめ、書き換えた後に残れば止める", async () => {
  const toned = defineComposer({ name: "toned", components: { text: { schema: { optional: { tone: ["info", "warn"], ink: "color" } }, expand: ({ tone, ink, ...e }) => ({ ...e, ...(tone === "warn" ? { backgroundColor: "ACCENT_SOFT" } : {}), ...(ink ? { borderColor: ink } : {}) }) } } });
  expect(await els([{ type: "text", text: "注意", tone: "warn", ink: "ACCENT" }], toned)).toEqual(await els([{ type: "text", text: "注意", backgroundColor: "ACCENT_SOFT", borderColor: "ACCENT" }]));
  await expect(load([{ type: "text", text: "注意", ink: "RED" }], toned)).rejects.toThrow("composer「toned」が足したキー");
  const leaky = defineComposer({ name: "leaky", components: { text: { schema: { optional: { tone: "string" } }, expand: (e) => ({ ...e, bold: true }) } } });
  await expect(load([{ type: "text", text: "注意", tone: "x" }], leaky)).rejects.toThrow("足したキー tone が、書き換えた後に残った");
});

test("schema と早見表に composer の部品と足したキーを入れ、composer がなければ今と同じ", async () => {
  const { specBrief, specSchema } = await import("../src/spec/schema.ts");
  expect(specSchema(resolveComposer(undefined).schemas)).toEqual(specSchema());
  const toned = defineComposer({ name: "toned2", extends: parts, components: { text: { schema: { optional: { tone: ["info", "warn"] } }, expand: ({ tone: _, ...e }) => e } } });
  const { schemas } = resolveComposer(toned);
  const s = specSchema(schemas) as any;
  expect(s.$defs.el_callout.required).toEqual(["type", "text"]);
  expect(s.$defs.el_callout.properties.tone).toEqual({ enum: ["info", "warn"] });
  expect(s.$defs.el_text.properties.tone).toEqual({ enum: ["info", "warn"] });
  expect(s.$defs.element.oneOf).toContainEqual({ $ref: "#/$defs/el_callout" });
  const brief = specBrief(schemas);
  expect(brief).toContain("## composer の部品");
  expect(brief).toContain("callout: text*");
  expect(brief).toContain("text に足したキー: tone");
});

test("schema の型は読める名前で書き、0 を書けるかは数の型で決まる", async () => {
  const types = { text: "markup", items: "elements", label: "string", pad: "nonNegativeNumber", size: "positiveNumber", tilt: "number",
    count: "integer", step: "positiveInteger", bold: "boolean", fill: "color", tags: "strings" } as const;
  expect(new Set(Object.values(types)).size).toBe(Object.keys(SCHEMA_TYPES).length);
  const { text, items, ...optional } = types;
  const d = defineComposer({ name: "acme-pad", components: { pad: {
    schema: { required: { text, items }, optional },
    expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.text, padding: e.pad, backgroundColor: e.fill }, ...e.items] }),
  } } });
  const el = { type: "pad", text: "**x**", items: [{ type: "text", text: "y" }], label: "l", pad: 0, size: 1, tilt: -1, count: -2, step: 1, bold: true, fill: "ACCENT", tags: ["a"] };
  expect((await els([el], d))[0]!.call).toBe("text");
  expect((await els([{ ...el, tilt: 0 }], d))[0]!.call).toBe("text");
  const { specBrief } = await import("../src/spec/schema.ts");
  const brief = specBrief(resolveComposer(d).schemas);
  expect(brief).toContain("tilt（数（0・負も書ける））");
  expect(brief).toContain("pad（0 以上の数）");
  await expect(load([{ ...el, size: 0 }], d)).rejects.toThrow("spec[0].body[0]（pad）.size: 0 は書けない（0 より大きい数）");
  await expect(load([{ ...el, pad: -0.1 }], d)).rejects.toThrow("spec[0].body[0]（pad）.pad: -0.1 は書けない（0 以上の数）");
  await expect(load([{ ...el, fill: "RED" }], d)).rejects.toThrow("spec[0].body[0]（pad）.fill");
});

test("CLI の --composer は、組み込みの名前かモジュールのパスを読む", async () => {
  const { main } = await import("../src/cli.ts");
  const dir = mkdtempSync(join(tmpdir(), "od-composer-"));
  try {
    const deck = join(dir, "p1.json"), mod = join(dir, "square.mjs");
    writeFileSync(deck, JSON.stringify(page([{ type: "box", backgroundColor: "PANEL", h: 1 }])));
    writeFileSync(mod, 'export default { name: "cli-square", components: { box: { expand: (e) => ({ shape: "rectangle", ...e }) } } };\n');
    const shapes = async (...args: string[]) => {
      const logs: string[] = [], log = console.log;
      console.log = (s: string) => void logs.push(s);
      try {
        await main(["requests", deck, "--copyright", "c", ...args]);
      } finally {
        console.log = log;
      }
      return (JSON.parse(logs.join("\n")) as any[]).filter((r) => r.createShape).map((r) => r.createShape.shapeType);
    };
    expect(await shapes()).toContain("ELLIPSE"); // 角丸は、隅の円と十字の四角で組む
    expect(await shapes("--composer", mod)).not.toContain("ELLIPSE");
    expect(await shapes("--composer", "sharp")).not.toContain("ELLIPSE");
    const typed = join(dir, "square.ts"); // 型付きのモジュールもそのまま渡せる。型だけの import は消えるので、kumu を入れていないフォルダでも動く
    writeFileSync(typed, 'import type { Composer, ElementJson } from "@mats16/kumu/compile";\nconst square = (e: ElementJson): ElementJson => ({ shape: "rectangle", ...e });\nexport default { name: "ts-square", components: { box: { expand: square } } } satisfies Composer;\n');
    expect(await shapes("--composer", typed)).toEqual(await shapes("--composer", mod));
    writeFileSync(join(dir, "lost.mjs"), 'import { defineComposer } from "@mats16/kumu/compile";\nexport default defineComposer({ name: "lost" });\n');
    await expect(shapes("--composer", join(dir, "lost.mjs"))).rejects.toThrow("@mats16/kumu が見えない");
    expect(await shapes("--composer", "default")).toEqual(await shapes());
    await expect(shapes("--composer", "nope")).rejects.toThrow("--composer nope: 組み込みの composer にない");
    await expect(shapes("--composer", join(dir, "none.mjs"))).rejects.toThrow("ファイルがない");
    writeFileSync(join(dir, "empty.mjs"), "export const x = 1;\n");
    await expect(shapes("--composer", join(dir, "empty.mjs"))).rejects.toThrow("composer を export していない");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("書き換えは入力を一度だけ読み、文節収集と本組版で共有する。警告も一度だけ出す", async () => {
  const seen: string[] = [];
  const composer = defineComposer({ name: "once", components: { text: { expand: (e, ctx) => {
    seen.push(ctx.loc);
    ctx.warn("一度だけの警告");
    return e;
  } } } });
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const file of [false, true]) {
      seen.length = 0;
      error.mockClear();
      const input = page([{ type: "stack", items: [{ type: "text", text: "日本語の段落を一度だけ書き換える" }] }]);
      const l = await loadDeck(file ? "once.json" : input, { ...o, composer, files: { "once.json": JSON.stringify(input) } });
      expect(seen).toEqual([`${file ? `${process.cwd()}/once.json` : "spec"}.body[0].items[0]`]);
      expect(l.deck.warnings.filter((w) => w.includes("一度だけの警告"))).toHaveLength(1);
      expect(error.mock.calls.filter((args) => args.join().includes("一度だけの警告"))).toHaveLength(1);
      if (file) {
        expect(l.deck.readFiles).toHaveLength(1);
        expect(l.deck.pageFiles[l.deck.slides[0]!]).toBe(`${process.cwd()}/once.json`);
      }
    }
    seen.length = 0;
    await loadDeck({ apiVersion: "slides/v1", kind: "element", type: "text", text: "再実行" }, { ...o, composer });
    expect(seen).toEqual(["spec.body[0]"]);
  } finally { error.mockRestore(); }
});

test("組み込みの追加キーは継承を通じて合成し、重なった型は子が勝つ", async () => {
  const { specSchema, specBrief } = await import("../src/spec/schema.ts");
  const seen: string[] = [];
  const base = defineComposer({ name: "optional-base", components: { text: {
    schema: { optional: { tone: ["info", "warn"], emphasis: ["weak"] } },
    expand: ({ tone, emphasis, ...e }) => { seen.push("base"); return { ...e, text: `${tone}/${emphasis}: ${e.text}` }; },
  } } });
  const child = defineComposer({ name: "optional-child", extends: base, components: { text: {
    schema: { optional: { weight: "positiveNumber", emphasis: ["strong"] } },
    expand: ({ weight, ...e }) => { seen.push("child"); return { ...e, fontSize: weight ?? 18 }; },
  } } });
  const leaf = defineComposer({ name: "optional-leaf", extends: child, components: { text: {
    schema: { optional: { italicNote: "string" } }, expand: ({ italicNote, ...e }) => e,
  } } });
  const body = { type: "text", text: "注意", tone: "warn", weight: 19, emphasis: "strong", italicNote: "注" };
  const actual = await els([body], leaf);
  expect(actual[0]!.parts).toBe("warn/strong: 注意");
  expect(actual[0]!.size).toBe(19);
  expect(seen).toEqual(["child", "base"]);
  for (const bad of [{ tone: "invalid" }, { emphasis: "weak" }, { weight: -1 }, { italicNote: 1 }]) {
    seen.length = 0;
    await expect(load([{ ...body, ...bad }], leaf)).rejects.toThrow("composer「optional-leaf」が足したキー");
    expect(seen).toEqual([]);
  }
  const schemas = resolveComposer(leaf).schemas;
  const props = specSchema(schemas).$defs.el_text.properties;
  expect(props.tone.enum).toEqual(["info", "warn"]);
  expect(props.emphasis.enum).toEqual(["strong"]);
  expect(props.weight).toBeDefined();
  expect(props.italicNote).toBeDefined();
  expect(specBrief(schemas)).toContain("tone");
});

test("展開で止まっても一度だけ呼び、次のコンパイルでやり直せる", async () => {
  let calls = 0;
  const composer = defineComposer({ name: "retry-expand", components: { text: { expand: (e) => {
    calls++;
    if (e.text === "失敗") throw new Error("展開できない");
    return e;
  } } } });
  const bad = await compileDeck(page([{ type: "text", text: "失敗" }]), { copyright: "c", composer });
  expect(calls).toBe(1);
  expect(bad.diagnostics[0]!.path).toBe("/body/0");
  expect(bad.diagnostics[0]!.message).toContain("展開できない");
  const good = await compileDeck(page([{ type: "text", text: "成功" }]), { copyright: "c", composer });
  expect(calls).toBe(2);
  expect(good.presentation).not.toBeNull();
});

test("テーマの既定の領域も部品を一度だけ展開し、ページの上書き・空の領域は展開しない", async () => {
  let calls = 0;
  const composer = defineComposer({ name: "theme-parts", extends: square, components: {
    callout: { schema: { required: { text: "markup" } }, expand: (e, ctx) => {
      calls++;
      ctx.warn("テーマの注意");
      return { type: "stack", items: [{ type: "text", text: e.text }, { type: "box", h: 0.2, backgroundColor: "ACCENT" }] };
    } },
  } });
  const content = [{ type: "callout", text: "既定の中身" }];
  const theme = { apiVersion: "slides/v1", kind: "theme", pageLayouts: { page: { areas: {
    logo: { x: 1, y: 2, w: 3, h: 2, content },
  } } } };
  const opts = { ...o, theme: "acme", themeFiles: ["/w/acme.json"], files: { "/w/acme.json": JSON.stringify(theme) }, composer };
  const input = [{ title: "一" }, { title: "二" }, { title: "三", areas: { logo: [{ type: "text", text: "置換" }] } }, { title: "四", areas: { logo: [] } }];
  const l = await loadDeck(input, opts);
  expect(calls).toBe(1); // 文節の収集・本組版と、同じ版面の別ページで使い回す
  const resolved = l.deck.resolved.map((p) => p.els);
  expect(resolved[0]).toEqual(resolved[1]);
  expect(resolved[0].find((e: any) => e.call === "box").kind).toBe("RECTANGLE");
  expect(resolved[2].filter((e: any) => e.call === "text").map((e: any) => e.text)).toHaveLength(1);
  expect(resolved[3]).toEqual([]);
  expect(l.deck.warnings.filter((w) => w.includes("テーマの注意"))).toHaveLength(2);
  expect(l.deck.warnings.join()).toContain("/w/acme.json（theme）.pageLayouts.page.areas.logo.content[0]（callout）");
  const { themeFrom } = await import("../src/theme.ts");
  expect(themeFrom(l.pages).pageLayouts.page.areas.logo.content).toEqual(content);
  calls = 0;
  await loadDeck(input.slice(2), opts);
  expect(calls).toBe(0);
  await loadDeck(input.slice(0, 1), opts);
  expect(calls).toBe(1); // 次のコンパイルには古い展開を残さない
});

test("テーマの部品が生む画像もテーマからパスを解き、生成した部品のエラーは元の場所を指す", async () => {
  const png = new Uint8Array(readFileSync("fixtures/parity/img/light.png"));
  const composer = defineComposer({ name: "theme-images", components: {
    logo: { schema: { required: { src: "string" } }, expand: (e) => ({ type: "stack", items: [{ type: "image", src: e.src }] }) },
    bad: { schema: {}, expand: () => ({ type: "text", text: "本文", fontSize: "誤り" }) },
  } });
  const options = (item: unknown) => ({ ...o, theme: "acme", themeFiles: ["/w/acme.json"], composer, files: {
    "/w/logo.png": png,
    "/w/acme.json": JSON.stringify({ apiVersion: "slides/v1", kind: "theme", pageLayouts: { page: { areas: {
      logo: { x: 1, y: 2, w: 3, h: 2, content: [item] },
    } } } }),
  } });
  const a = await compileDeck({ title: "一" }, options({ type: "logo", src: "logo.png" }));
  expect(a.presentation).not.toBeNull();
  expect(JSON.stringify(a.presentation)).toContain("/w/logo.png");
  const b = await compileDeck({ title: "一" }, options({ type: "bad" }));
  expect(b.presentation).toBeNull();
  expect(b.diagnostics[0]!.message).toContain("/w/acme.json（theme）.pageLayouts.page.areas.logo.content[0]（bad を書き換えた部品");
});

test.each(["page", "cover", "divider"])("%s 系の継承した領域は定義元で一度だけ展開し、上書きした領域は別に扱う", async (kind) => {
  const seen: string[] = [];
  const composer = defineComposer({ name: "inherited", components: {
    callout: { schema: { required: { text: "markup" } }, expand: (e, ctx) => {
      seen.push(ctx.loc);
      ctx.warn("定義元の注意");
      return { type: "text", text: e.text };
    } },
  } });
  const area = (text: string) => ({ x: 1, y: 4, w: 3, h: 1, content: [{ type: "callout", text }] });
  const theme = { apiVersion: "slides/v1", kind: "theme", pageLayouts: {
    alternate: { extends: kind }, own: { extends: kind, areas: { logo: area("別") } },
    [kind]: { areas: { logo: area("共通") } },
  }, ...(kind === "page" ? {} : { [kind]: [{ pageLayout: kind }, { pageLayout: "alternate" }, { pageLayout: "own" }] }) };
  const pg = (i: number) => ({ type: kind, title: "表題", ...(kind === "cover" ? { kicker: "案内" } : {}), ...(kind === "divider" ? { num: "1" } : {}),
    ...(kind === "page" ? { pageLayout: [kind, "alternate", "own"][i] } : { variant: i + 1 }) });
  const l = await loadDeck([pg(1), pg(0), pg(2)], { ...o, theme: "acme", composer,
    themeFiles: ["/w/acme.json"], files: { "/w/acme.json": JSON.stringify(theme) } });
  const root = "/w/acme.json（theme）.pageLayouts.";
  expect(seen).toEqual([`${root}${kind}.areas.logo.content[0]`, `${root}own.areas.logo.content[0]`]);
  const warnings = l.deck.warnings.filter((w) => w.includes("定義元の注意"));
  expect(warnings).toHaveLength(3);
  expect(warnings.join()).not.toContain("pageLayouts.alternate");
});

// ---- PR 2: JSON キー（kicker オブジェクト・shape・badgePlacement）と既存機能 ----

test("新しいキー（kicker オブジェクト・takeaway/code/stat/gantt の shape・badgePlacement）が書いたとおりに描かれる", async () => {
  const shapesOf = (reqs: Record<string, any>[]) => reqs.filter((r) => r.createShape).map((r) => r.createShape.shapeType);
  // 1. kicker: corner（num+text、num のみ、text のみ）と title（num+text）
  const cornerBoth = await compileDeck(page([], { kicker: { num: "02", text: "効果", placement: "corner" }, badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }], badgePlacement: "corner" }), { copyright: "c" });
  expect(cornerBoth.presentation).not.toBeNull();
  const foundPaths: string[] = [];
  const walk = (e: any): void => {
    if (e?.odPath && e.shape?.text) foundPaths.push(`${e.odPath}=${e.shape.text.textElements.map((t: any) => t.textRun?.content ?? "").join("").trim()}`);
    if (e && typeof e === "object") for (const v of Object.values(e)) for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x === "object") walk(x);
  };
  walk(cornerBoth.presentation!.slides![0]);
  expect(foundPaths).toContain("/kicker/num=02");
  expect(foundPaths).toContain("/kicker/text=効果");
  expect(foundPaths).toContain("/badges/0=Beta");
  // specWhere がオブジェクト形式の kicker を文字列として引ける（例外にならない）
  const loaded = await load([], undefined, { kicker: { num: "02", text: "効果", placement: "corner" } });
  expect(specWhere(loaded.deck)("p1: 「効果」")).toBe("（spec[0].kicker.text）");
  expect(specWhere(loaded.deck)("p1: 「02」")).toBe("（spec[0].kicker.num）");
  // title 配置で num+text を書くと半角スペース区切りで描かれる
  const titleObj = await load([], undefined, { kicker: { num: "02", text: "効果", placement: "title" } });
  expect(JSON.stringify(titleObj.requests)).toContain('"text":"02 効果"');
  // corner で num のみ・text のみも通る
  expect((await load([], undefined, { kicker: { num: "00", placement: "corner" } })).deck.slides).toHaveLength(1);
  expect((await load([], undefined, { kicker: { text: "前置き", placement: "corner" } })).deck.slides).toHaveLength(1);

  // 2. takeaway / code / stat / gantt の shape: rectangle は ELLIPSE を使わない（信号の丸を持つ code.title だけ ELLIPSE が 3 個）
  const sqTakeaway = await load([], undefined, { takeaway: { text: "結論", shape: "rectangle" } });
  expect(shapesOf(sqTakeaway.requests)).not.toContain("ELLIPSE");
  const sqStat = await load([{ type: "stat", value: 42, unit: "%", shape: "rectangle" }]);
  expect(shapesOf(sqStat.requests)).not.toContain("ELLIPSE");
  const sqCode = await load([{ type: "code", code: "x = 1", shape: "rectangle" }]);
  expect(shapesOf(sqCode.requests)).not.toContain("ELLIPSE");
  const sqTerm = await load([{ type: "code", title: "sh", code: "$ ls", shape: "rectangle" }]);
  expect(shapesOf(sqTerm.requests).filter((s) => s === "ELLIPSE")).toHaveLength(3); // 信号の丸 3 つだけ
  const sqGantt = await load([{ type: "gantt", periods: ["1月", "2月"], rows: [{ name: "作業", bars: [{ from: 1, to: 2, text: "実装" }] }], shape: "rectangle" }]);
  expect(shapesOf(sqGantt.requests)).not.toContain("ELLIPSE");
  // badgePlacement: corner は四角（ELLIPSE なし）、slot は角丸（ELLIPSE あり）
  const cornerBadge = await load([], undefined, { badges: [{ text: "GA", backgroundColor: "STAGE_GA" }], badgePlacement: "corner" });
  expect(shapesOf(cornerBadge.requests)).not.toContain("ELLIPSE");
  const slotBadge = await load([], undefined, { badges: [{ text: "GA", backgroundColor: "STAGE_GA" }], badgePlacement: "slot" });
  expect(shapesOf(slotBadge.requests)).toContain("ELLIPSE");
});

test("kicker の不正指定（空の corner・text なしの title・cover へのオブジェクト形式）は止まる", async () => {
  await expect(load([], undefined, { kicker: { placement: "corner" } })).rejects.toThrow("kicker");
  await expect(load([], undefined, { kicker: { placement: "corner", text: "", num: "   " } })).rejects.toThrow("kicker");
  await expect(load([], undefined, { kicker: { placement: "title", num: "01" } })).rejects.toThrow("kicker");
  await expect(load([], undefined, { kicker: {} })).rejects.toThrow("kicker");
  await expect(loadDeck([{ apiVersion: "slides/v1", kind: "page", type: "cover", title: "表紙", kicker: { text: "章", placement: "corner" } }], o)).rejects.toThrow("kicker");
});

test("左上タブが右上角バッジ・タイトル・本文と重なると警告する", async () => {
  const overlapBadge = await load([], undefined, {
    kicker: { num: "01", text: "とても長い".repeat(25) + "キッカー", placement: "corner" },
    badges: [{ text: "Confidential Long Badge Text", backgroundColor: "STAGE_PREVIEW" }],
    badgePlacement: "corner",
  });
  expect(overlapBadge.deck.warnings.join()).toContain("左上のキッカーのタブが右上の札");
  const customTheme = { apiVersion: "slides/v1", kind: "theme", pageLayouts: { page: { title: { x: 0.2, y: 0.05, w: 10 }, body: { x: 0.2, y: 0.2, w: 10, h: 6 } } } };
  const overlapTitle = await loadDeck([page([{ type: "text", text: "上端の本文" }], { kicker: { num: "01", text: "章", placement: "corner" } })],
    { ...o, theme: "tight", themeFiles: ["/w/tight.json"], files: { "/w/tight.json": JSON.stringify(customTheme) } });
  expect(overlapTitle.deck.warnings.join()).toContain("左上のキッカーのタブがタイトルに重なる");
  expect(overlapTitle.deck.warnings.join()).toContain("左上のキッカーのタブ（spec[0].kicker）が spec[0].body[0] に重なる");
});

// ---- PR 3: 2 パス化 + page.expand + ctx.chapter ----

test("page.expand は PageChrome だけを受け取り、許可外キー・破壊的変更を構造的に防ぎ、役割の色名も正しく通る", async () => {
  let receivedKeys: string[] = [];
  const mutator = defineComposer({
    name: "mutator",
    page: {
      expand: (p) => {
        receivedKeys = Object.keys(p).sort();
        if (Array.isArray(p.badges)) p.badges.push({ text: "追加", backgroundColor: "STAGE_GA" });
        return { ...p, badgePlacement: "corner" };
      },
    },
  });
  const input = { apiVersion: "slides/v1", kind: "page", title: "元の題", lead: "元のリード", kicker: "元のキッカー", badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }], body: [{ type: "text", text: "本文" }] };
  const l = await loadDeck([input], { ...o, composer: mutator });
  expect(receivedKeys).toEqual(["badges", "kicker"]); // title・lead・body 等は渡されない
  expect(input.badges).toHaveLength(1); // structuredClone により元オブジェクトへ波及しない
  expect(l.deck.resolved[0]!.badges).toHaveLength(2);

  // 許可外キーを返したら composer 名と場所付きで止まる
  for (const badKey of ["type", "title", "body"]) {
    const bad = defineComposer({ name: "leak-page", page: { expand: (p) => ({ ...p, [badKey]: "x" } as PageChrome) } });
    await expect(load([], bad)).rejects.toThrow(`composer「leak-page」の page.expand は kicker・takeaway・badges・badgePlacement・pageLayout だけ返せる（返したキー: ${badKey}）`);
  }

  // 役割の色名（blank の backgroundColor・background.overlay・badges の backgroundColor）が page.expand → fromRoleColors → SPEC_PAGE を正しく通る
  const png = new Uint8Array(readFileSync("fixtures/parity/img/light.png"));
  const roleComposer = defineComposer({
    name: "role-colors",
    page: { expand: (p) => ({ ...p, badges: [{ text: "内部", backgroundColor: "STAGE_OSS" }], badgePlacement: "corner" }) },
  });
  const roleDeck = await loadDeck([
    { apiVersion: "slides/v1", kind: "page", type: "blank", backgroundColor: "BACKGROUND", background: { src: "/w/bg.png", overlay: { color: "INVERSE", opacity: 0.4 } }, body: [{ type: "text", text: "本文" }] },
  ], { ...o, composer: roleComposer, files: { "/w/bg.png": png } });
  expect(roleDeck.deck.slides).toHaveLength(1);
});

test("継承順: 子の page.expand → 親の page.expand → 子の components.expand → 親の components.expand。kind: element 単体は page.expand を走らせない", async () => {
  const order: string[] = [];
  const parent = defineComposer({
    name: "order-parent",
    page: { expand: (p) => { order.push("parent:page"); return { badgePlacement: "slot", ...p }; } },
    components: { text: { expand: (e) => { order.push("parent:comp"); return e; } } },
  });
  const child = defineComposer({
    name: "order-child",
    extends: parent,
    page: { expand: (p) => { order.push("child:page"); return { badgePlacement: "corner", ...p }; } },
    components: { text: { expand: (e) => { order.push("child:comp"); return e; } } },
  });
  const l = await load([{ type: "text", text: "文" }], child);
  expect(order).toEqual(["child:page", "parent:page", "child:comp", "parent:comp"]);
  expect(l.deck.resolved[0]!.badgePlacement).toBe("corner");

  order.length = 0;
  await loadDeck({ apiVersion: "slides/v1", kind: "element", type: "text", text: "単体" }, { ...o, composer: child });
  expect(order).toEqual(["child:comp", "parent:comp"]); // page.expand は走らない
});

test("ctx.chapter の進行、spotlight の章継承と独立ファイル、テーマ areas.*.content の章付き展開", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chapter-"));
  try {
    const w = (f: string, data: object) => writeFileSync(join(dir, f), JSON.stringify({ apiVersion: "slides/v1", ...data }));
    w("01-intro.json", { kind: "page", title: "前置き", body: [{ type: "tag", id: "a", text: "扉前" }] });
    w("02-div1.json", { kind: "page", type: "divider", num: "01", title: "第一章" });
    w("03-p1.json", { kind: "page", title: "一章の本文", body: [{ type: "tag", id: "b", text: "本文" }] });
    w("04-div2.json", { kind: "page", type: "divider", num: "02", title: "第二章" });
    w("05-spot-in.json", { kind: "page", type: "spotlight", base: "03-p1.json", focus: ["b"] }); // 2 章にいるが、base は 1 章のページ
    w("06-spot-div.json", { kind: "page", type: "spotlight", base: "02-div1.json", focus: ["b"] }); // 使わない確認用ではなく別ファイルを作る
    w("ext.json", { kind: "page", title: "デッキ外", body: [{ type: "tag", id: "x", text: "外" }] });
    w("07-spot-ext.json", { kind: "page", type: "spotlight", base: "ext.json", focus: ["x"] });
    w("08-after.json", { kind: "page", title: "二章の続き", body: [{ type: "tag", id: "c", text: "二章" }] });
    w("deck.json", { kind: "deck", name: "章", pages: ["01-intro.json", "02-div1.json", "03-p1.json", "04-div2.json", "05-spot-in.json", "07-spot-ext.json", "08-after.json"] });

    const seen: { loc: string; pageType: string; chapter: unknown }[] = [];
    const areaChapters: (string | null)[] = [];
    const theme = { apiVersion: "slides/v1", kind: "theme", pageLayouts: {
      chap: { extends: "page", areas: { mark: { x: 10, y: 6, w: 2, h: 0.4, content: [{ type: "chap-mark" }] } } },
    } };
    const tracker = defineComposer({
      name: "chapter-tracker",
      page: {
        expand: (p, ctx) => {
          seen.push({ loc: ctx.loc, pageType: ctx.pageType, chapter: ctx.chapter });
          return ctx.pageType === "page" ? { ...p, pageLayout: "chap" } : p;
        },
      },
      components: {
        "chap-mark": {
          schema: {},
          expand: (_e, ctx) => {
            areaChapters.push(ctx.chapter?.num ?? null);
            return { type: "text", text: ctx.chapter?.num ?? "none" };
          },
        },
      },
    });
    const l = await loadDeck(join(dir, "deck.json"), { ...o, composer: tracker, theme: "chap", themeFiles: ["/w/chap.json"], files: { "/w/chap.json": JSON.stringify(theme) } });
    expect(seen).toEqual([
      { loc: "01-intro.json", pageType: "page", chapter: null },
      { loc: "02-div1.json", pageType: "divider", chapter: { num: "01", title: "第一章" } },
      { loc: "03-p1.json", pageType: "page", chapter: { num: "01", title: "第一章" } },
      { loc: "04-div2.json", pageType: "divider", chapter: { num: "02", title: "第二章" } },
      { loc: "03-p1.json", pageType: "page", chapter: { num: "01", title: "第一章" } }, // デッキ内ページ参照は元ページの章
      { loc: "ext.json", pageType: "page", chapter: null }, // デッキ外ファイル参照は null
      { loc: "08-after.json", pageType: "page", chapter: { num: "02", title: "第二章" } }, // spotlight は章進行を汚染しない
    ]);
    // テーマ areas.*.content は page.expand 後の版面と各ページの章ごとに 1 回ずつ展開（null, "01", "02" の 3 回）
    expect(areaChapters).toEqual([null, "01", "02"]);
    expect(l.deck.slides).toHaveLength(7);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["default", "sharp"])("%s でも要素を元にした spotlight のノートを保持し、単体要素に持ち込まない", async (composer) => {
  const files = {
    "/w/part.json": JSON.stringify({ apiVersion: "slides/v1", kind: "element", type: "card", id: "a", title: "部品" }),
    "/w/spot.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "part.json", focus: ["a"], speakerNotes: "この部品を説明する" }),
    "/w/quiet.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "spotlight", base: "part.json", focus: ["a"] }),
  };
  const l = await loadDeck(["/w/part.json", "/w/spot.json", "/w/quiet.json"], { ...o, composer, files });
  expect(l.deck.resolved.map((p) => p.speakerNotes)).toEqual([undefined, "この部品を説明する", undefined]);
  expect(l.deck.notes).toEqual({ [l.deck.slides[1]!]: "この部品を説明する" });
  const content = l.deck.resolved.map((p) => p.els.map(({ loc, ...e }: Record<string, unknown>) => e));
  expect(content[0]).toEqual(content[1]);
});

test("spotlight の章は symlink の別名でも元ページにそろえ、同じパスの仮想ファイルとは区別する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chapter-alias-"));
  try {
    const write = (name: string, data: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...data }));
    write("divider.json", { kind: "page", type: "divider", num: "01", title: "第一章" });
    write("page.json", { kind: "page", title: "元ページ", body: [{ type: "card", id: "a", title: "部品" }] });
    symlinkSync("page.json", join(dir, "alias.json"));
    write("spot.json", { kind: "page", type: "spotlight", base: "alias.json", focus: ["a"] });
    write("deck.json", { kind: "deck", name: "章", pages: ["divider.json", "page.json", "spot.json"] });
    const input = join(dir, "deck.json"), options = { ...o, composer: "sharp" };
    const l = await loadDeck(input, options);
    expect(l.deck.resolved.slice(1).map((p) => p.kicker.num)).toEqual(["01", "01"]);
    const v = await loadDeck(input, { ...options, files: {
      [join(dir, "page.json")]: JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: "仮想ページ", body: [{ type: "card", id: "a", title: "仮想部品" }] }),
    } });
    expect(v.deck.resolved.slice(1).map((p) => p.kicker.num)).toEqual(["01", "00"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- PR 4: 組み込みの composer `sharp` ----

test.each(["", " \t\n"])("sharp は空白の kicker と章番号を構造化する前に補う（%j）", async (blank) => {
  const l = await loadDeck([
    { apiVersion: "slides/v1", kind: "page", type: "divider", num: blank, title: "番号のない章" },
    page([], { kicker: blank }),
    page([]),
    page([], { kicker: { num: "09", text: "明示" } }),
    page([], { kicker: " 本文 " }),
  ], { ...o, composer: "sharp" });
  expect(l.deck.resolved.slice(1).map((p) => p.kicker)).toEqual([
    { placement: "corner", num: "00" },
    { placement: "corner", num: "00" },
    { placement: "corner", num: "09", text: "明示" },
    { placement: "corner", num: "00", text: " 本文 " },
  ]);
});

test.each([null, "01"])("spotlight は後の章の symlink より元の入力パスを優先する（%j）", async (firstNum) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chapter-placement-"));
  try {
    const write = (name: string, data: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...data }));
    write("first.json", { kind: "page", type: "divider", num: firstNum ?? "01", title: "第一章" });
    write("second.json", { kind: "page", type: "divider", num: "02", title: "第二章" });
    write("base.json", page([{ type: "card", id: "a", title: "部品" }]));
    symlinkSync("base.json", join(dir, "alias.json"));
    symlinkSync("base.json", join(dir, "fallback.json"));
    for (const [name, base] of [["original-spot", "base"], ["alias-spot", "alias"], ["fallback-spot", "fallback"]]) {
      write(`${name}.json`, { kind: "page", type: "spotlight", base: `${base}.json`, focus: ["a"] });
    }
    write("deck.json", { kind: "deck", name: "章", pages: [
      ...(firstNum === null ? [] : ["first.json"]), "base.json", "original-spot.json", "second.json", "alias.json", "alias-spot.json", "fallback-spot.json",
    ] });
    const l = await loadDeck(join(dir, "deck.json"), { ...o, composer: "sharp" });
    const body = l.deck.resolved.filter((p) => p.type === "page");
    expect(body.map((p) => p.kicker.num)).toEqual([firstNum ?? "00", firstNum ?? "00", "02", "02", firstNum ?? "00"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([false, true])("spotlight の章は symlink/.. を実際に読んだ出典で選ぶ（完全一致 %j）", async (exact) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chapter-directory-"));
  try {
    mkdirSync(join(dir, "real/sub"), { recursive: true });
    symlinkSync(join(dir, "real/sub"), join(dir, "link"), "dir");
    symlinkSync(join(dir, "real/page.json"), join(dir, "alias.json"));
    const ref = `${dir}/link/../page.json`;
    const write = (name: string, data: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...data }));
    write("real/page.json", page([{ type: "card", id: "a", title: "実体" }]));
    write("page.json", { kind: "element", type: "card", id: "a", title: "別の部品" });
    write("first.json", { kind: "page", type: "divider", num: "01", title: "第一章" });
    write("second.json", { kind: "page", type: "divider", num: "02", title: "第二章" });
    write("spot.json", { kind: "page", type: "spotlight", base: ref, focus: ["a"] });
    write("deck.json", { kind: "deck", name: "出典", pages: ["first.json", exact ? ref : "alias.json", "second.json", "page.json", "spot.json"] });
    const chapters: (string | null)[] = [];
    const tracker = defineComposer({ name: "source-chapter", extends: "sharp", components: {
      card: { expand: (e, ctx) => { chapters.push(ctx.chapter?.num ?? null); return e; } },
    } });
    const input = join(dir, "deck.json"), options = { ...o, composer: tracker };
    const disk = await loadDeck(input, options);
    expect(disk.deck.resolved.at(-1)!.kicker.num).toBe("01");
    await loadDeck(input, { ...options, files: {
      [join(dir, "page.json")]: JSON.stringify({ apiVersion: "slides/v1", kind: "element", type: "card", id: "a", title: "仮想部品" }),
    } });
    expect(chapters.at(-1)).toBe("02");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["./", "/", "sub/../", "directory-alias/"])("spotlight の章は同じディレクトリエントリーの表記差をそろえる（%s）", async (spelling) => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-chapter-entry-"));
  try {
    mkdirSync(join(dir, "sub"));
    symlinkSync(dir, join(dir, "directory-alias"), "dir");
    symlinkSync("base.json", join(dir, "alias.json"));
    const write = (name: string, data: object) => writeFileSync(join(dir, name), JSON.stringify({ apiVersion: "slides/v1", ...data }));
    write("base.json", page([{ type: "card", id: "a", title: "部品" }]));
    write("divider.json", { kind: "page", type: "divider", num: "02", title: "第二章" });
    write("base-spot.json", { kind: "page", type: "spotlight", base: `${dir}/${spelling}base.json`, focus: ["a"] });
    write("alias-spot.json", { kind: "page", type: "spotlight", base: `${dir}/${spelling}alias.json`, focus: ["a"] });
    write("deck.json", { kind: "deck", name: "表記差", pages: ["alias.json", "divider.json", "base.json", "base-spot.json", "alias-spot.json"] });
    const l = await loadDeck(join(dir, "deck.json"), { ...o, composer: "sharp" });
    expect(l.deck.resolved.slice(-2).map((p) => p.kicker.num)).toEqual(["02", "00"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sharp は未指定の箱を四角・キッカーを左上角タブ・札を右上角にし、明示値をすべて保持する", async () => {
  const deck = [
    { apiVersion: "slides/v1", kind: "page", type: "cover", title: "表紙", kicker: "発表", badges: [{ text: "Internal", backgroundColor: "STAGE_OSS" }] },
    { apiVersion: "slides/v1", kind: "page", title: "扉前", body: [
      { type: "card", title: "カード", text: "本文" },
      { type: "stat", value: 99, unit: "%" }, // backgroundColor 省略時も既定 CARD 地のため四角になる
      { type: "code", code: "echo hi" },
      { type: "gantt", periods: ["1月", "2月"], rows: [{ name: "項目", bars: [{ from: 1, to: 2, text: "実施" }] }] },
      { type: "box", h: 0.4, borderColor: "RULE" }, // backgroundColor なし → 余計な shape を足さない
      { type: "text", text: "地の色なし" }, // backgroundColor なし → 余計な shape を足さない
      { type: "box", h: 0.4, backgroundColor: "PANEL" },
      { type: "text", text: "地の色あり", backgroundColor: "PANEL" },
      { type: "flow", nodes: [{ id: "n1", text: "A" }, { id: "n2", text: "B", shape: "round-rectangle" }], edges: [{ from: "n1", to: "n2" }] },
    ], takeaway: "まとめ" },
    { apiVersion: "slides/v1", kind: "page", type: "divider", num: "03", title: "第三章" },
    { apiVersion: "slides/v1", kind: "page", kicker: "効果", title: "三章の本文", badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }], body: [] },
    { apiVersion: "slides/v1", kind: "page", kicker: { text: "見出し上", placement: "title" }, title: "明示値の保持", badges: [{ text: "GA", backgroundColor: "STAGE_GA" }], badgePlacement: "slot",
      takeaway: { text: "角丸のまま", shape: "round-rectangle" },
      body: [{ type: "card", title: "角丸カード", text: "保持", shape: "round-rectangle" }, { type: "stat", value: 1, shape: "round-rectangle" }] },
  ];
  const l = await loadDeck(deck, { ...o, composer: "sharp" });
  expect(l.deck.composer).toBe("sharp");
  // slides-visual-018 が quiet で抑止されている
  expect(l.deck.warnings.join()).not.toContain("slides-visual-018");
  // 表紙の kicker は文字列のまま、badges は corner
  expect(l.deck.resolved[0]!.kicker).toBe("発表");
  expect(l.deck.resolved[0]!.badgePlacement).toBe("corner");
  // 扉前の本文ページ: kicker 未指定 → { placement: "corner", num: "00" }、takeaway → shape: rectangle
  expect(l.deck.resolved[1]!.kicker).toEqual({ placement: "corner", num: "00" });
  expect(l.deck.resolved[1]!.band).toEqual({ text: "まとめ", shape: "rectangle" });
  const p2Els = l.deck.resolved[1]!.els as Record<string, any>[];
  expect(p2Els.find((e) => e.call === "card")!.corner).toBe("square");
  expect(p2Els.find((e) => e.loc === "spec[1].body[1]")!.kind).toBe("RECTANGLE"); // backgroundColor 省略の stat も四角
  expect(p2Els.find((e) => e.call === "code")!.kind).toBe("RECTANGLE");
  expect(p2Els.find((e) => e.loc.includes("bars[0]"))!.kind).toBe("RECTANGLE");
  expect(p2Els.find((e) => e.loc === "spec[1].body[4]")!.kind).toBeUndefined(); // backgroundColor なしの box
  expect(p2Els.find((e) => e.loc === "spec[1].body[5]")!.kind).toBeUndefined(); // backgroundColor なしの text
  expect(p2Els.find((e) => e.loc === "spec[1].body[6]")!.kind).toBe("RECTANGLE");
  expect(p2Els.find((e) => e.loc === "spec[1].body[7]")!.kind).toBe("RECTANGLE");
  expect(p2Els.find((e) => e.loc === "spec[1].body[8].nodes[0]")!.kind).toBe("RECTANGLE");
  expect(p2Els.find((e) => e.loc === "spec[1].body[8].nodes[1]")!.kind).toBe("ROUND_RECTANGLE");
  // 扉のあとは直前の扉の num（"03"）が補われる
  expect(l.deck.resolved[3]!.kicker).toEqual({ text: "効果", placement: "corner", num: "03" });
  expect(l.deck.resolved[3]!.badgePlacement).toBe("corner");
  // 明示値はすべて保持される（placement: "title" に num を足さない）
  expect(l.deck.resolved[4]!.kicker).toEqual({ text: "見出し上", placement: "title" });
  expect(l.deck.resolved[4]!.badgePlacement).toBe("slot");
  expect(l.deck.resolved[4]!.band).toEqual({ text: "角丸のまま", shape: "round-rectangle" });
  const p5Els = l.deck.resolved[4]!.els as Record<string, any>[];
  expect(p5Els.find((e) => e.call === "card")!.corner).toBe("round");
  expect(p5Els.find((e) => e.loc === "spec[4].body[1]")!.kind).toBe("ROUND_RECTANGLE");
  // lint で error が出ない（コントラスト等も通る）
  const ds = await lint(presentationOf(l), { copyright: o.copyright, warnings: l.deck.warnings });
  expect(ds.filter((d) => d.severity === "error")).toEqual([]);
});

test("extends: sharp で子の部品・ページ書き換えが先に通り、ほかは sharp のまま・quiet も引き継がれる", async () => {
  const custom = defineComposer({
    name: "acme-sharp",
    extends: "sharp",
    components: {
      card: { expand: (e) => ({ shape: "round-rectangle", ...e }) },
    },
    page: {
      expand: (p, ctx) => (ctx.pageType === "page" ? { badgePlacement: "slot", ...p } : p),
    },
  });
  const l = await load(
    [{ type: "card", title: "角丸に戻す", text: "本文" }, { type: "box", h: 0.5, backgroundColor: "PANEL" }],
    custom,
    { badges: [{ text: "Beta", backgroundColor: "STAGE_PREVIEW" }] },
  );
  const resolved = l.deck.resolved[0]!;
  expect(resolved.badgePlacement).toBe("slot"); // 子が先に設定した slot が sharp に上書きされない
  expect(resolved.kicker).toEqual({ placement: "corner", num: "00" }); // sharp のページ既定はそのまま効く
  expect(resolved.els.find((e: any) => e.call === "card")!.corner).toBe("round"); // 子が角丸に戻した
  expect(resolved.els.find((e: any) => e.call === "box")!.kind).toBe("RECTANGLE"); // ほかは sharp のまま四角
  expect(l.deck.warnings.join()).not.toContain("slides-visual-018"); // quiet が引き継がれる
});
