import { specSchema, type Schema } from "@kumu/slides-core/spec/schema";
export const CANVAS_SCHEMA: Schema = [{ apiVersion: ["canvas/v1"], kind: ["canvas"], name: "string", nodes: "elements" }, { $schema: "string", groups: "elements", edges: "elements", layout: ["flow", "mindmap"], direction: ["right", "down"], theme: "inlineTheme", theme_name: "string", theme_file: "string" }];
export const GROUP_SCHEMA: Schema = [{ id: "string", title: "string" }, { group: "string", layout: ["flow", "mindmap"], direction: ["right", "down"] }];
/** Canvas の node に置ける部品。ホワイトボードは card を基本にし、図形で表せない中身（数・表・コード・画像・日程・グラフ）だけを足す。 */
export const CANVAS_ELEMENTS = ["card", "stat", "code", "table", "image", "gantt", "bars"] as const;
export const EDGE_SCHEMA: Schema = [{ id: "string", from: "string", to: "string" }, { label: "string", color: "color", arrowhead: "boolean", dash: "boolean", lineWidth: "positiveNumber" }];

export function canvasSchema(): Record<string, unknown> {
  const slides = specSchema(), defs = slides.$defs;
  const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
  const scope = { layout: { enum: ["flow", "mindmap"] }, direction: { enum: ["right", "down"] } };
  const object = (properties: object, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
  const allowed = CANVAS_ELEMENTS.map((k) => `el_${k}`);
  for (const k of allowed) defs[`canvas_${k}`] = { ...defs[k], properties: { ...defs[k].properties, id, group: id }, required: [...new Set([...defs[k].required, "id"])] };
  return {
    $schema: slides.$schema, title: "kumu Canvas（canvas/v1）", ...object({
      $schema: { type: "string" }, apiVersion: { const: "canvas/v1" }, kind: { const: "canvas" }, name: { type: "string" }, ...scope,
      theme: { $ref: "#/$defs/themeInline" }, theme_name: { type: "string" }, theme_file: { type: "string" },
      nodes: { type: "array", items: { oneOf: allowed.map((k) => ({ $ref: `#/$defs/canvas_${k}` })) } },
      groups: { type: "array", items: object({ id, title: { type: "string" }, group: id, ...scope }, ["id", "title"]) },
      edges: { type: "array", items: object({ id, from: id, to: id, label: { type: "string" }, color: defs.el_arrow.properties.color, arrowhead: { type: "boolean" }, dash: { type: "boolean" }, lineWidth: { type: "number", exclusiveMinimum: 0 } }, ["id", "from", "to"]) },
    }, ["apiVersion", "kind", "name", "nodes"]),
    allOf: ["theme", "theme_name", "theme_file"].flatMap((a, i, ks) => ks.slice(i + 1).map((b) => ({ not: { required: [a, b] } }))), $defs: defs,
  };
}
