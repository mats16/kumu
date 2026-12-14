import { inlineTokens } from "@kumu/core/inline";
import { childPointer } from "@kumu/core/origin";
import { isDict, type Obj } from "@kumu/elements/spec/schema";
import { cardBodyMode } from "@kumu/slides-core/spec/card-body";

export type Field = { text: string; pointer?: string; line?: number; continuations?: number[] };

export function inlineFields(raw: string, syntax: "slides" | "docs", origin: { pointer?: string; line?: number }, starts?: number[]): Field[] {
  const body: Field = { ...origin, text: "" }, fields = [body];
  let next = 0;
  inlineTokens(raw, syntax, (token, from) => {
    const value = token.kind === "link" ? token.url : token.kind === "break" ? "\n" : "text" in token ? token.text : "";
    // 記法の区切りにある改行は次の表示文字の先頭に寄せる。
    while (starts && next < starts.length && starts[next]! <= from) {
      (body.continuations ??= []).push(body.text.length);
      next++;
    }
    let field = body;
    if (token.kind === "link") {
      field = { ...origin, line: origin.line === undefined ? undefined : origin.line + next, text: "" };
      fields.push(field);
    }
    // URL 内の改行は URL の中で位置を持つが、表示文ではラベルの直後に重なる。
    while (starts && next < starts.length && starts[next]! < from + value.length) {
      (field.continuations ??= []).push(field.text.length + starts[next++]! - from);
      if (field !== body) (body.continuations ??= []).push(body.text.length);
    }
    field.text += value;
  });
  return fields;
}

// 同名の項目でも、題や札の記法はその項目を描く側が決める。配列は各要素に同じ規則を適用する。
type Rule = "plain" | "docs" | "slides" | "element" | "areas" | "json" | { readonly [key: string]: Rule };
const badge = { text: "plain" } as const;
const element = {
  title: "plain", name: "plain", text: "slides", label: "slides", alt: "plain", code: "plain", badge,
  num: "plain", value: "plain", values: "plain", unit: "plain", caption: "plain", subtitle: "plain",
  items: "element", rows: "element", nodes: "element", edges: "element",
  periods: "plain", note: "plain", bars: { text: "slides" }, marks: { text: "plain" },
  series: "plain", threshold: { value: "plain", label: "plain" }, lineChart: { values: "plain", unit: "plain", caption: "plain" },
} as const satisfies Rule;

function elementFields(value: Obj, format: keyof typeof formats): Rule {
  if (value.type === "card") {
    const plain = format !== "canvas" && cardBodyMode(value) === "plainItems";
    return { ...element, items: { title: "plain", text: plain ? "plain" : "slides" } };
  }
  if (value.type === "code") return { ...element, json: "json" };
  return element;
}

const formats = {
  document: { name: "plain", description: "plain", title: "docs", subtitle: "docs", cover: { lines: "plain", left: "plain" } },
  canvas: { name: "plain", description: "plain", groups: { title: "slides" }, edges: { label: "slides" }, nodes: "element" },
  deck: { name: "plain", description: "plain" },
  page: {
    title: "plain", subtitle: "plain", lead: "plain", speaker: { name: "plain", role: "plain", company: "plain" }, num: "plain",
    kicker: { text: "plain", num: "plain" }, takeaway: { text: "plain", subtitle: "plain" }, badges: badge,
    citation: "slides", text: "slides", body: "element", areas: "areas",
  },
  element: "element",
} as const satisfies Record<string, Rule>;

export function jsonFields(source: unknown, format: keyof typeof formats): Field[] {
  const fields: Field[] = [];
  function visit(value: unknown, rule: Rule, pointer: string) {
    if (rule === "json") {
      fields.push({ pointer, text: JSON.stringify(value, null, 2) });
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, rule, childPointer(pointer, i)));
    } else if (isDict(value)) {
      const children = rule === "element" ? elementFields(value, format) : rule;
      for (const [key, item] of Object.entries(value)) {
        const child = childPointer(pointer, key);
        if (rule === "areas") visit(item, "element", child);
        else if (typeof children === "object" && Object.hasOwn(children, key)) visit(item, children[key]!, child);
      }
    } else if (typeof value === "string" || typeof value === "number") {
      // リスト項目と表のセルは文字列でも書ける。札・kicker・takeaway の短縮形はプレーンテキスト。
      const syntax = rule === "element" ? "slides" : rule;
      const text = String(value);
      if (syntax === "slides" || syntax === "docs") fields.push(...inlineFields(text, syntax, { pointer }));
      else fields.push({ pointer, text });
    }
  }
  visit(source, formats[format], "");
  return fields;
}
