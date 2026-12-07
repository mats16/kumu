// custom components（利用者が足す組み方）。JSON の部品を今の部品に書き換えてから、今と同じ道で組む（skills/kumu-slides-custom-components/references/api.md）。
import { expect, spyOn, test } from "bun:test";
import { compileDeck } from "../src/compile-deck.ts";
import { defineComponents, SCHEMA_TYPES, type BuiltinElementJson, type CustomComponents } from "../src/custom-components.ts";
import { loadDeck } from "../src/engine.ts";

const o = { copyright: "c", run: "r0" };
const page = (body: unknown[]) => ({ apiVersion: "slides/v1", kind: "page", title: "t", body });
const load = (body: unknown[], components?: string | CustomComponents) => loadDeck([page(body)], { ...o, ...(components === undefined ? {} : { components }) });
const els = async (body: unknown[], components?: string | CustomComponents) => (await load(body, components)).deck.resolved[0]!.els as Record<string, any>[];

const square = defineComponents({
  name: "acme-square",
  quiet: ["slides-visual-018"],
  components: {
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    text: { expand: (e) => (e.backgroundColor && !e.shape ? { ...e, shape: "rectangle" } : e) },
  },
});

const parts = defineComponents({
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

test("既定（default）と、custom components を渡さないときは同じ要求を組む", async () => {
  const body = [{ type: "box", backgroundColor: "PANEL", h: 1 }, { type: "card", title: "見出し", text: "本文" }];
  expect((await load(body, "default")).requests).toEqual((await load(body)).requests);
  expect((await load(body)).deck.components).toBe("default");
});

test("書いていないキーを埋めて既定を変える。書いたキーは利用者の値が勝つ", async () => {
  const [box, text, round] = await els([{ type: "box", backgroundColor: "PANEL", h: 1 }, { type: "text", text: "札", backgroundColor: "PANEL" }, { type: "box", backgroundColor: "PANEL", h: 1, shape: "round-rectangle" }], square);
  expect([box!.kind, text!.kind, round!.kind]).toEqual(["RECTANGLE", "RECTANGLE", "ROUND_RECTANGLE"]);
  expect((await els([{ type: "box", backgroundColor: "PANEL", h: 1 }]))[0]!.kind).toBeUndefined(); // default は Deck の既定（塗りは角丸）のまま
});

test("quiet は、custom components で当てはまらない組み込みの決まりの警告だけを止める", async () => {
  const body = [{ type: "box", backgroundColor: "PANEL", h: 1, shape: "rectangle" }];
  expect((await load(body)).deck.warnings.join()).toContain("slides-visual-018");
  expect((await load(body, square)).deck.warnings.join()).not.toContain("slides-visual-018");
});

test("高さの変わる既定も、測る高さと置く位置に同じに効く", async () => {
  const big = defineComponents({ name: "big-text", components: { text: { expand: (e) => ({ fontSize: 18, ...e }) } } });
  const body = [{ type: "text", text: "一行目の文\n二行目の文\n三行目の文" }, { type: "text", text: "下の部品" }];
  const [a, b] = await els(body), [a2, b2] = await els(body, big);
  expect(a2!.size).toBe(18);
  expect(b2!.y - a2!.y).toBeGreaterThan(b!.y - a!.y); // 大きくした字の分だけ、下の部品が下がる
  expect(b2!.y).toBeGreaterThanOrEqual(a2!.y + a2!.h); // 重ならない
});

test("新しい部品は今の部品に書き換わり、id・x・y・w・h は頂上に移る", async () => {
  // 書き換えた結果は、同じ JSON を default に書いたときと同じ（役割の色の名前も、組み込みと同じに読む）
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
  const twice = defineComponents({ name: "twice", components: { pair: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "stack", items: [{ type: "tag", id: e.id, text: e.text }, { type: "tag", id: e.id, text: e.text }] }) } } });
  await expect(load([{ type: "pair", id: "p", text: "札" }], twice)).rejects.toThrow("id「p」を 2 つの部品に書いた");
  const plain = defineComponents({ name: "plain", components: { words: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text }) } } });
  const body = (a: Record<string, unknown>) => [{ type: "words", id: "a", text: "上" }, { type: "card", id: "b", title: "下" }, { type: "arrow", from: "a", to: "b", ...a }];
  await expect(load(body({}), plain)).resolves.toBeTruthy();
  await expect(load(body({ route: "bent" }), plain)).rejects.toThrow("両端を id でつなげる部品");
});

test("生まれた部品の誤りは元の部品を指し、動いた利用者の部品は元の場所を指す", async () => {
  const bad = defineComponents({ name: "bad-panel", extends: parts, components: { panel: { expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: -1 }, ...e.items] }) } } });
  const ours = (await compileDeck(page([{ type: "panel", title: "見出し", items: [{ type: "text", text: "x" }] }]), { copyright: "c", components: bad })).diagnostics[0]!;
  expect(ours.path).toBe("/body/0"); // 生まれた見出しの items[0] を、元の items[0]（利用者の text）と取り違えない
  expect(ours.message).toContain("panel を書き換えた部品の items[0]");
  const theirs = (await compileDeck(page([{ type: "panel", title: "見出し", items: [{ type: "text", text: "x", bogus: 1 }] }]), { copyright: "c", components: parts })).diagnostics[0]!;
  expect(theirs.path).toBe("/body/0/items/0"); // 書き換えた木では items[1] にいる
  expect(theirs.message).toStartWith("spec.body[0].items[0]（text）");
});

test("返した頂上が別の id を持っていても、元の id を引き継ぐ", async () => {
  const renamed = defineComponents({ name: "preserve-id", components: {
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", id: `${e.id}-target`, text: e.text, backgroundColor: "PANEL" }) },
  } });
  const body = (from: string) => [{ type: "callout", id: "a", text: "上" }, { type: "callout", id: "b", text: "下" }, { type: "arrow", from, to: "b", route: "bent" }];
  expect((await els(body("a"), renamed)).find((e) => e.call === "arrow")!.link).toBeTruthy();
  await expect(load(body("a-target"), renamed)).rejects.toThrow("id「a-target」の部品がない");
});

test("viewer の odPath も元の部品を指す", async () => {
  const c = await compileDeck(page([{ type: "panel", title: "見出し", items: [{ type: "text", text: "利用者の文" }] }]), { copyright: "c", components: parts });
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
  const components = defineComponents({ name: "stationary-child", components: {
    stack: { expand: (e) => ({ gap: 0.2, ...e }) },
    panel: { schema: { required: { items: "elements" } }, expand: (e) => ({ type: "stack", items: e.items }) },
  } });
  for (const type of ["stack", "panel"]) {
    const input = (extra = {}) => page([{ type, items: [{ type: "text", text: "元の子", ...extra }] }]);
    const bad = await compileDeck(input({ bogus: 1 }), { copyright: "c", components });
    expect(bad.diagnostics[0]!.path).toBe("/body/0/items/0");
    expect(bad.diagnostics[0]!.message).toStartWith("spec.body[0].items[0]（text）");
    const good = await compileDeck(input(), { copyright: "c", components });
    expect(JSON.stringify(good.presentation)).toContain('"odPath":"/body/0/items/0"');
  }
});

test("同じ種類を返すと継いだ custom components、最後は組み込みが受け取り、書き換えは回り続けない", async () => {
  const base = defineComponents({ name: "base", components: { box: { expand: (e) => ({ backgroundColor: "PANEL", ...e }) } } });
  const child = defineComponents({ name: "child", extends: base, components: { box: { expand: (e) => ({ shape: "rectangle", ...e }) } } });
  expect(await els([{ type: "box", h: 1 }], child)).toEqual(await els([{ type: "box", h: 1, shape: "rectangle", backgroundColor: "PANEL" }]));
  const loop = defineComponents({ name: "loop", components: {
    card: { expand: (e) => ({ type: "callout", text: e.title }) },
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "card", title: e.text }) },
  } });
  expect((await els([{ type: "card", title: "回る" }], loop))[0]!.call).toBe("card");
});

test("部品 1 つのファイルも書き換える", async () => {
  const l = await loadDeck({ apiVersion: "slides/v1", kind: "element", type: "callout", text: "注意" }, { ...o, components: parts });
  expect((l.deck.resolved[0]!.els as any[])[0].call).toBe("text");
});

test("元の部品を子にして包んでも止まり、別の元の子には独立して既定がかかる", async () => {
  const base = defineComponents({ name: "wrapped-base", components: { text: { expand: (e) => ({ ...e, fontSize: 18 }) } } });
  const wrapped = defineComponents({ name: "wrapped", extends: base, components: {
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
  const base = defineComponents({ name: "tone-base", components: {
    callout: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text }) },
  } });
  const child = defineComponents({ name: "tone-child", extends: base, components: {
    callout: { schema: { required: { text: "markup", tone: ["info", "warn"] } }, expand: ({ tone, ...e }) => ({ ...e, text: `${tone}: ${e.text}` }) },
  } });
  expect(await els([{ type: "callout", text: "注意", tone: "warn" }], child)).toEqual(await els([{ type: "text", text: "warn: 注意" }]));
  await expect(load([{ type: "callout", text: "注意" }], child)).rejects.toThrow("tone がない");
  const redirected = defineComponents({ name: "redirected", extends: child, components: {
    notice: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "callout", text: e.text }) },
  } });
  await expect(load([{ type: "notice", text: "注意" }], redirected)).rejects.toThrow("tone がない");
});

test("型の名前と組み込みの部品のキーは tsc でも確かめ、継いだ側が使うキーを付けた返り値は通す", async () => {
  const typed = {
    name: "typed",
    components: {
      // 型の名前と、選ぶ値の並び（as const でも、ただの配列でも）
      callout: { schema: { required: { text: "markup" }, optional: { tone: ["info", "warn"] as const, size: "positiveNumber", kind: ["a", "b"] } }, expand: (e) => ({ type: "text", text: e.text, fontSize: 12 }) satisfies BuiltinElementJson },
      // @ts-expect-error 知らない型の名前
      oops: { schema: { required: { text: "string!" } }, expand: (e) => e },
      // @ts-expect-error slides/v1 の中の名前
      legacy: { schema: { required: { text: "md" } }, expand: (e) => e },
    },
  } satisfies CustomComponents;
  expect(Object.keys(typed.components)).toEqual(["callout", "oops", "legacy"]);
  ({ type: "text", text: "a", fontSize: 12, w: 2, raw: { zebra: false } }) satisfies BuiltinElementJson;
  ({ type: "frame", items: [], h: 1 }) satisfies BuiltinElementJson;
  ({ type: "text", text: "a", align: "center", valign: "middle", shape: "round-rectangle", backgroundColor: "ACCENT" }) satisfies BuiltinElementJson;
  ({ type: "num", num: 1, size: "xsmall", shape: "round-rectangle" }) satisfies BuiltinElementJson;
  ({ type: "tag", text: "a", w: "fit" }) satisfies BuiltinElementJson;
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
  // 継いだ custom components が text に足した tone を付けて返す（satisfies を付けなければ通る）
  const base = defineComponents({ name: "tone-text", components: { text: { schema: { optional: { tone: ["info", "warn"] } }, expand: ({ tone, ...e }) => ({ ...e, ...(tone === "warn" ? { backgroundColor: "ACCENT_SOFT" } : {}) }) } } });
  const child = defineComponents({ name: "tone-note", extends: base, components: { note: { schema: { required: { text: "markup" } }, expand: (e) => ({ type: "text", text: e.text, tone: "warn" }) } } });
  expect(await els([{ type: "note", text: "注意" }], child)).toEqual(await els([{ type: "text", text: "注意", backgroundColor: "ACCENT_SOFT" }]));
});

test("ctx は元の場所とテーマの値を渡し、warn は場所を付けて組むときの警告に出す", async () => {
  let seen: unknown;
  const d = defineComponents({ name: "warns", components: { callout: { schema: { required: { text: "markup" } }, expand: (e, ctx) => {
    seen = [ctx.loc, ctx.theme.cornerRadius, ctx.theme.colors.ACCENT];
    ctx.warn("短くする");
    return { type: "text", text: e.text };
  } } } });
  const l = await load([{ type: "callout", text: "注意" }], d);
  expect(seen).toEqual(["spec[0].body[0]", 0.1, expect.stringMatching(/^[0-9A-F]{6}$/i)]);
  expect(l.deck.warnings.join()).toContain("spec[0].body[0]（callout）: 短くする");
});

test("custom components の誤りを、どの custom components のどこかを付けて知らせる", async () => {
  expect(() => defineComponents({ name: "default" })).toThrow("プリセットの名前と同じにできない");
  expect(() => defineComponents({ name: "x y" })).toThrow("name は英数字で始まる");
  expect(() => defineComponents({ name: "x", quiet: ["slides-visual-999"] })).toThrow("quiet に書けるのは");
  expect(() => defineComponents({ name: "x", components: { callout: { expand: (e) => e } } })).toThrow("新しい部品には schema を書く");
  expect(() => defineComponents({ name: "x", components: { text: { expand: (e) => e, schema: { required: { tone: "string" } } } } })).toThrow("optional に書く");
  const typed = (ty: unknown) => () => defineComponents({ name: "x", components: { text: { expand: (e) => e, schema: { optional: { tone: ty as "string" } } } } });
  expect(typed("nope")).toThrow('"nope" は型の名前ではない');
  expect(typed("positivNumber")).toThrow("近いもの: positiveNumber");
  expect(typed("md")).toThrow("近いもの: markup"); // slides/v1 の中の名前は書けない
  expect(typed("fills")).toThrow('"fills" は型の名前ではない');
  await expect(load([], "nope")).rejects.toThrow("custom components「nope」はない");
  await expect(load([{ type: "callout", text: "注意", tone: "loud" }], parts)).rejects.toThrow("spec[0].body[0]（callout）.tone");
  await expect(load([{ type: "callout" }], parts)).rejects.toThrow("text がない");
  const thrown = defineComponents({ name: "thrown", components: { callout: { schema: { required: { text: "markup" } }, expand: () => { throw new Error("壊れた"); } } } });
  await expect(load([{ type: "callout", text: "注意" }], thrown)).rejects.toThrow("custom components「thrown」の expand が止まった（壊れた）");
  const nothing = defineComponents({ name: "nothing", components: { callout: { schema: { required: { text: "markup" } }, expand: () => null as never } } });
  await expect(load([{ type: "callout", text: "注意" }], nothing)).rejects.toThrow("expand は部品（{\"type\": …}）を返す");
});

test("今の部品に足したキーは型を確かめ、書き換えた後に残れば止める", async () => {
  const toned = defineComponents({ name: "toned", components: { text: { schema: { optional: { tone: ["info", "warn"], ink: "color" } }, expand: ({ tone, ink, ...e }) => ({ ...e, ...(tone === "warn" ? { backgroundColor: "ACCENT_SOFT" } : {}), ...(ink ? { borderColor: ink } : {}) }) } } });
  expect(await els([{ type: "text", text: "注意", tone: "warn", ink: "ACCENT" }], toned)).toEqual(await els([{ type: "text", text: "注意", backgroundColor: "ACCENT_SOFT", borderColor: "ACCENT" }]));
  await expect(load([{ type: "text", text: "注意", ink: "RED" }], toned)).rejects.toThrow("custom components「toned」が足したキー");
  const leaky = defineComponents({ name: "leaky", components: { text: { schema: { optional: { tone: "string" } }, expand: (e) => ({ ...e, bold: true }) } } });
  await expect(load([{ type: "text", text: "注意", tone: "x" }], leaky)).rejects.toThrow("足したキー tone が、書き換えた後に残った");
});

test("schema と早見表に custom components の部品と足したキーを入れ、custom components がなければ今と同じ", async () => {
  const { specBrief, specSchema } = await import("../src/spec/schema.ts");
  const { resolveComponents } = await import("../src/custom-components.ts");
  expect(specSchema(resolveComponents(undefined).schemas)).toEqual(specSchema());
  const toned = defineComponents({ name: "toned2", extends: parts, components: { text: { schema: { optional: { tone: ["info", "warn"] } }, expand: ({ tone: _, ...e }) => e } } });
  const { schemas } = resolveComponents(toned);
  const s = specSchema(schemas) as any;
  expect(s.$defs.el_callout.required).toEqual(["type", "text"]);
  expect(s.$defs.el_callout.properties.tone).toEqual({ enum: ["info", "warn"] });
  expect(s.$defs.el_text.properties.tone).toEqual({ enum: ["info", "warn"] });
  expect(s.$defs.element.oneOf).toContainEqual({ $ref: "#/$defs/el_callout" });
  const brief = specBrief(schemas);
  expect(brief).toContain("## custom components の部品");
  expect(brief).toContain("callout: text*");
  expect(brief).toContain("text に足したキー: tone");
});

test("schema の型は読める名前で書き、0 を書けるかは数の型で決まる", async () => {
  const types = { text: "markup", items: "elements", label: "string", pad: "nonNegativeNumber", size: "positiveNumber", tilt: "number",
    count: "integer", step: "positiveInteger", bold: "boolean", fill: "color", tags: "strings" } as const;
  expect(new Set(Object.values(types)).size).toBe(Object.keys(SCHEMA_TYPES).length);
  const { text, items, ...optional } = types;
  const d = defineComponents({ name: "acme-pad", components: { pad: {
    schema: { required: { text, items }, optional },
    expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.text, padding: e.pad, backgroundColor: e.fill }, ...e.items] }),
  } } });
  const el = { type: "pad", text: "**x**", items: [{ type: "text", text: "y" }], label: "l", pad: 0, size: 1, tilt: -1, count: -2, step: 1, bold: true, fill: "ACCENT", tags: ["a"] };
  expect((await els([el], d))[0]!.call).toBe("text");
  expect((await els([{ ...el, tilt: 0 }], d))[0]!.call).toBe("text");
  const { specBrief } = await import("../src/spec/schema.ts");
  const { resolveComponents } = await import("../src/custom-components.ts");
  const brief = specBrief(resolveComponents(d).schemas);
  expect(brief).toContain("tilt（数（0・負も書ける））");
  expect(brief).toContain("pad（0 以上の数）");
  await expect(load([{ ...el, size: 0 }], d)).rejects.toThrow("spec[0].body[0]（pad）.size: 0 は書けない（0 より大きい数）");
  await expect(load([{ ...el, pad: -0.1 }], d)).rejects.toThrow("spec[0].body[0]（pad）.pad: -0.1 は書けない（0 以上の数）");
  await expect(load([{ ...el, fill: "RED" }], d)).rejects.toThrow("spec[0].body[0]（pad）.fill");
});

test("CLI の --components は、プリセットの名前かモジュールのパスを読む", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { main } = await import("../src/cli.ts");
  const dir = mkdtempSync(join(tmpdir(), "od-components-"));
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
  expect(await shapes("--components", mod)).not.toContain("ELLIPSE");
  const typed = join(dir, "square.ts"); // 型付きのモジュールもそのまま渡せる。型だけの import は消えるので、kumu を入れていないフォルダでも動く
  writeFileSync(typed, 'import type { CustomComponents, ElementJson } from "@mats16/kumu/compile";\nconst square = (e: ElementJson): ElementJson => ({ shape: "rectangle", ...e });\nexport default { name: "ts-square", components: { box: { expand: square } } } satisfies CustomComponents;\n');
  expect(await shapes("--components", typed)).toEqual(await shapes("--components", mod));
  writeFileSync(join(dir, "lost.mjs"), 'import { defineComponents } from "@mats16/kumu/compile";\nexport default defineComponents({ name: "lost" });\n');
  await expect(shapes("--components", join(dir, "lost.mjs"))).rejects.toThrow("@mats16/kumu が見えない");
  expect(await shapes("--components", "default")).toEqual(await shapes());
  await expect(shapes("--components", "nope")).rejects.toThrow("--components nope: プリセットにない");
  await expect(shapes("--components", join(dir, "none.mjs"))).rejects.toThrow("ファイルがない");
  writeFileSync(join(dir, "empty.mjs"), "export const x = 1;\n");
  await expect(shapes("--components", join(dir, "empty.mjs"))).rejects.toThrow("custom components を export していない");
});


test("書き換えは入力を一度だけ読み、文節収集と本組版で共有する。警告も一度だけ出す", async () => {
  const seen: string[] = [];
  const components = defineComponents({ name: "once", components: { text: { expand: (e, ctx) => {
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
      const l = await loadDeck(file ? "once.json" : input, { ...o, components, files: { "once.json": JSON.stringify(input) } });
      expect(seen).toEqual([`${file ? `${process.cwd()}/once.json` : "spec"}.body[0].items[0]`]);
      expect(l.deck.warnings.filter((w) => w.includes("一度だけの警告"))).toHaveLength(1);
      expect(error.mock.calls.filter((args) => args.join().includes("一度だけの警告"))).toHaveLength(1);
      if (file) {
        expect(l.deck.readFiles).toHaveLength(1);
        expect(l.deck.pageFiles[l.deck.slides[0]!]).toBe(`${process.cwd()}/once.json`);
      }
    }
    seen.length = 0;
    await loadDeck({ apiVersion: "slides/v1", kind: "element", type: "text", text: "再実行" }, { ...o, components });
    expect(seen).toEqual(["spec.body[0]"]);
  } finally { error.mockRestore(); }
});

test("組み込みの追加キーは継承を通じて合成し、重なった型は子が勝つ", async () => {
  const { resolveComponents } = await import("../src/custom-components.ts");
  const { specSchema, specBrief } = await import("../src/spec/schema.ts");
  const seen: string[] = [];
  const base = defineComponents({ name: "optional-base", components: { text: {
    schema: { optional: { tone: ["info", "warn"], emphasis: ["weak"] } },
    expand: ({ tone, emphasis, ...e }) => { seen.push("base"); return { ...e, text: `${tone}/${emphasis}: ${e.text}` }; },
  } } });
  const child = defineComponents({ name: "optional-child", extends: base, components: { text: {
    schema: { optional: { weight: "positiveNumber", emphasis: ["strong"] } },
    expand: ({ weight, ...e }) => { seen.push("child"); return { ...e, fontSize: weight ?? 18 }; },
  } } });
  const leaf = defineComponents({ name: "optional-leaf", extends: child, components: { text: {
    schema: { optional: { italicNote: "string" } }, expand: ({ italicNote, ...e }) => e,
  } } });
  const body = { type: "text", text: "注意", tone: "warn", weight: 19, emphasis: "strong", italicNote: "注" };
  const actual = await els([body], leaf);
  expect(actual[0]!.parts).toBe("warn/strong: 注意");
  expect(actual[0]!.size).toBe(19);
  expect(seen).toEqual(["child", "base"]);
  for (const bad of [{ tone: "invalid" }, { emphasis: "weak" }, { weight: -1 }, { italicNote: 1 }]) {
    seen.length = 0;
    await expect(load([{ ...body, ...bad }], leaf)).rejects.toThrow("custom components「optional-leaf」が足したキー");
    expect(seen).toEqual([]);
  }
  const schemas = resolveComponents(leaf).schemas;
  const props = specSchema(schemas).$defs.el_text.properties;
  expect(props.tone.enum).toEqual(["info", "warn"]);
  expect(props.emphasis.enum).toEqual(["strong"]);
  expect(props.weight).toBeDefined();
  expect(props.italicNote).toBeDefined();
  expect(specBrief(schemas)).toContain("tone");
});


test("展開で止まっても一度だけ呼び、次のコンパイルでやり直せる", async () => {
  let calls = 0;
  const components = defineComponents({ name: "retry-expand", components: { text: { expand: (e) => {
    calls++;
    if (e.text === "失敗") throw new Error("展開できない");
    return e;
  } } } });
  const bad = await compileDeck(page([{ type: "text", text: "失敗" }]), { copyright: "c", components });
  expect(calls).toBe(1);
  expect(bad.diagnostics[0]!.path).toBe("/body/0");
  expect(bad.diagnostics[0]!.message).toContain("展開できない");
  const good = await compileDeck(page([{ type: "text", text: "成功" }]), { copyright: "c", components });
  expect(calls).toBe(2);
  expect(good.presentation).not.toBeNull();
});

test("テーマの既定の領域も部品を一度だけ展開し、ページの上書き・空の領域は展開しない", async () => {
  let calls = 0;
  const components = defineComponents({ name: "theme-parts", extends: square, components: {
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
  const opts = { ...o, theme: "acme", themeFiles: ["/w/acme.json"], files: { "/w/acme.json": JSON.stringify(theme) }, components };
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
  const { readFileSync } = await import("node:fs");
  const png = new Uint8Array(readFileSync("fixtures/parity/img/light.png"));
  const components = defineComponents({ name: "theme-images", components: {
    logo: { schema: { required: { src: "string" } }, expand: (e) => ({ type: "stack", items: [{ type: "image", src: e.src }] }) },
    bad: { schema: {}, expand: () => ({ type: "text", text: "本文", fontSize: "誤り" }) },
  } });
  const options = (item: unknown) => ({ ...o, theme: "acme", themeFiles: ["/w/acme.json"], components, files: {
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
  const components = defineComponents({ name: "inherited", components: {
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
  const page = (i: number) => ({ type: kind, title: "表題", ...(kind === "cover" ? { kicker: "案内" } : {}), ...(kind === "divider" ? { num: "1" } : {}),
    ...(kind === "page" ? { pageLayout: [kind, "alternate", "own"][i] } : { variant: i + 1 }) });
  const l = await loadDeck([page(1), page(0), page(2)], { ...o, theme: "acme", components,
    themeFiles: ["/w/acme.json"], files: { "/w/acme.json": JSON.stringify(theme) } });
  const root = "/w/acme.json（theme）.pageLayouts.";
  expect(seen).toEqual([`${root}${kind}.areas.logo.content[0]`, `${root}own.areas.logo.content[0]`]);
  const warnings = l.deck.warnings.filter((w) => w.includes("定義元の注意"));
  expect(warnings).toHaveLength(3);
  expect(warnings.join()).not.toContain("pageLayouts.alternate");
});
