import { KumuError } from "@kumu/core/errors";
import type { SourceOrigin } from "@kumu/core/origin";
import { nearKey } from "@kumu/core/schema";
import { SPEC_EL } from "@kumu/elements/spec/schema";

type Match = { type?: string; id?: string; classes: string[]; attributes: [string, string][]; direct: boolean };
type Declaration = { name: string; value: string; fail: (message: string) => never };
type Rule = { path: Match[]; rank: number[]; declarations: Declaration[] };
export type StyleNode = { type: string; data: Record<string, unknown>; parent?: StyleNode; variables: Map<string, string>; properties: Map<string, Declaration> };
const types = ["root", "page", "blank", "cover", "divider", "title", "lead", "bar", "caption", "value", ...Object.keys(SPEC_EL)];
export const inherited: ReadonlySet<string> = new Set(["font-size", "font-weight", "color", "text-align"]);

function selector(text: string, declarations: Declaration[], fail: Declaration["fail"]): Rule {
  const path: Match[] = [], rank = [0, 0, 0];
  let rest = text.trim().replace(/::(caption|value)$/, " > $1");
  while (rest) {
    const direct = path.length > 0 && rest.startsWith(">");
    if (direct) rest = rest.slice(1).trimStart();
    const start = rest;
    const type = /^(?:[a-z][\w-]*|:root|\*)/.exec(rest)?.[0];
    const match: Match = { direct, classes: [], attributes: [] };
    if (type) {
      rest = rest.slice(type.length);
      if (type !== "*") {
        match.type = type === ":root" ? "root" : type;
        if (!types.includes(match.type) || type === "root") fail(`Unknown selector ${type}. Use :root or a slide component such as card.`);
        rank[type === ":root" ? 1 : 2]++;
      }
    }
    while (rest) {
      const token = /^([.#])([\w-]+)|^\[([\w-]+)=(?:"([^"\]]*)"|'([^'\]]*)'|([\w-]+))\]/.exec(rest);
      if (!token) break;
      if (token[1] === "#") { if (match.id) fail("Use one ID per selector."); match.id = token[2]; rank[0]++; }
      else {
        if (token[1]) match.classes.push(token[2]!);
        else match.attributes.push([token[3]!, token[4] ?? token[5] ?? token[6]!]);
        rank[1]++;
      }
      rest = rest.slice(token[0].length);
    }
    if (rest === start || (rest && !/^[\s>]/.test(rest))) fail(`Unsupported selector ${text}. Use component, .class, #id, [key=value], descendant or >.`);
    path.push(match);
    rest = rest.trimStart();
  }
  if (!path.length || path.some((part, index) => index && part.type === "root")) fail(`Invalid selector ${text}.`);
  return { path, rank, declarations };
}

function matches(path: Match[], node: StyleNode): boolean {
  let candidates = new Set([node]);
  for (let index = path.length - 1; index >= 0; index--) {
    const part = path[index]!, parents = new Set<StyleNode>();
    for (const current of candidates) {
      if (part.type ? current.type !== part.type : current.type === "root") continue;
      if (part.id && current.data.id !== part.id) continue;
      if (part.classes.some(name => !String(current.data.class ?? "").split(/\s+/).includes(name))) continue;
      if (part.attributes.some(([key, value]) => !Object.hasOwn(current.data, key) || String(current.data[key]) !== value)) continue;
      if (!index) return true;
      for (let parent = current.parent; parent; parent = parent.parent) {
        parents.add(parent);
        if (part.direct) break;
      }
    }
    candidates = parents;
  }
  return false;
}

export function parseCss(source: string, label: string, origin: SourceOrigin, properties: string[]): Rule[] {
  const rules: Rule[] = [];
  let start = 0, line = 1, quote = "", depth = 0, inRule = false;
  const selectors: { text: string; line: number }[] = [];
  let declarations: Declaration[] = [];
  const errorAt = (number: number) => (message: string): never => {
    throw new KumuError(`${label}:${number}: ${message}`, { ...origin, line: number });
  };
  let buffer = "";
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (char === "\n") line++;
    if (!buffer && !char.trim()) continue;
    if (!buffer) start = line;
    if (quote) {
      buffer += char;
      if (char === "\\") buffer += source[++index] ?? "";
      else if (char === quote) quote = "";
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      if (end < 0) errorAt(line)("Unclosed comment. Add */.");
      line += source.slice(index, end).split("\n").length - 1;
      index = end + 1;
      if (buffer) buffer += " ";
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    if (!inRule && (char === "," || char === "{")) {
      selectors.push({ text: buffer.trim(), line: start });
      inRule = char === "{";
      buffer = "";
    } else if (inRule && !depth && (char === ";" || char === "}")) {
      const fail = errorAt(start);
      if (buffer.trim()) {
        const colon = buffer.indexOf(":"), name = buffer.slice(0, colon).trim(), value = buffer.slice(colon + 1).trim();
        if (colon < 1 || !value || /!\s*important$/i.test(value)) fail("Expected property: value; without !important.");
        if (!/^--[\w-]+$/.test(name) && !properties.includes(name)) {
          const suggestion = nearKey(name, properties);
          fail(`Unknown CSS property ${name}. ${suggestion ? `Use ${suggestion}.` : `Allowed: ${properties.join(", ")}.`}`);
        }
        declarations.push({ name, value, fail });
      }
      buffer = "";
      if (char === "}") {
        for (const entry of selectors) rules.push(selector(entry.text, declarations, errorAt(entry.line)));
        selectors.length = 0;
        declarations = []; inRule = false;
      }
    } else {
      if (char === "{") depth++;
      if (char === "}" && --depth < 0) errorAt(line)("Unexpected }.");
      buffer += char;
    }
  }
  if (selectors.length || buffer.trim() || quote) errorAt(line)("Incomplete CSS. Use :root { --accent: #0055CC; } or component { property: value; }.");
  return rules.sort((left, right) => left.rank[0]! - right.rank[0]! || left.rank[1]! - right.rank[1]! || left.rank[2]! - right.rank[2]!);
}

export function cascade(rules: Rule[], type: string, data: StyleNode["data"], parent?: StyleNode): StyleNode {
  const variables = new Map(parent?.variables), properties = new Map<string, Declaration>();
  const node = { type, data, parent, variables, properties };
  const local = new Map<string, Declaration>();
  for (const rule of rules) if (matches(rule.path, node)) for (const declaration of rule.declarations) local.set(declaration.name, declaration);
  const resolving = new Set<string>();
  function expand(declaration: Declaration): string {
    const { value, fail } = declaration;
    if (!value.startsWith("var(")) return value;
    const match = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)$/.exec(value);
    if (!match) return fail(`Invalid ${value}. Use var(--name) or var(--name, fallback).`);
    return resolve(match[1]!) ?? match[2]?.trim() ?? fail(`Undefined ${match[1]}. Define it on :root or an ancestor.`);
  }
  function resolve(name: string): string | undefined {
    const declaration = local.get(name);
    if (!declaration) return variables.get(name);
    if (resolving.has(name) || resolving.size >= 64) declaration.fail(`Cyclic or too deep CSS variable ${name}.`);
    resolving.add(name);
    const value = expand(declaration);
    resolving.delete(name);
    variables.set(name, value);
    local.delete(name);
    return value;
  }
  for (const [name, declaration] of parent?.properties ?? []) if (inherited.has(name)) properties.set(name, declaration);
  for (const [name, declaration] of local) {
    if (name.startsWith("--")) resolve(name);
    else properties.set(name, { ...declaration, value: expand(declaration) });
  }
  return node;
}
