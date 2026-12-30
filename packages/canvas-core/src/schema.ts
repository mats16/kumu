import { elementDefinitions, JSON_SCHEMA, SPEC_TYPE, type Schema } from "@kumu/elements/spec/schema";
export const CANVAS_SCHEMA: Schema = [{ apiVersion: ["canvas/v1"], kind: ["canvas"], name: "string", nodes: "elements" }, { $schema: "string", description: "string", groups: "elements", edges: "elements", layout: ["flow", "mindmap"], direction: ["right", "down"], theme: "inlineTheme", theme_name: "string", theme_file: "string" }];
export const GROUP_SCHEMA: Schema = [{ id: "string", title: "string" }, { group: "string", layout: ["flow", "mindmap"], direction: ["right", "down"] }];
/** Canvas の node に置ける部品。ホワイトボードは card を基本にし、図形で表せない中身（数・表・コード・画像・日程・グラフ）だけを足す。 */
export const CANVAS_ELEMENTS = ["card", "stat", "code", "table", "image", "gantt", "bars"] as const;
export const EDGE_SCHEMA: Schema = [{ id: "string", from: "string", to: "string" }, { label: "string", color: "color", arrowhead: "boolean", dash: "boolean", lineWidth: "positiveNumber" }];

export const CANVAS_CORNER_RADIUS = 0.15;

// 入れ子のセルやテーマにもページ用の説明がある。共有定義は書き換えず、制約だけを取り出す。
function constraints(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(constraints);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key, v]) => key !== "description" || typeof v !== "string")
    .map(([key, v]) => [key, constraints(v)]));
}

export function canvasSchema(): Record<string, unknown> {
  const defs = constraints(elementDefinitions()) as ReturnType<typeof elementDefinitions>;
  defs.themeInline.properties.cornerRadius.description = `Corner radius in inches. Defaults to ${CANVAS_CORNER_RADIUS}. pill uses half the shorter side`;
  const markup = "Use **bold**, <mark>emphasis</mark>, {32:text}, [name](https://example.com) or <br>. Only HTTP and HTTPS links are supported";
  // 記法は共通でも、寸法や装飾の既定値はホワイトボードに合わせる。
  const descriptions: Record<string, Record<string, string>> = {
    card: { text: markup, items: "Heading and text pairs. Text supports markup", accentBar: "Decorative strip on a rectangle or round-rectangle card", fontSize: "Body size in points. Defaults to 14", titleFontSize: "Heading size in points. Defaults to 16" },
    stat: { unit: "Unit after the value", caption: "Description below the value" },
    code: { title: "Bold heading above the code", src: "Path relative to the Canvas JSON file" },
    image: { src: "Image URL, file path or asset: reference", fit: "contain shows the entire image. cover crops to fit the frame" },
    gantt: { periods: "Period names from left to right", rows: "Periods start at 1. Bar endpoints from and to are inclusive" },
    table: { rows: `Cells grouped by row. ${markup}`, headerColumn: "Treat the first column as a header. Defaults to false" },
    bars: { ticks: "Show the value range below the bars. Defaults to true", max: "Scale limit. Defaults to the largest of the bar values, the threshold and 1",
      caption: "Description above the chart", unit: "Unit next to the caption", lineChart: "Line over vertical bars with its own scale",
      threshold: "Reference line on the bar scale", stacked: "Stack series values" },
  };
  for (const kind of CANVAS_ELEMENTS) {
    const fields = defs[`el_${kind}`].properties;
    delete fields.x;
    delete fields.y;
    fields.w = { ...SPEC_TYPE.positiveNumber.jsonSchema!(), description: "Box width in inches" };
    if (fields.h) fields.h.description = kind === "image" ? "Image height in inches" : "Minimum box height in inches";
    for (const [key, description] of Object.entries(descriptions[kind] ?? {})) fields[key].description = description;
  }
  const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
  const scope = { layout: { enum: ["flow", "mindmap"] }, direction: { enum: ["right", "down"] } };
  const object = (properties: object, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
  const allowed = CANVAS_ELEMENTS.map((k) => `el_${k}`);
  for (const k of allowed) defs[`canvas_${k}`] = { ...defs[k], properties: { ...defs[k].properties, id, group: id }, required: [...new Set([...defs[k].required, "id"])] };
  return {
    $schema: JSON_SCHEMA, title: "kumu Canvas (canvas/v1)", ...object({
      $schema: { type: "string" }, apiVersion: { const: "canvas/v1" }, kind: { const: "canvas" }, name: { type: "string" }, description: { type: "string" }, ...scope,
      theme: { $ref: "#/$defs/themeInline" }, theme_name: { type: "string" }, theme_file: { type: "string" },
      nodes: { type: "array", items: { oneOf: allowed.map((k) => ({ $ref: `#/$defs/canvas_${k}` })) } },
      groups: { type: "array", items: object({ id, title: { type: "string" }, group: id, ...scope }, ["id", "title"]) },
      edges: { type: "array", items: object({ id, from: id, to: id, label: { type: "string" }, color: defs.el_arrow.properties.color, arrowhead: { type: "boolean" }, dash: { type: "boolean" }, lineWidth: { type: "number", exclusiveMinimum: 0 } }, ["id", "from", "to"]) },
    }, ["apiVersion", "kind", "name", "nodes"]),
    allOf: ["theme", "theme_name", "theme_file"].flatMap((a, i, ks) => ks.slice(i + 1).map((b) => ({ not: { required: [a, b] } }))), $defs: defs,
  };
}
