import { elementDefinitions, JSON_SCHEMA, SPEC_TYPE, type Schema } from "@kumu/elements/spec/schema";
export const CANVAS_SCHEMA: Schema = [{ apiVersion: ["canvas/v1"], kind: ["canvas"], name: "string", nodes: "elements" }, { $schema: "string", groups: "elements", edges: "elements", layout: ["flow", "mindmap"], direction: ["right", "down"], theme: "inlineTheme", theme_name: "string", theme_file: "string" }];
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
  defs.themeInline.properties.cornerRadius.description = `角丸の半径（in。既定 ${CANVAS_CORNER_RADIUS}。pill は短辺の半分）`;
  const markup = "本文の記法は **太字**、<mark>強調</mark>、{32:文字}、[名前](https://example.com)、<br>。リンクは HTTP・HTTPS のみ";
  // 記法は共通でも、寸法や装飾の既定値はホワイトボードに合わせる。
  const descriptions: Record<string, Record<string, string>> = {
    card: { text: markup, items: "見出しと本文の組。本文には記法を使える", accentBar: "四角のカードに描く装飾帯", fontSize: "本文の大きさ（pt。既定 14）", titleFontSize: "見出しの大きさ（pt。既定 16）" },
    stat: { unit: "値に続けて書く単位", caption: "値の下の説明" },
    code: { title: "コードの上に置く太字の題", src: "Canvas の JSON からの相対パス" },
    image: { src: "画像の URL、ファイルのパス、または asset: で始まる参照", fit: "contain は全体を表示、cover は枠に合わせて切り抜く" },
    gantt: { periods: "期間の名前を左から並べる", rows: "期間の番号は 1 から始まる。バーの from と to は両端を含む" },
    table: { rows: `行ごとにセルを並べる。${markup}`, headerColumn: "1 列目を見出しの列にする（既定 false）" },
    bars: { ticks: "棒の値の範囲を下に表示する（既定 true）", max: "棒の上限。省略時は棒・目標値・1 の最大値",
      caption: "グラフの上の説明", unit: "説明に添える単位", lineChart: "縦の棒に別の尺度で重ねる折れ線",
      threshold: "棒と同じ尺度の基準線", stacked: "系列の値を積み上げる" },
  };
  for (const kind of CANVAS_ELEMENTS) {
    const fields = defs[`el_${kind}`].properties;
    delete fields.x;
    delete fields.y;
    fields.w = { ...SPEC_TYPE.positiveNumber.jsonSchema!(), description: "箱の幅（in）" };
    if (fields.h) fields.h.description = kind === "image" ? "画像の高さ（in）" : "箱の最小の高さ（in）";
    for (const [key, description] of Object.entries(descriptions[kind] ?? {})) fields[key].description = description;
  }
  const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
  const scope = { layout: { enum: ["flow", "mindmap"] }, direction: { enum: ["right", "down"] } };
  const object = (properties: object, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
  const allowed = CANVAS_ELEMENTS.map((k) => `el_${k}`);
  for (const k of allowed) defs[`canvas_${k}`] = { ...defs[k], properties: { ...defs[k].properties, id, group: id }, required: [...new Set([...defs[k].required, "id"])] };
  return {
    $schema: JSON_SCHEMA, title: "kumu Canvas（canvas/v1）", ...object({
      $schema: { type: "string" }, apiVersion: { const: "canvas/v1" }, kind: { const: "canvas" }, name: { type: "string" }, ...scope,
      theme: { $ref: "#/$defs/themeInline" }, theme_name: { type: "string" }, theme_file: { type: "string" },
      nodes: { type: "array", items: { oneOf: allowed.map((k) => ({ $ref: `#/$defs/canvas_${k}` })) } },
      groups: { type: "array", items: object({ id, title: { type: "string" }, group: id, ...scope }, ["id", "title"]) },
      edges: { type: "array", items: object({ id, from: id, to: id, label: { type: "string" }, color: defs.el_arrow.properties.color, arrowhead: { type: "boolean" }, dash: { type: "boolean" }, lineWidth: { type: "number", exclusiveMinimum: 0 } }, ["id", "from", "to"]) },
    }, ["apiVersion", "kind", "name", "nodes"]),
    allOf: ["theme", "theme_name", "theme_file"].flatMap((a, i, ks) => ks.slice(i + 1).map((b) => ({ not: { required: [a, b] } }))), $defs: defs,
  };
}
