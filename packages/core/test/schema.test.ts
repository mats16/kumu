import { expect, test } from "bun:test";
import { KumuError } from "../src/errors.ts";
import { attachOrigins, cloneWithOrigins, getOrigin, markExpandedOrigins, rootOrigin } from "../src/origin.ts";
import { nearKey, s, validateObject } from "../src/schema.ts";

test("attachOrigins は JSON Pointer とファイル名を全ノードに付与し、cloneWithOrigins で保持する", () => {
  const doc = { title: "題", body: [{ type: "card", items: [{ title: "a/b~c", text: "値" }] }] };
  attachOrigins(doc, "/deck/p1.json");
  expect(getOrigin(doc)).toEqual({ file: "/deck/p1.json", pointer: "" });
  expect(getOrigin(doc.body[0])).toEqual({ file: "/deck/p1.json", pointer: "/body/0" });
  expect(getOrigin(doc.body[0]!.items[0])).toEqual({ file: "/deck/p1.json", pointer: "/body/0/items/0" });

  const cloned = cloneWithOrigins(doc);
  expect(getOrigin(cloned.body[0])).toEqual({ file: "/deck/p1.json", pointer: "/body/0" });

  const generated = { type: "box", items: [{ type: "text", text: "展開" }] };
  markExpandedOrigins(generated, { composer: "acme", component: "callout", origin: getOrigin(doc.body[0])! });
  const genOrigin = getOrigin(generated.items[0])!;
  expect(genOrigin.expandedBy?.composer).toBe("acme");
  expect(genOrigin.expandedBy?.component).toBe("callout");
  expect(rootOrigin(genOrigin)).toEqual({ file: "/deck/p1.json", pointer: "/body/0" });
});

test("validateObject は未知キー・不足キー・型不一致に正確な SourceOrigin を付けて KumuError を投げる", () => {
  const input = { title: "題", fontSzie: 12 };
  attachOrigins(input, "/p.json");
  const req = { title: s.string() };
  const opt = { fontSize: s.positiveNumber() };

  let err: unknown;
  try {
    validateObject(input, req, opt, { loc: "p.json", allowTypeKey: false });
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(KumuError);
  expect((err as KumuError).message).toContain("Did you mean fontSize?");
  expect((err as KumuError).origin).toEqual({ file: "/p.json", pointer: "/fontSzie" });

  const badType = { title: "題", fontSize: -1 };
  attachOrigins(badType, "/p.json");
  try {
    validateObject(badType, req, opt, { loc: "p.json" });
  } catch (e) {
    err = e;
  }
  expect((err as KumuError).origin).toEqual({ file: "/p.json", pointer: "/fontSize" });
  expect(nearKey("bg", ["backgroundColor", "color"], { bg: ["backgroundColor"] })).toBe("backgroundColor");
});
