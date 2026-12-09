import { expect, test } from "bun:test";
import { KumuError } from "../src/errors.ts";
import { childPointer } from "../src/origin.ts";
import { ancestorPointers, getAtPointer, parsePointer, setAtPointer, unescapePointerToken } from "../src/pointer.ts";

test("RFC 6901 トークンのエスケープと復元が往復し、不正な ~ を拒否する", () => {
  expect(childPointer("", "a/b~c")).toBe("/a~1b~0c");
  expect(unescapePointerToken("a~1b~0c")).toBe("a/b~c");
  expect(unescapePointerToken("~01")).toBe("~1");
  expect(() => unescapePointerToken("bad~2")).toThrow(KumuError);
  expect(() => parsePointer("body/0")).toThrow(KumuError);
});

test("プロトタイプ汚染につながるキーを拒否する", () => {
  for (const bad of ["/__proto__/polluted", "/constructor/prototype", "/a/prototype/b"]) {
    expect(() => parsePointer(bad)).toThrow(KumuError);
    expect(() => getAtPointer({}, bad)).toThrow(KumuError);
    expect(() => setAtPointer({}, bad, 1)).toThrow(KumuError);
  }
});

test("ancestorPointers がルートから順に祖先を返す", () => {
  expect(ancestorPointers("")).toEqual([""]);
  expect(ancestorPointers("/body/0/items/1")).toEqual(["", "/body", "/body/0", "/body/0/items", "/body/0/items/1"]);
});

test("getAtPointer・setAtPointer は元ツリーを壊さずに読み書きし、範囲外で止める", () => {
  const doc = { title: "比較", body: [{ type: "row", items: [{ type: "card", title: "A" }, { type: "card", title: "B" }] }] };
  expect(getAtPointer(doc, "")).toEqual({ found: true, value: doc });
  expect(getAtPointer(doc, "/body/0/items/1")).toEqual({ found: true, value: { type: "card", title: "B" } });
  expect(getAtPointer(doc, "/body/0/items/2")).toEqual({ found: false, value: undefined });
  expect(getAtPointer(doc, "/body/0/items/01")).toEqual({ found: false, value: undefined });
  expect(getAtPointer(doc, "/missing")).toEqual({ found: false, value: undefined });

  const patched = setAtPointer(doc, "/body/0/items/1", { type: "card", title: "B改" }) as typeof doc;
  expect(patched.body[0]!.items[1]!.title).toBe("B改");
  expect(doc.body[0]!.items[1]!.title).toBe("B");
  expect(setAtPointer(doc, "", { replaced: true })).toEqual({ replaced: true });
  expect(() => setAtPointer(doc, "/body/0/items/5", {})).toThrow(KumuError);
  expect(() => setAtPointer(doc, "/body/0/missing", {})).toThrow(KumuError);
});
