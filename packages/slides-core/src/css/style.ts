import { isDict, SPEC_EL, specOk, type Obj } from "@kumu/elements/spec/schema";
import { specColor } from "@kumu/elements/spec/md";
import { cardBodyMode } from "../spec/card-body.ts";
import { cascade, inherited, type StyleNode } from "./cascade.ts";
import { color, length, type Sheet } from "./theme.ts";

const fields: Record<string, string> = {
  "font-size": "fontSize", "title-font-size": "titleFontSize", "font-weight": "bold", "text-align": "align", "vertical-align": "valign",
  "line-height": "lineSpacing", "row-height": "rowHeight", "border-width": "borderWidth", "border-color": "borderColor",
  "background-color": "backgroundColor", color: "color", padding: "padding", gap: "gap", shape: "shape",
};
type TextStyle = { size?: number; bold?: boolean; color?: string };
export type PageStyle = { title: TextStyle; lead: TextStyle; bg?: string; gap?: number };
export type ElementStyle = { values: Obj; bars?: Map<object, { fill?: string; color?: string }>; caption?: TextStyle; padding?: number; radius?: number; ink?: string; valueBold?: boolean };

function weight(value: string, fail: (message: string) => never) {
  if (value === "bold" || value === "700") return true;
  if (value === "normal" || value === "400") return false;
  return fail("Use font-weight: 400 or 700.");
}

function textStyle(node: StyleNode): TextStyle {
  const result: TextStyle = {};
  for (const declaration of node.properties.values()) {
    const { name, value, fail } = declaration;
    if (name === "font-size") {
      result.size = length(value, true, fail);
      if (result.size <= 0) fail("Use a positive font size.");
    } else if (name === "font-weight") result.bold = weight(value, fail);
    else if (name === "color") result.color = specColor(color(value, fail));
    else if (node.parent?.properties.get(name) !== declaration) fail(`Unsupported ${name} on ${node.type}. Use color, font-weight or font-size.`);
  }
  return result;
}

export function pageStyles(sheet: Sheet, page: Obj, kind: string) {
  const root = cascade(sheet.rules, kind, page, sheet.root);
  for (const [key, declaration] of root.properties) {
    if (inherited.has(key) || key === "background-color" || key === "gap") continue;
    if (kind !== "page" || key !== "padding") declaration.fail(`Unsupported ${key} on ${kind}. Use :root for deck-wide settings.`);
  }
  const elements = new WeakMap<object, ElementStyle>();
  const style: PageStyle = {
    title: textStyle(cascade(sheet.rules, "title", {}, root)),
    lead: textStyle(cascade(sheet.rules, "lead", {}, root)),
  };
  const bg = root.properties.get("background-color"), gap = root.properties.get("gap");
  if (bg) style.bg = specColor(color(bg.value, bg.fail));
  if (gap) style.gap = length(gap.value, false, gap.fail);

  function visit(items: unknown, parent: StyleNode) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!isDict(item) || !Object.hasOwn(SPEC_EL, item.type)) continue;
      const node = cascade(sheet.rules, item.type, item, parent);
      const values: Obj = {}, element: ElementStyle = { values };
      const schema = SPEC_EL[item.type]![1];
      const container = ["row", "stack", "grid", "frame", "group"].includes(item.type);
      for (const declaration of node.properties.values()) {
        const { name, value, fail } = declaration;
        const field = fields[name]!;
        if (item.type === "card" && name === "border-radius") { element.radius = length(value, false, fail); continue; }
        if (item.type === "card" && name === "color") { element.ink = specColor(color(value, fail)); continue; }
        if (item.type === "stat" && name === "padding") { element.padding = length(value, false, fail); continue; }
        if (!Object.hasOwn(schema, field)) {
          if (parent.properties.get(name) === declaration || (container && inherited.has(name))) continue;
          if (item.type === "gantt" && name === "color") continue;
          if (item.type === "stat" && name === "font-weight") continue;
          fail(`${name} is not supported on ${item.type}. Choose a property supported by its JSON component.`);
        }
        if (Object.hasOwn(item, field)) continue;
        if (name === "text-align" && parent.properties.get(name) === declaration && !specOk(value, schema[field]!) && specOk(value, SPEC_EL.text![1].align!)) continue;
        if (name.endsWith("color")) { values[field] = color(value, fail); continue; }
        const converted = name === "font-weight" ? weight(value, fail)
          : name === "line-height" ? Number(value.replace(/%$/, "")) * (value.endsWith("%") ? 1 : 100)
          : ["gap", "padding", "row-height"].includes(name) ? length(value, false, fail)
          : ["font-size", "title-font-size", "border-width"].includes(name) ? length(value, true, fail) : value;
        if (!specOk(converted, schema[field]!)) fail(`Invalid ${name}: ${value} on ${item.type}. Check kumu schema slides --brief.`);
        values[field] = converted;
      }
      if (item.type === "card" && values.align && node.properties.get("text-align") === parent.properties.get("text-align")) {
        const card = { ...values, ...item };
        if (cardBodyMode(card) !== "marked" || (card.align === "center" && card.valign === "middle")) delete values.align;
      }
      if (item.type === "stat") {
        const value = textStyle(cascade(sheet.rules, "value", {}, node));
        if (value.size !== undefined && !Object.hasOwn(item, "fontSize")) values.fontSize = value.size;
        if (value.color !== undefined && !Object.hasOwn(item, "color")) values.color = value.color;
        element.valueBold = value.bold;
        element.caption = textStyle(cascade(sheet.rules, "caption", {}, node));
      }
      if (item.type === "gantt" && Array.isArray(item.rows)) {
        element.bars = new Map();
        for (const row of item.rows) if (Array.isArray(row?.bars)) for (const bar of row.bars) if (isDict(bar)) {
          const part = cascade(sheet.rules, "bar", { status: "plan", ...bar }, node);
          for (const [key, declaration] of part.properties) if (!["color", "background-color"].includes(key) && declaration !== node.properties.get(key)) declaration.fail(`Use color or background-color on bar, not ${key}.`);
          const fill = part.properties.get("background-color"), ink = part.properties.get("color");
          element.bars.set(bar, { fill: fill && color(fill.value, fill.fail), color: ink && color(ink.value, ink.fail) });
        }
      }
      elements.set(item, element);
      if (container) visit(item.items, node);
    }
  }
  return { style, elements, add: (items: unknown) => visit(items, root) };
}
