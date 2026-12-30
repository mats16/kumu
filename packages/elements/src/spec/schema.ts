// 部品とテーマのフィールド定義・検証・JSON Schema。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { nearKey as coreNearKey, s, validateObject, type Infer, type SchemaType } from "@kumu/core/schema";
import { ALIGN_KEYS, API_VERSION, B_VMAX, BOX_SHAPES, NUM_KEYS, NUM_SHAPES, RECT_SHAPES, SHAPE_KEYS as DECK_SHAPE_KEYS, TABLE_BORDERS, VALIGN_KEYS } from "./vocabulary.ts";
import { B_SERIES, FIXED, GANTT_STATUS, NAMED, ROLE, TONES, ROLE_COLOR_NAMES, type RoleColor } from "../palette.ts";

/** キーの型: SPEC_TYPE の自己説明的な型名か、選ぶ値の並び。 */
export type FieldType = string | readonly string[];
export type FieldMap = Record<string, FieldType>;
/** (要るキー, 書けるキー) */
export type Schema = readonly [FieldMap, FieldMap];
export type Obj = Record<string, any>;

const SHAPE_KEYS = [...DECK_SHAPE_KEYS, "pill"] as const, NUM_SHAPE_KEYS = NUM_SHAPES, GANTT_KEYS = Object.keys(GANTT_STATUS);
export const has = (o: object, k: unknown): boolean => typeof k === "string" && Object.hasOwn(o, k);
export const isDict = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

export const _GEO: FieldMap = { id: "string", w: "width", h: "positiveNumber", x: "nonNegativeNumber", y: "nonNegativeNumber" };
// 型は composer の BuiltinElementJson がキーと型を読むため、値のままの形で持つ。
const EL = {
  text: [{ text: "markup" }, { fontSize: "positiveNumber", color: "color", bold: "boolean", align: ALIGN_KEYS, mono: "boolean", padding: "nonNegativeNumber", lineSpacing: "positiveNumber", paragraphSpacing: "nonNegativeNumber", backgroundColor: "color", borderColor: "color", dash: "boolean", borderWidth: "positiveNumber", shape: SHAPE_KEYS, valign: VALIGN_KEYS }],
  tag: [{ text: "markup" }, { fontSize: "positiveNumber", color: "color", bold: "boolean", align: ALIGN_KEYS, mono: "boolean", padding: "nonNegativeNumber", backgroundColor: "color", shape: BOX_SHAPES }],
  card: [{}, { title: "string", text: "markup", items: "cardItems", backgroundColor: "color", borderColor: "color", itemPitch: "positiveNumber", fontSize: "positiveNumber", titleFontSize: "positiveNumber", icon: "string", num: "stringOrInteger", image: "string", numShape: NUM_SHAPE_KEYS, align: ["left", "center"] as const, valign: ["top", "middle"] as const, shape: BOX_SHAPES, accentBar: "accentBar", badge: "elementBadge" }],
  stat: [{ value: "stringOrNumber" }, { unit: "string", caption: "string", subtitle: "string", fontSize: "positiveNumber", color: "color", backgroundColor: "color", borderColor: "color", align: ["left", "center"] as const, shape: RECT_SHAPES }],
  code: [{}, { code: "string", src: "string", json: "json", lines: "lineSpan", highlightLines: "positiveIntegers", fontSize: "positiveNumber", title: "string", shape: RECT_SHAPES }],
  table: [{ rows: "tableRows" }, { columnRatios: "positiveNumbers", headerRows: "nonNegativeInteger", headerColumn: "boolean", zebra: "boolean", columnAlign: "columnAligns", valign: VALIGN_KEYS, borders: TABLE_BORDERS, monoColumns: "positiveIntegers", fontSize: "positiveNumber", rowHeight: "rowHeight", backgroundColors: "tableFills" }],
  image: [{ src: "string" }, { alt: "string", fit: ["contain", "cover"] as const, borderColor: "color", badge: "elementBadge" }],
  icon: [{ icon: "string" }, { size: "positiveNumber", color: "color" }],
  num: [{ num: "stringOrInteger" }, { size: NUM_KEYS, backgroundColor: "color", shape: NUM_SHAPE_KEYS }],
  list: [{ items: "listItems" }, { icon: "string", start: "positiveInteger", digits: "positiveInteger", size: NUM_KEYS, shape: NUM_SHAPE_KEYS, gap: "nonNegativeNumber", markColor: "color" }],
  box: [{}, { backgroundColor: "color", borderColor: "color", dash: "boolean", borderWidth: "positiveNumber", shape: SHAPE_KEYS }],
  arrow: [{ from: "point", to: "point" }, { color: "color", arrowhead: "boolean", dash: "boolean", lineWidth: "positiveNumber", route: ["straight", "bent"] as const, label: "markup", labelSide: ["top", "bottom", "left", "right"] as const, offset: "number", fromOffset: "number", toOffset: "number", num: "positiveInteger", depth: "positiveNumber" }],
  gantt: [{ periods: "periods", rows: "ganttRows" }, { today: "positiveNumber", shape: RECT_SHAPES }],
  bars: [{ items: "barItems" }, { unit: "string", caption: "string", max: "positiveNumber", ticks: "boolean", horizontal: "boolean", lineChart: "barLineChart", threshold: "barThreshold", series: "barSeries", stacked: "boolean" }],
  row: [{ items: "nonEmptyElements" }, { gap: "nonNegativeNumber", itemRatios: "positiveNumbers", arrows: "boolean", valign: ["top", "middle"] as const }],
  stack: [{ items: "nonEmptyElements" }, { gap: "nonNegativeNumber" }],
  grid: [{ items: "nonEmptyElements", columns: "positiveInteger" }, { gap: "nonNegativeNumber" }],
  group: [{ items: "nonEmptyElements", h: "positiveNumber" }, { title: "markup", icon: "string", iconColor: "color", borderColor: "color", dash: "boolean", borderWidth: "positiveNumber", backgroundColor: "color" }],
  frame: [{ items: "nonEmptyElements", h: "positiveNumber" }, {}],
  flow: [{ nodes: "flowNodes", edges: "flowEdges" }, {}],
} as const satisfies Record<string, Schema>;
export type SpecEl = typeof EL;
export const SPEC_EL: Record<string, Schema> = EL;
// 入れ子の形も、composer.ts の型がキーと型を読むため、値のままの形で持つ。
export const LIST_ITEM = [{}, { text: "markup", title: "string", icon: "string", num: "stringOrInteger", image: "string" }] as const satisfies Schema;
export const TABLE_CELL = [{ text: "markup" }, { colspan: "positiveInteger", rowspan: "positiveInteger", backgroundColor: "color", color: "color", align: ALIGN_KEYS, valign: VALIGN_KEYS }] as const satisfies Schema;
export const GANTT_ROW = [{ name: "string" }, { bars: "ganttBars", marks: "ganttMarks", note: "string" }] as const satisfies Schema;
export const GANTT_BAR = [{ from: "positiveInteger", to: "positiveInteger" }, { text: "string", status: GANTT_KEYS }] as const satisfies Schema;
export const GANTT_MARK = [{ at: "positiveNumber", text: "string" }, {}] as const satisfies Schema;
const pick = <T extends FieldMap, const K extends readonly (keyof T & string)[]>(o: T, ks: K): Pick<T, K[number]> => Object.fromEntries(ks.map((k) => [k, o[k]])) as Pick<T, K[number]>;
/** flow のノード（tag のキーと id）と矢印（arrow のキーのうち、線の見た目と札・番号。経路は flow が決める） */
export const FLOW_NODE = [{ id: "string", ...EL.tag[0] }, EL.tag[1]] as const satisfies Schema;
export const FLOW_EDGE = [{ from: "string", to: "string" }, pick(EL.arrow[1], ["color", "arrowhead", "dash", "lineWidth", "label", "labelSide", "num"])] as const satisfies Schema;
export const MARK_KEYS = ["icon", "num", "image"] as const;
export const CARD_ITEM = [{ title: "string", text: "markup" }, {}] as const satisfies Schema;
export const BARS_ITEM = [{ name: "string" }, { value: "nonNegativeNumber", values: "barValues", highlight: "boolean", tentative: "barTentative" }] as const satisfies Schema;
export const BARS_LINE = [{ values: "barLineValues" }, { unit: "string", caption: "string" }] as const satisfies Schema;
/** ページの右上の札。文字の色は地の色から決まる */
export const BADGE = [{ text: "string" }, { backgroundColor: "color" }] as const satisfies Schema;
export const ELEMENT_BADGE = [{ text: "string" }, { backgroundColor: "color" }] as const satisfies Schema;
export const BARS_THRESHOLD = [{ value: "nonNegativeNumber" }, { label: "string" }] as const satisfies Schema;
export const DECK_THEME_KEYS = ["theme", "theme_name", "theme_file"] as const;
export const SPEC_THEME: Schema = [{}, { description: "string", font: "string", mono: "string", copyright: "string", company: "string", cornerRadius: "nonNegativeNumber", colors: "themeColors", footer: "themeFooter", badgeSlot: "themeSlot", pageLayouts: "themePageLayouts", cover: "themeVariants", divider: "themeVariants" }];
export const SPEC_UNIT: Record<string, string> = {
  w: "Width in inches", h: "Height in inches", x: "Horizontal position in inches from the top left of the enclosing frame or group",
  cornerRadius: "Corner radius in inches for round-rectangle and default filled boxes. Defaults to 0.1. Does not affect pill",
  y: "Vertical position in inches from the top left of the enclosing frame or group", fontSize: "Text size in points", "icon.size": "Icon size in inches",
  "num.size": "xsmall for arrow numbers and legends, small for diagram markers, medium (default) for cards and steps, large for large sections",
  base: "Relative path to the source page, including cover, divider or blank. The spotlight follows edits to that page and dims everything outside the focus with a translucent black layer",
  focus: "IDs of elements or flow nodes on the base page. One rectangular opening encloses them all by default",
  margin: "Space around focused elements in inches. Defaults to 0.3",
  "spotlight.text": "Bold markup for a dark background, centered 0.5 in below the opening. If the middle of the text overlaps underlying text by over a third of the text height, it moves down. It moves above the opening if it would leave the page or be more than 2 in away. The centered box spans the widest available body space and shifts inward near edges to fit 4 in or the width of the opening",
  "spotlight.fontSize": "Text size in points. Defaults to 24",
  separate: "Use separate openings to dim the gaps. Openings less than 0.3 in apart merge. Defaults to one opening around all elements",
  variant: "One-based index into the theme's cover or divider variants. Only 1 is available if none are defined",
  pageLayout: "Built-in page (default), image-left or image-right, or a name from the theme's pageLayouts",
  fit: "contain (default) shows the entire image. cover fills the frame and crops around the center",
  background: "Full-page image behind the text", gap: "Space between elements in inches", id: "Name referenced by arrow.from and arrow.to",
  borderColor: "Border color", borderWidth: "Border width in points", "arrow.lineWidth": "Line width in points", arrowhead: "Show an arrowhead. Defaults to true",
  "stat.caption": "Single line below the number identifying the measure", "bitem.value": "Value for a single series", "bitem.values": "One value per series in series order",
  "bitem.highlight": "Highlight this bar and gray out the rest. Incompatible with series",
  "bitem.tentative": "Dotted outlines for provisional values. With series, use an array of series numbers to mark only those series",
  subtitle: "One line below the heading", "stat.subtitle": "Small note below the caption",
  takeaway: "Conclusion in a dark band at the foot of the page. Supply text or {text, subtitle?, shape?} with shape rectangle or round-rectangle",
  backgroundColor: "Fill determines text color. Omit color when setting a fill",
  badges: "Right-aligned row of page badges such as GA, Beta or Confidential, in input order at the upper right. Uses badgeSlot or the corner and fixed 10 pt bold type. Use tag in the body",
  badgePlacement: "slot (default) uses the theme's badgeSlot with rounded 0.26 in badges. corner places square-cornered 0.34 in badges at the top right",
  "page.kicker": "Small heading above the title. Supply text or {text, num?, placement?}. Set placement to title or use corner for a top-left tab",
  badge: "One badge attached to a card or image. Supply text or {text, backgroundColor?}. Position, shape, text color and size are automatic",
  "elementBadge.text": "One nonempty line of plain text",
  "elementBadge.backgroundColor": "Defaults to the parent border color and adjusts for contrast on matching light or dark fills. Page badges default to an outline",
  "badge.text": "One line of plain text",
  "badge.backgroundColor": "Badge fill determines text color. Omit for an outline",
  badgeSlot: "Upper-right slot in inches. Badges align right. Defaults to the right end of the body page kicker row at x=9.73, y=0.4, w=3.0",
  "blank.backgroundColor": "Page background color", "blank.footer": "Set false to hide the footer and page number",
  periods: "Column labels such as months or weeks, starting at column 1 on the left", "grid.columns": "Number of columns", "icon.icon": "Iconify name such as tabler:cloud", "num.num": "Number inside the circle",
  lineSpacing: "Line spacing as a percentage. 100 is single spacing",
  authorNotes: "Private notes omitted from slides and speaker notes. Editing these alone does not rebuild the page",
  suppress: "Suppress lint warnings with a reason. Errors cannot be suppressed. Editing these alone does not rebuild the page",
  paragraphSpacing: "Space between paragraphs in points", padding: "Space between box edge and text in inches",
  itemPitch: "Distance between successive item tops in inches. Requires items with plain descriptions on a light CARD or PANEL. Use gap for spacing between elements",
  route: "bent creates an elbow between two IDs. Lines attach to boxes at both ends. To choose sides, omit route and use <id>.<side> for both from and to",
  today: "Position of the vertical line. 1 is the left edge of the first column and 1.5 is its center",
  labelSide: "Horizontal lines use top (default) or bottom. Vertical lines use right (default) or left",
  "arrow.num": "Number from 1 to 99 in an xsmall circle matching the line. Placement avoids other lines and prefers the middle of the label segment excluding the arrowhead. Match the number in a list below the diagram",
  depth: "Depth in inches of a U-shaped arrow between sides facing the same way, measured from the outermost side to the bend. Omit to avoid other elements, lines and labels automatically",
  fromOffset: "Shift the start along its edge from the center in inches. Positive moves right or down. Use IDs at both ends and omit offset",
  toOffset: "Shift the end along its edge from the center in inches. Positive moves right or down. Use IDs at both ends and omit offset",
  offset: "Shift from the box center in inches, positive down for horizontal lines and right for vertical lines. Offset lines do not attach to boxes, allowing two lines between the same boxes",
  "bars.unit": "Suffix for each value", "stat.unit": "Unit at half the number's font size",
  horizontal: "Use horizontal bars for long labels or rankings. Vertical bars are the default for changes over time",
  "bars.caption": "One centered line above the bars identifying the measure. Omit if the title or lead already explains it",
  ticks: "Show an axis and gray tick labels below horizontal bars or left of vertical bars. Spacing is automatic. Without max the axis ends at a round value covering the largest bar. Use a round max to label the last tick. Omit if bar labels suffice",
  "bars.max": "Scale limit such as 100 for percentages. Without a limit the largest bar fills the available space",
  series: "Two to four series names. Provide one values array per item. The legend above the bars shows unit once on the right. Colors are automatic. Incompatible with highlight, lineChart and horizontal",
  stacked: "Stack series with totals above bars and values inside segments. Requires series. Defaults to grouped bars",
  "bars.lineChart": "Line above vertical bars with an independent scale for rates or cumulative values. Compatible with threshold",
  "bars.threshold": "Dotted ACCENT line for a target or limit on the bar scale only",
  values: "One value per bar in items order",
  "code.highlightLines": "Lines in bold accent text, numbered from 1 within the displayed range",
  "code.title": "Terminal title bar with window controls. Lines beginning with \"$ \" are bold ON_INVERSE commands. Other lines are gray output",
  "table.headerRows": "Number of header rows. Defaults to 1. Use 0 for none",
  "table.headerColumn": "Treat the first column as a header. Defaults to true", monoColumns: "One-based indices of monospace columns",
  "table.rowHeight": "Minimum row height in inches, optionally one value per row", "table.valign": "Vertical cell alignment. Defaults to middle",
  borders: "rows (default) shows horizontal rules, grid includes vertical rules and outer borders for merged cells, none hides all rules",
  colspan: "Number of columns to merge to the right. Omit covered cells as in HTML",
  rowspan: "Number of rows to merge downward. Omit covered cells from subsequent rows",
  "cell.backgroundColor": "Cell fill determines text color, using ON_INVERSE on dark fills. Use backgroundColors for whole rows or columns",
  "cell.color": "Text color. Unavailable for filled cells, including header rows and fills set by backgroundColors",
  "cell.align": "Horizontal alignment. Defaults to columnAlign", "cell.valign": "Vertical alignment. Defaults to the table's valign",
  "list.icon": "Iconify name for all markers. Defaults to numbering",
  start: "First number. Defaults to 1. Items with their own markers also count",
  "card.shape": "Defaults to round-rectangle or rectangle with an accent bar. pill uses half the shorter side as its radius",
  "card.numShape": "Shape of the number marker", "text.shape": "pill uses half the shorter side as its radius",
  "tag.shape": "Defaults to round-rectangle. pill uses half the shorter side as its radius", "box.shape": "pill uses half the shorter side as its radius",
  "stat.shape": "Box shape. Defaults to round-rectangle", "code.shape": "Code box shape. Defaults to round-rectangle",
  "gantt.shape": "Gantt bar shape. Defaults to round-rectangle",
  accentBar: "Decorative strip inside a rectangle or round-rectangle card. Set side to left or top and color to a color role",
  columnRatios: "Relative column widths. w sets total table width in inches", itemRatios: "Relative item widths. w sets total row width in inches",
  columnAlign: "Horizontal text alignment per column", "card.fontSize": "Body size in points. Defaults to 11",
  "card.titleFontSize": "Title size in points. Defaults to bold at the body size",
  "list.size": "Marker size as for num. Defaults to medium",
  "list.markColor": "Number circle fill (default ACCENT) or icon color (default body text color). Number text adjusts to the fill. Match arrow colors in a diagram legend",
  "list.gap": "Space between items in inches. Defaults to 0.16", "item.text": "Body text or a gray note under a heading",
  "item.title": "Bold heading at body size", "item.icon": "Iconify name for this marker",
  "item.num": "Number for this item", "item.image": "Marker image such as a logo, using image.src syntax",
  "flow.nodes": "Tags positioned automatically in columns from left to right by edge direction, top to bottom in input order. Columns divide the body width equally. Each line separated by <br> must fit its column",
  "flow.edges": "Automatically routed arrows. Adjacent columns use straight lines or elbows. Backward or skipping edges run outside to avoid nodes",
  "node.id": "Name referenced by edge endpoints and external arrows. Unique across the page",
  "edge.from": "Source node ID. Use <id>.<side> on both endpoints to choose top, bottom, left or right",
  "edge.to": "Target node ID. Include <id>.<side> if from includes a side",
  "code.code": "Literal code without markup. Supply exactly one of code, src or json",
  "code.src": "UTF-8 file relative to the page JSON directory. Supply exactly one of code, src or json",
  "code.json": "JSON value displayed with two-space indentation without manual escaping. Supply exactly one of code, src or json",
  "code.lines": "Lines to display from src. Defaults to all lines",
};

const _num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const _int = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const _strs = (v: unknown, n: number | null = null): boolean => Array.isArray(v) && v.every((y) => typeof y === "string") && (n === null || v.length === n);
/** ページの JSON の色。役割の名前だけ。 */
export const _color = (v: unknown): boolean => ROLE_COLOR_NAMES.includes(v as string);
const _pos = (v: unknown): boolean => _num(v) && v > 0;
const list = (v: unknown): v is any[] => Array.isArray(v);
const HEX6 = /^[0-9A-Fa-f]{6}$/;
const THEME_COLOR_KEYS = [...Object.keys(ROLE), ...Object.keys(FIXED), ...Object.keys(NAMED)];

// JSON Schema の部品（型の jsonSchema が組み合わせる）
export const MARKUP_HELP = "Markup supports **bold**, <mark>emphasis</mark> (bold accent text without a fill), {32:text} (32 pt), [name](URL), [name](#p12) for p12.json and <br> within a paragraph. "
  + "Nest formats as in **{32:48}**. Use \\n between paragraphs. Start every paragraph with '- ' for bullets. Backticks are removed and keep the body font.";
const J_COLOR: Obj = { enum: [...ROLE_COLOR_NAMES], description: "Color role defined by the theme. Six-digit hex values are not accepted" };
const J_NUM = { type: "number" }, J_POS = { type: "number", exclusiveMinimum: 0 }, J_N0 = { type: "number", minimum: 0 };
const J_FILL_AT = { anyOf: [{ type: "integer", minimum: 1 }, { const: "all" }] };
const J_SPOT = { type: "object", properties: { x: J_N0, y: J_N0, w: J_POS }, additionalProperties: false };
const J_AREA = { type: "object", properties: { x: J_N0, y: J_N0, w: J_POS, h: J_POS, content: { type: "array", items: { $ref: "#/$defs/element" },
  description: "Default content for the area, such as logos, decorative images or shapes. A matching page area replaces it. Use [] to clear it. Image paths are relative to the theme file" } },
required: ["x", "y", "w", "h"], additionalProperties: false };
/** 型 v の JSON Schema（型の名前か、選ぶ値の並び） */
const js = (v: FieldType, types = TYPE_BY_NAME): Obj => (typeof v === "string" ? { ...types[v]!.jsonSchema!() } : { enum: [...v] });
/** 型 v の JSON Schema に、キーの説明 u を足す（型が説明を持つなら型の説明のまま） */
const described = (v: FieldType, u: string | undefined, types = TYPE_BY_NAME): Obj => {
  const field = js(v, types);
  return u && !("description" in field) ? { ...field, description: u } : field;
};
export const jsSub = (schema: Schema, kind: string): Obj => ({ type: "object", required: Object.keys(schema[0]), additionalProperties: false,
  properties: Object.fromEntries(Object.entries({ ...schema[0], ...schema[1] }).map(([k, v]) => [k, described(v, specUnit(kind, k))])) });
const jsCell = (): Obj => ({ type: "object", required: Object.keys(TABLE_CELL[0]), additionalProperties: false,
  properties: Object.fromEntries(Object.entries({ ...TABLE_CELL[0], ...TABLE_CELL[1] }).map(([k, v]) => { const u = specUnit("cell", k); return [k, { ...js(v), ...(u ? { description: u } : {}) }]; })) });
const jsListItem = (): Obj => ({ type: "object", properties: Object.fromEntries(Object.entries(LIST_ITEM[1]).map(([k, v]) => { const u = specUnit("item", k); return [k, { ...js(v), ...(u ? { description: u } : {}) }]; })),
  anyOf: [{ required: ["text"] }, { required: ["title"] }], additionalProperties: false });
const jsGanttBars = (): Obj => ({ type: "array", items: { type: "object", properties: { from: { type: "integer", minimum: 1 }, to: { type: "integer", minimum: 1 },
  text: { type: "string", description: "9 pt, up to two lines of five characters each. Use \\n for a line break" },
  status: { enum: GANTT_KEYS, description: "plan for confirmed work (default, INVERSE fill), tbd for tentative work (dotted border), done for completed work (light gray), critical for work that cannot slip (accent text on a light accent fill)" } },
required: ["from", "to"], additionalProperties: false }, description: "First and last column, one-based and inclusive. Overlapping bars move to a lower track" });
const jsGanttMarks = (): Obj => ({ type: "array", items: { type: "object", properties: { at: J_POS, text: { type: "string", description: "One plain line at 11 pt to the right of the marker, or to the left if it would cross the table edge" } },
  required: ["at", "text"], additionalProperties: false },
description: "Milestones with an ACCENT diamond and text. As with today, 3 is the left edge of column 3 and 3.5 is its center. Overlaps move to a lower track" });

/** JSON に書く形の部品（{"type": …, …}）。色は役割の名前（ACCENT など）で書く */
export type ElementJson = { type: string; [key: string]: any };
/** 型の名前 → JSON に書く値の TS の型（SPEC_TYPE の各型が check で確かめる形。範囲と並びの長さ・組み合わせは check に任せる）。
 * SPEC_TYPE はこの名前をちょうど持つ（足りない名前・余る名前は tsc が止める） */
export interface SpecTypes {
  inlineTheme: Record<string, unknown>;
  string: string; markup: string; color: RoleColor; boolean: boolean;
  nonNegativeNumber: number; number: number; positiveNumber: number; integer: number; positiveInteger: number; nonNegativeInteger: number;
  stringOrNumber: string | number; stringOrInteger: string | number; width: number | "fit"; rowHeight: number | number[];
  positiveNumbers: number[]; positiveIntegers: number[]; barValues: number[]; barLineValues: number[];
  strings: string[]; periods: string[]; barSeries: string[]; elementIds: string[]; pageFiles: string[]; pageFile: string;
  point: string | [number, number]; lineSpan: [number, number]; columnAligns: (typeof ALIGN_KEYS)[number][];
  tableFills: [number | "all", number | "all", RoleColor][]; accentBar: { side: "left" | "top"; color: RoleColor }; barTentative: boolean | number[];
  cardItems: Fields<typeof CARD_ITEM>[]; listItems: (string | Fields<typeof LIST_ITEM>)[]; tableRows: (string | Fields<typeof TABLE_CELL>)[][];
  ganttRows: Fields<typeof GANTT_ROW>[]; ganttBars: Fields<typeof GANTT_BAR>[]; ganttMarks: Fields<typeof GANTT_MARK>[];
  barItems: Fields<typeof BARS_ITEM>[]; barLineChart: Fields<typeof BARS_LINE>; barThreshold: Fields<typeof BARS_THRESHOLD>;
  flowNodes: Fields<typeof FLOW_NODE>[]; flowEdges: Fields<typeof FLOW_EDGE>[]; elements: ElementJson[]; nonEmptyElements: ElementJson[];
  json: unknown; takeaway: unknown; kicker: unknown; themeColors: unknown; themeVariants: unknown; themeFooter: unknown; themeSlot: unknown;
  elementBadge: string | Fields<typeof ELEMENT_BADGE>;
  badges: unknown; themePageLayouts: unknown; areas: unknown; background: unknown;
}
/** 型 T（型の名前か、選ぶ値の並び）の値の TS の型 */
export type Value<T> = T extends keyof SpecTypes ? Infer<(typeof SPEC_TYPE)[T]> : T extends readonly (infer U)[] ? U : unknown;
/** (要るキー, 書けるキー) の形の値 */
export type Fields<S extends Schema> = { -readonly [k in keyof S[0]]: Value<S[0][k]> } & { -readonly [k in keyof S[1]]?: Value<S[1][k]> };

/** Slides の型（@kumu/core/schema の SchemaType）。brief は早見表（kumu schema --brief）の短い名前 */
export type SpecType<T = unknown> = SchemaType<T> & { readonly brief?: string };
const ty = <K extends keyof SpecTypes>(name: K, label: string, check: (v: any) => boolean, jsonSchema: () => Obj, more: { brief?: string; explain?: (v: unknown) => string | undefined } = {}): SpecType<SpecTypes[K]> =>
  ({ name, label, check: check as (v: unknown) => v is SpecTypes[K], jsonSchema, ...more });

/** 自己説明的な型名 → 型（止める文の説明・合うか・JSON Schema・早見表の名前・TS の型を 1 か所に持つ） */
export const SPEC_TYPE: { readonly [K in keyof SpecTypes]: SpecType<SpecTypes[K]> } = {
  string: ty("string", "string", (v) => typeof v === "string", () => ({ type: "string" }), { brief: "string" }),
  stringOrNumber: ty("stringOrNumber", "string or number", (v) => typeof v === "string" || _num(v), () => ({ type: ["string", "number"] }), { brief: "string or number" }),
  markup: ty("markup", "string with inline markup", (v) => typeof v === "string", () => ({ type: "string", description: MARKUP_HELP }), { brief: "markup" }),
  nonNegativeNumber: ty("nonNegativeNumber", "nonnegative number", (v) => _num(v) && v >= 0, () => ({ type: "number", minimum: 0 }), { brief: "nonnegative number" }),
  number: ty("number", "number (may be negative)", _num, () => J_NUM, { brief: "number including zero and negatives" }),
  positiveNumber: ty("positiveNumber", "positive number", _pos, () => J_POS, { brief: "positive number" }),
  integer: ty("integer", "integer", _int, () => ({ type: "integer" }), { brief: "integer" }),
  positiveInteger: ty("positiveInteger", "positive integer", (v) => _int(v) && v >= 1, () => ({ type: "integer", minimum: 1 }), { brief: "positive integer" }),
  nonNegativeInteger: ty("nonNegativeInteger", "header row count (nonnegative integer)", (v) => _int(v) && v >= 0, () => ({ type: "integer", minimum: 0 }),
    { brief: "nonnegative row count", explain: (v) => (typeof v === "boolean" ? `Expected a row count instead of a boolean. Use ${Number(v)} (0 for none, 1 for the first row).` : undefined) }),
  boolean: ty("boolean", "true or false", (v) => typeof v === "boolean", () => ({ type: "boolean" }), { brief: "boolean" }),
  color: ty("color", `color role (${ROLE_COLOR_NAMES.join(", ")}). Define six-digit values in the theme file.`, _color, () => J_COLOR, { brief: "color role" }),
  width: ty("width", 'positive width in inches or "fit" for a tag sized to its text', (v) => _pos(v) || v === "fit",
    () => ({ anyOf: [J_POS, { const: "fit" }], description: "Width in inches. For tag, use \"fit\" to match the text width" }), { brief: "positive number or \"fit\"" }),
  rowHeight: ty("rowHeight", "positive height in inches or an array of positive heights by row", (v) => _pos(v) || (list(v) && v.length > 0 && v.every(_pos)),
    () => ({ anyOf: [J_POS, { type: "array", items: J_POS }], description: "Minimum row height in inches, optionally one value per row" }), { brief: "positive number or array by row" }),
  elements: ty("elements", "array of elements", list, () => ({ type: "array", items: { $ref: "#/$defs/element" } }), { brief: "element array" }),
  nonEmptyElements: ty("nonEmptyElements", "nonempty array of elements", (v) => list(v) && v.length > 0, () => ({ type: "array", items: { $ref: "#/$defs/element" }, minItems: 1 }), { brief: "nonempty element array" }),
  pageFiles: ty("pageFiles", "array of page or deck file paths (.json)", (v) => list(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.endsWith(".json")),
    () => ({ type: "array", items: { type: "string", pattern: "\\.json$" }, minItems: 1, description: "Paths to page or deck files" }), { brief: "nonempty array of page or deck .json paths" }),
  pageFile: ty("pageFile", "page file path (.json)", (v) => typeof v === "string" && v.endsWith(".json"), () => ({ type: "string", pattern: "\\.json$" }), { brief: "page .json path" }),
  elementIds: ty("elementIds", "nonempty array of element IDs", (v) => _strs(v) && v.length > 0, () => ({ type: "array", items: { type: "string" }, minItems: 1 }), { brief: "nonempty array of element IDs" }),
  point: ty("point", 'element ID, "<id>.<side>" (top, bottom, left, right) or [x, y]', (v) => typeof v === "string" || (list(v) && v.length === 2 && v.every(_num)),
    () => ({ anyOf: [{ type: "string", description: "Element ID. Use <id>.<side> on both endpoints to specify top, bottom, left or right" }, { type: "array", items: J_NUM, minItems: 2, maxItems: 2 }] }),
    { brief: "id, id.side or [x, y]" }),
  cardItems: ty("cardItems", '[{"title": "heading", "text": "description"}, …]', (v) => list(v) && v.every(isDict),
    () => ({ type: "array", items: { type: "object", properties: { title: { type: "string", description: "Heading" }, text: { type: "string", description: "Description with markup" } },
      required: ["title", "text"], additionalProperties: false } }), { brief: "array of {title, text}" }),
  flowNodes: ty("flowNodes", '[{"id": "name", "text": "label", …tag fields}, …]', (v) => list(v) && v.length > 0 && v.every(isDict), () => ({ type: "array", items: jsSub(FLOW_NODE, "node"), minItems: 1 }), { brief: "array of {id, text, ...tag fields}" }),
  flowEdges: ty("flowEdges", '[{"from": "node ID", "to": "node ID", …}, …]', (v) => list(v) && v.length > 0 && v.every(isDict), () => ({ type: "array", items: jsSub(FLOW_EDGE, "edge"), minItems: 1 }), { brief: "array of {from, to, ...}" }),
  strings: ty("strings", 'array of strings (["…", "…"])', (v) => _strs(v), () => ({ type: "array", items: { type: "string" } }), { brief: "string array" }),
  listItems: ty("listItems", '["text", {"title": "heading", "text": "body", "icon": "…"}, …] (text supports markup, markers can use icon, num or image)', (v) => list(v) && v.length > 0 && v.every((x) => typeof x === "string" || isDict(x)),
    () => ({ type: "array", items: { anyOf: [js("markup"), jsListItem()] }, minItems: 1, description: "List items. Text-only items can be markup strings" }), { brief: "array of markup strings or objects" }),
  tableRows: ty("tableRows", '[["heading", …], ["cell", {"text": "cell", "colspan": 2}, …], …] (each cell is a string with markup or a {"text": …, …} object)',
    (v) => list(v) && v.length > 0 && v.every((x) => list(x) && x.every((c) => typeof c === "string" || isDict(c))) && v[0].length > 0,
    () => { const row = { type: "array", items: { anyOf: [js("markup"), jsCell()] } };
      return { type: "array", prefixItems: [{ ...row, minItems: 1 }], items: row, minItems: 1,
        description: "The first row is a header by default. Cells are markup strings or objects with text. Omit cells covered by a merge as in HTML. Use [] for a row entirely covered by a rowspan" }; },
    { brief: "array of rows with markup strings or cell objects" }),
  positiveNumbers: ty("positiveNumbers", "array of positive numbers", (v) => list(v) && v.every((x) => _num(x) && x > 0), () => ({ type: "array", items: { type: "number", exclusiveMinimum: 0 }, description: "Ratios" }), { brief: "array of positive ratios" }),
  periods: ty("periods", 'array of column labels (["Oct", "Nov", …])', (v) => _strs(v) && v.length > 0, () => ({ type: "array", items: { type: "string" }, minItems: 1, description: "Column labels such as months or weeks, starting at column 1 on the left" }), { brief: "nonempty string array" }),
  ganttRows: ty("ganttRows", '[{"name": "item", "bars": [{"from": column, "to": column, …}], "marks": [{"at": position, "text": "label"}], "note": "details"}, …]', (v) => list(v) && v.length > 0 && v.every(isDict),
    () => ({ type: "array", minItems: 1, items: { type: "object", properties: { name: { type: "string", description: "Plain text in the item column" }, bars: jsGanttBars(),
      marks: jsGanttMarks(), note: { type: "string", description: "Plain text in the rightmost notes column" } },
    required: ["name"], additionalProperties: false } }), { brief: "array of {name, bars?, marks?, note?}" }),
  barItems: ty("barItems", '[{"name": "label", "value": nonnegative number}, …] or, with series, [{"name": "label", "values": [number per series, …]}, …]', (v) => list(v) && v.length > 0 && v.every(isDict),
    () => ({ type: "array", minItems: 1, items: { type: "object", properties: { name: { type: "string", description: "Bar name" },
      value: { type: "number", minimum: 0, description: "Single-series value shown at the end of the bar" },
      values: { type: "array", items: { type: "number", minimum: 0, maximum: B_VMAX }, minItems: 2, maxItems: 4, description: "One value per series in series order" },
      highlight: { type: "boolean", description: "Highlight this bar in ACCENT and gray out the others. Incompatible with series" },
      tentative: { anyOf: [{ type: "boolean" }, { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1 }],
        description: "Draw provisional values with dotted outlines. With series, supply an array of one-based series indices to mark only those series" } },
      required: ["name"], oneOf: [{ required: ["value"], not: { required: ["values"] } }, { required: ["values"], not: { required: ["value"] } }], additionalProperties: false } }), { brief: "array of {name, value or values, highlight?, tentative?}" }),
  barLineValues: ty("barLineValues", "array of nonnegative numbers in items order", (v) => list(v) && v.length > 0 && v.every((x) => _num(x) && x >= 0), () => ({}), { brief: "nonnegative number array" }),
  barSeries: ty("barSeries", "array of 2 to 4 series names. For a single series, omit series and supply one value per item.", (v) => _strs(v) && 2 <= v.length && v.length <= B_SERIES.length,
    () => ({ type: "array", items: { type: "string", minLength: 1 }, minItems: 2, maxItems: B_SERIES.length, uniqueItems: true, description: "Series names shown in the legend" }), { brief: "array of 2 to 4 unique names" }),
  barLineChart: ty("barLineChart", '{"values": [number, …], "unit": "unit", "caption": "description"}', isDict,
    () => ({ type: "object", properties: { values: { type: "array", items: { type: "number", minimum: 0 }, minItems: 1, description: "One value per bar in items order" },
      unit: { type: "string" }, caption: { type: "string", description: "Measure shown at the upper left of the chart" } },
    required: ["values"], additionalProperties: false }), { brief: "{values, unit?, caption?}" }),
  barThreshold: ty("barThreshold", '{"value": number, "label": "line description"}', isDict,
    () => ({ type: "object", properties: { value: { type: "number", minimum: 0 }, label: { type: "string", description: "Line label such as Target, shown with the value and unit" } },
      required: ["value"], additionalProperties: false }), { brief: "{value, label?}" }),
  ganttBars: ty("ganttBars", '[{"from": column, "to": column, "text": "label", "status": "plan" | "tbd" | "done" | "critical"}, …]', (v) => list(v) && v.every(isDict), jsGanttBars, { brief: "array of {from, to, text?, status?: plan|tbd|done|critical}" }),
  ganttMarks: ty("ganttMarks", '[{"at": position, "text": "label"}, …]', (v) => list(v) && v.every(isDict), jsGanttMarks, { brief: "array of {at, text}" }),
  positiveIntegers: ty("positiveIntegers", "array of one-based indices", (v) => list(v) && v.every((x) => _int(x) && x > 0), () => ({ type: "array", items: { type: "integer", minimum: 1 }, description: "One-based indices" }),
    { brief: "array of one-based indices" }),
  json: ty("json", "JSON value (object, array, etc.)", (v) => v !== undefined, () => ({ description: "Any JSON value, including objects and arrays" }), { brief: "JSON value" }),
  lineSpan: ty("lineSpan", "[start, end] (one-based line numbers, inclusive, start ≤ end)", (v) => list(v) && v.length === 2 && v.every((x) => _int(x) && x > 0) && v[0] <= v[1],
    () => ({ type: "array", items: { type: "integer", minimum: 1 }, minItems: 2, maxItems: 2, description: "[start, end] using one-based inclusive line numbers" }), { brief: "[first, last] inclusive, one-based" }),
  barValues: ty("barValues", "array of nonnegative numbers", (v) => list(v) && v.length > 0 && v.every((x) => _num(x) && x >= 0), () => ({}), { brief: "nonnegative number array" }),
  barTentative: ty("barTentative", "true or an array of one-based series indices to mark only those series", (v) => typeof v === "boolean" || (list(v) && v.length > 0 && v.every((x) => _int(x) && x > 0)), () => ({}), { brief: "boolean or one-based series indices" }),
  columnAligns: ty("columnAligns", 'array of left, center or right per column (["left", "right", "right"])', (v) => list(v) && v.length > 0 && v.every((a) => ALIGN_KEYS.some((k) => k === a)),
    () => ({ type: "array", items: { enum: ALIGN_KEYS }, minItems: 1, description: "Alignment per column" }), { brief: "array of left|center|right" }),
  tableFills: ty("tableFills", '[[row, column, color], …] (one-based indices including the header row, "all" selects the entire row or column)',
    (v) => list(v) && v.every((x) => list(x) && x.length === 3 && x.slice(0, 2).every((i) => i === "all" || (_int(i) && i >= 1)) && _color(x[2])),
    () => ({ type: "array", items: { type: "array", prefixItems: [J_FILL_AT, J_FILL_AT, J_COLOR], minItems: 3, maxItems: 3 },
      description: "[row, column, color] with one-based indices including header rows. Use \"all\" for a whole row or column. [3, \"all\", \"ACCENT_SOFT\"] colors the entire third row" }), { brief: "array of [row, column, color] starting at 1, or \"all\" for the whole row or column" }),
  stringOrInteger: ty("stringOrInteger", "string or integer", (v) => typeof v === "string" || _int(v), () => ({ type: ["string", "integer"] }), { brief: "string or integer" }),
  takeaway: ty("takeaway", '"text" or {"text": …, "subtitle": …, "shape": "rectangle" | "round-rectangle"}',
    (v) => typeof v === "string" || (isDict(v) && typeof v.text === "string" && Object.keys(v).every((k) => k === "text" || k === "subtitle" || k === "shape")
      && typeof (v.subtitle ?? "") === "string" && (v.shape === undefined || (RECT_SHAPES as readonly string[]).includes(v.shape))),
    () => ({ anyOf: [{ type: "string" }, { type: "object", properties: { text: { type: "string" }, subtitle: { type: "string" }, shape: { enum: [...RECT_SHAPES], description: "Band shape. Defaults to round-rectangle" } }, required: ["text"], additionalProperties: false }] }), { brief: "string or object" }),
  kicker: ty("kicker", '"text" or {"text": …, "num": …, "placement": "title" | "corner"}',
    (v) => typeof v === "string" || (isDict(v) && Object.keys(v).every((k) => k === "text" || k === "num" || k === "placement")
      && (v.text === undefined || (typeof v.text === "string" && v.text.trim().length > 0))
      && (v.num === undefined || (typeof v.num === "string" && v.num.trim().length > 0))
      && (v.placement === undefined || v.placement === "title" || v.placement === "corner")
      && ((v.placement ?? "title") === "corner" ? (v.text !== undefined || v.num !== undefined) : v.text !== undefined)),
    () => ({ anyOf: [{ type: "string" }, { type: "object", properties: { text: { type: "string", minLength: 1 }, num: { type: "string", minLength: 1 }, placement: { enum: ["title", "corner"] } }, additionalProperties: false,
      if: { properties: { placement: { const: "corner" } }, required: ["placement"] }, then: { anyOf: [{ required: ["text"] }, { required: ["num"] }] }, else: { required: ["text"] } }] }), { brief: "string or object" }),
  accentBar: ty("accentBar", "{side: left | top, color: color role}", (v) => isDict(v) && ["left", "top"].includes(v.side) && _color(v.color) && Object.keys(v).every((k) => k === "side" || k === "color"),
    () => ({ type: "object", properties: { side: { enum: ["left", "top"] }, color: J_COLOR }, required: ["side", "color"], additionalProperties: false }), { brief: "{side: left|top, color}" }),
  inlineTheme: ty("inlineTheme", "theme object (use theme_name for a name or theme_file for a path)", isDict,
    () => ({ $ref: "#/$defs/themeInline" }), { brief: "theme object" }),
  themeColors: ty("themeColors", `map of color roles (${ROLE_COLOR_NAMES.filter((n) => n !== "ON_INVERSE").join(", ")}) to six-digit hex colors without #`,
    (v) => isDict(v) && Object.entries(v).every(([k, c]) => THEME_COLOR_KEYS.includes(k) && typeof c === "string" && HEX6.test(c)),
    () => ({ type: "object", properties: Object.fromEntries(THEME_COLOR_KEYS.map((k) => [k, { type: "string", pattern: "^[0-9A-Fa-f]{6}$" }])), additionalProperties: false,
      description: "Map color roles to six-digit hex values without #. Omitted roles use navy or the built-in defaults for colors outside the theme" })),
  themeVariants: ty("themeVariants", 'array of {"pageLayout": "layout name", "tone": "dark" | "accent" | "light", "backgroundColor": "color role"} in variant order',
    (v) => list(v) && v.every((x) => isDict(x) && Object.keys(x).every((k) => ["pageLayout", "tone", "backgroundColor"].includes(k))
      && has(TONES, x.tone ?? "dark") && typeof (x.pageLayout ?? "") === "string" && (x.backgroundColor === undefined || _color(x.backgroundColor))),
    () => ({ type: "array", items: { type: "object", properties: {
      pageLayout: { type: "string", not: { const: "section" }, description: "Name of the cover or divider layout for this variant. Defaults to cover or divider. Set decorative content in the layout's areas" },
      tone: { enum: Object.keys(TONES), description: "Background tone determining text and footer colors. Defaults to dark" },
      backgroundColor: { ...J_COLOR, description: "Background color. Defaults to INVERSE" } }, additionalProperties: false },
    description: "Cover or divider variants in index order. The default is a single dark variant with INVERSE background and the cover or divider layout" })),
  themeFooter: ty("themeFooter", '{"copyright": {x, y, w}, "pageNumber": {x, y, w}} (in)', isDict,
    () => ({ type: "object", properties: { copyright: J_SPOT, pageNumber: J_SPOT }, additionalProperties: false,
      description: "Deck footer. copyright and pageNumber set the left edge, top and width in inches. Defaults are (0.6, 7.08, 10.73) and (11.73, 7.08, 1.0)" })),
  themeSlot: ty("themeSlot", "{x, y, w} (in)", isDict, () => J_SPOT),
  elementBadge: ty("elementBadge", '"badge text" or {"text": "badge text", "backgroundColor": "color role"}', (v) => typeof v === "string" || isDict(v), () => ({ anyOf: [{ type: "string" }, jsSub(ELEMENT_BADGE, "elementBadge")] }), { brief: "string or object" }),
  badges: ty("badges", 'nonempty array of {"text": "badge text", "backgroundColor": "color role"}', (v) => list(v) && v.length > 0 && v.every(isDict), () => ({ type: "array", items: jsSub(BADGE, "badge"), minItems: 1 }), { brief: "nonempty array of {text, backgroundColor?}" }),
  themePageLayouts: ty("themePageLayouts", 'map of layout names to {"extends": "page" | "cover" | "divider", "title": {x, y, w}, "body": {x, y, w, h}, "citation" | "company" | "speaker": {x, y, w}, "areas": {name: {x, y, w, h, content: array of default elements}}}',
    (v) => isDict(v) && Object.values(v).every(isDict),
    () => ({ type: "object", propertyNames: { pattern: "^[a-z0-9-]+$", not: { const: "section" } }, additionalProperties: { type: "object", properties: {
      extends: { enum: ["page", "cover", "divider"], description: "Built-in layout to extend. Omit when overriding a built-in name" },
      title: J_SPOT, body: { type: "object", properties: { x: J_N0, y: J_N0, w: J_POS, h: J_POS }, additionalProperties: false }, citation: J_SPOT, company: J_SPOT, speaker: J_SPOT,
      areas: { type: "object", propertyNames: { pattern: "^[a-z0-9-]+$" }, additionalProperties: J_AREA } }, additionalProperties: false },
    description: "Named layouts. Reuse a built-in name (page, cover, divider, image-left, image-right) to override it. New names require extends. In inches, x is the visible text's left edge and y is the text box's top edge" })),
  areas: ty("areas", 'map of layout area names to arrays of elements ({"image": [{"type": "image", …}]})', (v) => isDict(v) && Object.values(v).every(list),
    () => ({ type: "object", propertyNames: { pattern: "^[a-z0-9-]+$" }, additionalProperties: { type: "array", items: { $ref: "#/$defs/element" } },
      description: "Map layout area names to element arrays. Elements stack from the top left as in the body. Images without w and h fill the area" }), { brief: "area names mapped to element arrays" }),
  background: ty("background", '{"src": "image", "fit": "cover" | "contain", "overlay": {"color": "color role", "opacity": 0–1}, "tone": "dark" | "light"}',
    (v) => isDict(v) && typeof v.src === "string" && Object.keys(v).every((k) => ["src", "fit", "overlay", "tone"].includes(k)) && ["cover", "contain", undefined].includes(v.fit)
      && ["dark", "light", undefined].includes(v.tone) && (v.overlay === undefined || (isDict(v.overlay) && _color(v.overlay.color) && _num(v.overlay.opacity) && v.overlay.opacity >= 0 && v.overlay.opacity <= 1
        && Object.keys(v.overlay).every((k) => k === "color" || k === "opacity"))),
    () => ({ type: "object", properties: { src: { type: "string", description: "Same syntax as image.src" }, fit: { enum: ["cover", "contain"], description: "Defaults to cover" },
      overlay: { type: "object", properties: { color: J_COLOR, opacity: { type: "number", minimum: 0, maximum: 1 } }, required: ["color", "opacity"], additionalProperties: false },
      tone: { enum: ["dark", "light"], description: "Background tone determining text and footer colors. Inferred from the overlay color if omitted" } }, required: ["src"], additionalProperties: false }), { brief: "{src, fit?, overlay?, tone?}" }),
};

/** 名前で引く型の表（JSON の型の名前は文字列で来る） */
const TYPE_BY_NAME: Readonly<Record<string, SpecType>> = SPEC_TYPE;
/** 型 t（SPEC_TYPE の名前か、選ぶ値の並び）の SchemaType */
const specType = (t: FieldType, types = TYPE_BY_NAME): SchemaType<unknown> => (typeof t === "string" ? types[t]! : s.enum(t));
/** 型 t の止める文の説明 */
export const specLabel = (t: FieldType): string => specType(t).label;
/** v が型 t（SPEC_TYPE の名前か、選ぶものの並び）に合うか。 */
export const specOk = (v: unknown, t: FieldType): boolean => specType(t).check(v);

/** よく書き間違える別の名前 → 書けるキー（その部品にあるものだけ使う） */
const SYNONYMS: Record<string, string[]> = {
  head: ["title", "name"], title: ["caption"], heading: ["title"], header: ["title"], widths: ["columnRatios", "itemRatios"], align: ["columnAlign"], body: ["text", "code"], content: ["text", "code"], label: ["caption"], url: ["src"], path: ["src"],
  publish: ["remote"], source: ["citation"], references_file: ["refs"], references: ["refs"], facts: ["refs"], data: ["items"], values: ["items"], bg: ["backgroundColor"], background: ["backgroundColor"], fill: ["backgroundColor"], fills: ["backgroundColors"], markFill: ["markColor"], color: ["markColor"], border: ["borderColor"],
};

/** k に近い書けるキー（@kumu/core/schema の nearKey にスライドの同義語表を渡す）。 */
export const nearKey = (k: string, keys: string[]): string | undefined => coreNearKey(k, keys, SYNONYMS);

/** o（dict）が schema の (要るキー, 書けるキー) と extra に合うか。合わなければ SourceOrigin 付きの KumuError で止める（@kumu/core/schema の validateObject）。 */
export function specCheck(o: unknown, schema: Schema, loc: string, extra: FieldMap | null = null, origin: SourceOrigin | undefined = getOrigin(o), types = TYPE_BY_NAME, allowTypeKey = schema !== SPEC_THEME): asserts o is Obj {
  if (isDict(o)) {
    if (has(schema[1], "badge") && has(o, "badges"))
      throw new KumuError(`${loc}.badges: use badge for a single element badge (string or {text, backgroundColor?}). Use badges on the page for multiple top-right badges.`, origin && childOrigin(origin, "badges"));
    if (has(schema[1], "badges") && has(o, "badge"))
      throw new KumuError(`${loc}.badge: use badges on the page ([{"text": …}]). Set badge on an element for a corner or edge badge.`, origin && childOrigin(origin, "badge"));
  }
  const fields = (m: FieldMap) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, specType(v, types)]));
  validateObject(o, fields(schema[0]), fields({ ...schema[1], ...(extra ?? {}) }), {
    loc, origin, synonyms: SYNONYMS, updateHint: true, allowTypeKey,
  });
}

/** 形式ごとのキーは、値の正しさと独立して排他にする（無視する内側のテーマも同じ）。 */
export function checkThemeSelection(o: Obj, loc: string, origin: SourceOrigin | undefined = getOrigin(o)): void {
  const keys = DECK_THEME_KEYS.filter((k) => has(o, k));
  if (keys.length > 1) throw new KumuError(`${loc}: choose only one of theme (inline), theme_name (name) and theme_file (path)`, origin ? childOrigin(origin, keys[1]!) : undefined);
}

/** インラインはファイルのヘッダーを持たず、キーの誤りを /theme/... に結ぶ。 */
export function checkInlineTheme(o: Obj, loc: string, origin: SourceOrigin | undefined = getOrigin(o)): void {
  for (const k of ["apiVersion", "kind", "$schema"])
    if (has(o, k)) throw new KumuError(`${loc}.${k}: omit ${k} from an inline theme. Include only theme settings such as colors and font.`, origin ? childOrigin(origin, k) : undefined);
  specCheck(o, SPEC_THEME, loc, null, origin);
}

/** キー k の説明（型ごとのものがあれば、そちら）。 */
export const specUnit = (kind: string, k: string): string | undefined => SPEC_UNIT[`${kind}.${k}`] || SPEC_UNIT[k] || undefined;

const NO_SIZE_ = ["icon", "num", "arrow"], NO_H_ = ["row", "stack", "grid", "gantt", "list", "flow"];

export const JSON_SCHEMA = "https://json-schema.org/draft/2020-12/schema";

export function objectSchema(kind: string, schema: Schema, extra: FieldMap | null = null, needType = true, fileKind?: string, types = TYPE_BY_NAME, unit = specUnit): Obj {
  const [need, opt] = schema;
  const props: Obj = { type: { const: kind } };
  if (fileKind) Object.assign(props, { $schema: { type: "string", description: "JSON Schema location for editor completion. Ignored during builds" }, apiVersion: { const: API_VERSION }, kind: { const: fileKind } });
  for (const [k, v] of Object.entries({ ...need, ...opt, ...(extra ?? {}) })) {
    props[k] = described(v, unit(kind, k), types);
  }
  return { type: "object", properties: props, required: [...(needType ? ["type"] : []), ...Object.keys(need)], additionalProperties: false };
}

export function elementDefinitions(extra: Record<string, Schema> = {}, standalone = false): Obj {
  const obj = (kind: string, schema: Schema, geo: FieldMap) => objectSchema(kind, schema, geo, true, standalone ? "element" : undefined);
  const defs: Obj = Object.fromEntries(Object.entries(SPEC_EL).map(([k, v]) => [`el_${k}`, obj(k, v, Object.fromEntries(Object.entries(_GEO).filter(([g]) => !(NO_SIZE_.includes(k) && (g === "w" || g === "h")) && !(NO_H_.includes(k) && g === "h"))))]));
  const exclusiveMarks = MARK_KEYS.flatMap((a, i, ks) => ks.slice(i + 1).map((b) => ({ not: { required: [a, b] } })));
  defs.el_card.allOf = exclusiveMarks;
  const bodies = ["code", "src", "json"];
  defs.el_code.oneOf = bodies.map((k) => ({ required: [k], not: { anyOf: bodies.filter((o) => o !== k).map((o) => ({ required: [o] })) } }));
  defs.el_code.dependentRequired = { lines: ["src"] };
  defs.el_list.properties.items.items.anyOf[1].allOf = exclusiveMarks;
  defs.el_bars.if = { required: ["series"] };
  defs.el_bars.then = { properties: { items: { items: { required: ["values"] } } },
    allOf: Array.from({ length: B_SERIES.length - 1 }, (_, i) => i + 2).map((n) => ({
      if: { properties: { series: { minItems: n, maxItems: n } } },
      then: { properties: { items: { items: { properties: { values: { minItems: n, maxItems: n } } } } } },
    })) };
  defs.el_bars.else = { properties: { items: { items: { required: ["value"] } } } };
  for (const [k, v] of Object.entries(extra)) {
    if (!has(SPEC_EL, k)) defs[`el_${k}`] = obj(k, v, _GEO);
    else for (const [key, ty] of Object.entries({ ...v[0], ...v[1] })) defs[`el_${k}`].properties[key] = js(ty);
  }
  const els = [...Object.keys(SPEC_EL), ...Object.keys(extra).filter((k) => !has(SPEC_EL, k))];
  defs.element = { oneOf: els.map((k) => ({ $ref: "#/$defs/el_" + k })) };
  const theme = objectSchema("theme", SPEC_THEME, null, false, "theme");
  delete theme.properties.type;
  if (standalone) defs.theme = theme;
  defs.themeInline = { ...theme, properties: Object.fromEntries(Object.entries(theme.properties).filter(([k]) => !["apiVersion", "kind", "$schema"].includes(k))) };
  return defs;
}
