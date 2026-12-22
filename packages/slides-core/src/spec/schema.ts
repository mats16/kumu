// デッキ・ページの定義とスライド向けの出力。
import { AUTHOR_FIELDS } from "@kumu/core/author";
import { referenceIds, refsPath } from "@kumu/core/references";
import { remoteType } from "@kumu/core/remote";
import { suppressType, validateSuppressions } from "@kumu/core/suppress";
import { SLIDES_RULES } from "../lint-rules.ts";
import { childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { API_VERSION } from "@kumu/elements/spec/vocabulary";
import { ROLE_COLOR_NAMES, ROLE_COLORS } from "@kumu/elements/palette";

import { BARS_ITEM, BARS_LINE, BARS_THRESHOLD, CARD_ITEM, DECK_THEME_KEYS, FLOW_EDGE, FLOW_NODE, GANTT_BAR, GANTT_MARK, GANTT_ROW, JSON_SCHEMA, LIST_ITEM, MARKUP_HELP, SPEC_EL, SPEC_TYPE, TABLE_CELL, checkThemeSelection, elementDefinitions, has, isDict, jsSub, objectSchema, specCheck, specUnit, type FieldMap, type Obj, type Schema, type SpecType } from "@kumu/elements/spec/schema";

export const SPEC_DECK: Schema = [{ name: "string", pages: "pageFiles" }, { description: "string", theme: "string", theme_name: "string", theme_file: "string", authorNotes: "strings", suppress: "suppress", refs: "refsPath", remote: "remote" }];
const SPEAKER: Schema = [{}, Object.fromEntries(AUTHOR_FIELDS.map(key => [key, "string"]))];
const BADGE_PLACEMENTS = ["slot", "corner"] as const;
export const SPEC_PAGE: Record<string, Schema> = {
  page: [{ title: "string" }, { lead: "string", kicker: "kicker", badges: "badges", badgePlacement: BADGE_PLACEMENTS, body: "elements", takeaway: "takeaway", citation: "markup", factIds: "referenceIds", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", pageLayout: "string", areas: "areas", background: "background" }],
  cover: [{ title: "string" }, { kicker: "string", badges: "badges", badgePlacement: BADGE_PLACEMENTS, subtitle: "string", speaker: "speaker", variant: "positiveInteger", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", areas: "areas", background: "background" }],
  divider: [{ num: "string", title: "string" }, { badges: "badges", badgePlacement: BADGE_PLACEMENTS, subtitle: "string", variant: "positiveInteger", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", areas: "areas", background: "background" }],
  spotlight: [{ base: "pageFile", focus: "elementIds" }, { separate: "boolean", margin: "nonNegativeNumber", text: "markup", fontSize: "positiveNumber", speakerNotes: "string", authorNotes: "strings", suppress: "suppress" }],
  blank: [{}, { backgroundColor: "color", badges: "badges", badgePlacement: BADGE_PLACEMENTS, footer: "boolean", body: "elements", citation: "markup", factIds: "referenceIds", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", pageLayout: "string", areas: "areas", background: "background" }],
};

const SLIDE_TYPES: Readonly<Record<string, SpecType>> = {
  ...SPEC_TYPE,
  speaker: {
    name: "speaker", label: 'Use a speaker object such as {"name": "Aki", "role": "Director", "company": "Example"}. All fields are optional. Use {} to hide the speaker.',
    check: isDict, jsonSchema: () => jsSub(SPEAKER, "speaker"), brief: "{name?, role?, company?}",
  },
  referenceIds: { ...referenceIds, brief: "fact ID array" },
  refsPath: { ...refsPath, brief: "ledger path" },
  remote: { ...remoteType, brief: '{"google": {"fileId": ID}}' },
  suppress: { ...suppressType(SLIDES_RULES), jsonSchema: () => ({ $ref: "#/$defs/suppress" }), brief: '[{"rule", "reason", "match"?}]' },
};

const SLIDE_UNITS: Record<string, string> = {
  "deck.theme": "Inline CSS string. Mutually exclusive with theme_name and theme_file",
  "deck.refs": "Path to one refs/v1 ledger relative to deck.json. See the kumu-core skill for the ledger format",
  "deck.description": "Google Drive description for the outermost deck only. Omit to preserve it or set an empty string to clear it",
  "deck.remote": "Destination in the outermost deck. kumu new writes the ID and plan and apply read it. Changing it alone does not rebuild pages",
  "cover.speaker": "Omit to use the author. An object replaces all three fields on this cover. {} hides them all. The copyright stays unchanged",
  factIds: "Fact IDs from the refs ledger used by this page. Only listed facts are checked. Citations are not added automatically",
  citation: "Source line at the bottom of the page. Use markup. The ledger does not generate this line",
  "deck.theme_name": "Theme name. Mutually exclusive with theme and theme_file. Defaults to navy if all three are omitted",
  "deck.theme_file": "CSS theme file relative to deck.json. Mutually exclusive with theme and theme_name",
};
const slideUnit = (kind: string, key: string) => SLIDE_UNITS[kind + "." + key] ?? SLIDE_UNITS[key] ?? specUnit(kind, key);

export function checkSlideSpec(o: unknown, schema: Schema, loc: string, extra: FieldMap | null = null, origin: SourceOrigin | undefined = getOrigin(o)): asserts o is Obj {
  if (schema === SPEC_DECK && isDict(o)) checkThemeSelection(o, loc, origin);
  specCheck(o, schema, loc, extra, origin, SLIDE_TYPES, schema !== SPEC_DECK);
  if (schema === SPEC_PAGE.cover && has(o, "speaker"))
    specCheck(o.speaker, SPEAKER, `${loc}.speaker`, null, origin && childOrigin(origin, "speaker"), SLIDE_TYPES, false);
  if (isDict(o) && has(o, "suppress")) validateSuppressions(o.suppress, SLIDES_RULES, `${loc}.suppress`, origin ? childOrigin(origin, "suppress") : undefined);
}

/** 書く形の早見表（kumu schema --brief）。extra は composer の部品（新しい部品と、今の部品に足したキー） */
export function specBrief(extra: Record<string, Schema> = {}): string {
  const keys = (schema: Schema, kind = ""): string => {
    const [need, opt] = schema;
    return Object.entries({ ...need, ...opt }).map(([k, v]) => {
      const ty = typeof v === "string" ? SLIDE_TYPES[v]!.brief ?? v : v.join("|");
      const u = slideUnit(kind, k);
      return `${k}${k in need ? "*" : ""} (${ty}${u ? ". " + u : ""})`;
    }).join(" ");
  };
  const lines = [`# ${API_VERSION} quick reference (* required, see kumu schema for the full schema)`,
    `Start each file with "apiVersion": "${API_VERSION}" and "kind": "deck", "page" or "element". List one file per page in deck.pages.`,
    "Color roles use theme values. Text color depends on the fill and background.\n" + ROLE_COLOR_NAMES.map((n) => `  ${n}: ${ROLE_COLORS[n]}`).join("\n"),
    MARKUP_HELP, "", "## Deck", "deck: " + keys(SPEC_DECK, "deck"), "", "## Pages by type (default page)"];
  lines.push(...Object.entries(SPEC_PAGE).map(([k, v]) => `${k}: ${keys(v, k)}`));
  lines.push("", "## Elements by type", "Use class for CSS selectors and id for arrow endpoints. w and h are in inches. Omit both for icon, num and arrow. "
    + "Omit h for row, stack, grid, gantt, list and flow. Only use x and y inside a frame or group.");
  lines.push(...Object.entries(SPEC_EL).map(([k, v]) => `${k}: ${keys(v, k)}`));
  lines.push("  table.rows cell (markup or object): " + keys(TABLE_CELL, "cell"), "  list.items entry (markup or object): " + keys(LIST_ITEM, "item"), "  gantt.rows: " + keys(GANTT_ROW),
    "  gantt.bars: " + keys(GANTT_BAR), "  gantt.marks: " + keys(GANTT_MARK), "  bars.items: " + keys(BARS_ITEM, "bitem"), "  bars.lineChart: " + keys(BARS_LINE), "  bars.threshold: " + keys(BARS_THRESHOLD),
    "  card.items: " + keys(CARD_ITEM), "  flow.nodes: " + keys(FLOW_NODE, "node"), "  flow.edges: " + keys(FLOW_EDGE, "edge"));
  if (Object.keys(extra).length) {
    lines.push("", "## Composer elements by type (also accept id, w, h and, inside a frame or group, x and y)");
    lines.push(...Object.entries(extra).map(([k, v]) => (has(SPEC_EL, k) ? `${k} extra fields: ${keys(v, k)}` : `${k}: ${keys(v, k)}`)));
  }
  return lines.join("\n");
}

/** 書く形の JSON Schema（kumu schema が出す）。extra は composer の部品（新しい部品と、今の部品に足したキー） */
export function specSchema(extra: Record<string, Schema> = {}): Obj {
  const defs = elementDefinitions(extra, true);
  delete defs.theme;
  delete defs.themeInline;
  for (const kind of Object.keys(SPEC_EL)) defs["el_" + kind].properties.class = { type: "string", description: "Space-separated CSS classes" };
  for (const [kind, schema] of Object.entries(SPEC_PAGE))
    defs["page_" + kind] = objectSchema(kind, schema, null, kind !== "page", "page", SLIDE_TYPES, slideUnit);
  defs.page = { anyOf: Object.keys(SPEC_PAGE).map((kind) => ({ $ref: "#/$defs/page_" + kind })) };
  defs.deck = objectSchema("deck", SPEC_DECK, null, false, "deck", SLIDE_TYPES, slideUnit);
  defs.suppress = suppressType(SLIDES_RULES).jsonSchema!();
  delete defs.deck.properties.type;
  defs.deck.allOf = DECK_THEME_KEYS.flatMap((a, i) => DECK_THEME_KEYS.slice(i + 1).map((b) => ({ not: { required: [a, b] } })));
  const root = (ref: string, k8s: string): Obj => ({ allOf: [{ $ref: `#/$defs/${ref}` }], properties: { kind: { const: k8s } }, required: ["apiVersion", "kind"] });
  return { $schema: JSON_SCHEMA, $id: `https://github.com/mats16/kumu/${API_VERSION}`, title: `kumu Slides (${API_VERSION})`,
    anyOf: [root("deck", "deck"), root("page", "page"), root("element", "element")], $defs: defs };
}
