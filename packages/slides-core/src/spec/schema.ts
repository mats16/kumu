// デッキ・ページの定義とスライド向けの出力。
import { referenceIds, refsPath } from "@kumu/core/references";
import { remoteType } from "@kumu/core/remote";
import { suppressType, validateSuppressions } from "@kumu/core/suppress";
import { SLIDES_RULES } from "../lint-rules.ts";
import { childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { API_VERSION } from "@kumu/elements/spec/vocabulary";
import { ROLE_COLOR_NAMES, ROLE_COLORS } from "@kumu/elements/palette";

import { BARS_ITEM, BARS_LINE, BARS_THRESHOLD, CARD_ITEM, DECK_THEME_KEYS, FLOW_EDGE, FLOW_NODE, GANTT_BAR, GANTT_MARK, GANTT_ROW, JSON_SCHEMA, LIST_ITEM, SPEC_EL, SPEC_TYPE, TABLE_CELL, checkInlineTheme, checkThemeSelection, elementDefinitions, has, isDict, objectSchema, specCheck, specUnit, type FieldMap, type Obj, type Schema, type SpecType } from "@kumu/elements/spec/schema";

export const SPEC_DECK: Schema = [{ name: "string", pages: "pageFiles" }, { description: "string", theme: "inlineTheme", theme_name: "string", theme_file: "string", authorNotes: "strings", suppress: "suppress", refs: "refsPath", remote: "remote" }];
const BADGE_PLACEMENTS = ["slot", "corner"] as const;
export const SPEC_PAGE: Record<string, Schema> = {
  page: [{ title: "string" }, { lead: "string", kicker: "kicker", badges: "badges", badgePlacement: BADGE_PLACEMENTS, body: "elements", takeaway: "takeaway", citation: "markup", factIds: "referenceIds", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", pageLayout: "string", areas: "areas", background: "background" }],
  cover: [{ title: "string" }, { kicker: "string", badges: "badges", badgePlacement: BADGE_PLACEMENTS, subtitle: "string", speaker: "string", variant: "positiveInteger", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", areas: "areas", background: "background" }],
  divider: [{ num: "string", title: "string" }, { badges: "badges", badgePlacement: BADGE_PLACEMENTS, subtitle: "string", variant: "positiveInteger", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", areas: "areas", background: "background" }],
  spotlight: [{ base: "pageFile", focus: "elementIds" }, { separate: "boolean", margin: "nonNegativeNumber", text: "markup", fontSize: "positiveNumber", speakerNotes: "string", authorNotes: "strings", suppress: "suppress" }],
  blank: [{}, { backgroundColor: "color", badges: "badges", badgePlacement: BADGE_PLACEMENTS, footer: "boolean", body: "elements", citation: "markup", factIds: "referenceIds", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", pageLayout: "string", areas: "areas", background: "background" }],
};

const SLIDE_TYPES: Readonly<Record<string, SpecType>> = {
  ...SPEC_TYPE,
  referenceIds: { ...referenceIds, brief: "事実 ID 配列" },
  refsPath: { ...refsPath, brief: "台帳のパス" },
  remote: { ...remoteType, brief: '{"google": {"fileId": ID}}' },
  suppress: { ...suppressType(SLIDES_RULES), jsonSchema: () => ({ $ref: "#/$defs/suppress" }), brief: '[{"rule", "reason", "match"?}]' },
};

const SLIDE_UNITS: Record<string, string> = {
  "deck.theme": "インラインのテーマ定義（theme_name・theme_file と同時に書けない）",
  "deck.refs": "台帳ファイル（refs/v1）1 つへのパス（deck.json からの相対。台帳の形は kumu-refs スキル）",
  "deck.description": "Google Drive のファイルの説明（一番外の deck.json のみ。省略で既存の説明を保ち、空文字で消す）",
  "deck.remote": "書き出し先。kumu new が作ったデッキの ID を書き込み、plan・apply はここから読む（一番外の deck.json のものだけ。書き換えてもページを作り直さない）",
  factIds: "このページが頼る事実 ID（refs の台帳の facts。指定した事実だけを点検する。出典の行は自動で増やさない）",
  citation: "ページの下に描く出典の行（記法。台帳から自動では描かない）",
  "deck.theme_name": "テーマ名（theme・theme_file と同時に書けない。3 つとも省略時 navy）",
  "deck.theme_file": "deck.json からのテーマファイルのパス（theme・theme_name と同時に書けない）",
};
const slideUnit = (kind: string, key: string) => SLIDE_UNITS[kind + "." + key] ?? SLIDE_UNITS[key] ?? specUnit(kind, key);

export function checkSlideSpec(o: unknown, schema: Schema, loc: string, extra: FieldMap | null = null, origin: SourceOrigin | undefined = getOrigin(o)): asserts o is Obj {
  if (schema === SPEC_DECK && isDict(o)) checkThemeSelection(o, loc, origin);
  specCheck(o, schema, loc, extra, origin, SLIDE_TYPES, schema !== SPEC_DECK);
  if (schema === SPEC_DECK && isDict(o) && isDict(o.theme)) checkInlineTheme(o.theme, `${loc}.theme`, origin ? childOrigin(origin, "theme") : undefined);
  if (isDict(o) && has(o, "suppress")) validateSuppressions(o.suppress, SLIDES_RULES, `${loc}.suppress`, origin ? childOrigin(origin, "suppress") : undefined);
}

/** 書く形の早見表（kumu schema --brief）。extra は composer の部品（新しい部品と、今の部品に足したキー） */
export function specBrief(extra: Record<string, Schema> = {}): string {
  const keys = (schema: Schema, kind = ""): string => {
    const [need, opt] = schema;
    return Object.entries({ ...need, ...opt }).map(([k, v]) => {
      const ty = typeof v === "string" ? SLIDE_TYPES[v]!.brief ?? SLIDE_TYPES[v]!.label : v.join("|");
      const u = slideUnit(kind, k);
      return `${k}${k in need ? "*" : ""}（${ty}${u ? "。" + u : ""}）`;
    }).join(" ");
  };
  const lines = [`# ${API_VERSION} の早見表（全部は kumu schema。* は要るキー）`,
    `ファイルの先頭: {"apiVersion": "${API_VERSION}", "kind": "deck"・"page"・"element"}。deck は 1 ページ 1 ファイルを pages に並べる`,
    "色（使い方の名前。値はテーマが決める。文字の色は塗りと地から決まる）:\n" + ROLE_COLOR_NAMES.map((n) => `  ${n}: ${ROLE_COLORS[n]}`).join("\n"),
    "記法: **太字** <mark>強調</mark>（地に合う強調色＋太字、背景塗りなし） {32:文字}（32pt） [名前](URL) [名前](#p12)（p12.json のページ） <br>（段落の中の改行）。\\n で段落、どの段落も「- 」で始めると箇条書き", "",
    "## デッキ", "deck: " + keys(SPEC_DECK, "deck"), "", "## ページ（type。省くと page）"];
  lines.push(...Object.entries(SPEC_PAGE).map(([k, v]) => `${k}: ${keys(v, k)}`));
  lines.push("", "## 部品（type）", "どの部品にも: id（矢印の from・to で指す）、w（幅 in）、h（高さ in。row・stack・grid・gantt・list と icon・num・arrow は書かない）。"
    + "x・y は frame の中だけ");
  lines.push(...Object.entries(SPEC_EL).map(([k, v]) => `${k}: ${keys(v, k)}`));
  lines.push("  table の rows のセル（記法つきの文字か {…}）: " + keys(TABLE_CELL, "cell"), "  list の items の項目（記法つきの文字か {…}）: " + keys(LIST_ITEM, "item"), "  gantt の rows: " + keys(GANTT_ROW),
    "  gantt の bars: " + keys(GANTT_BAR), "  gantt の marks: " + keys(GANTT_MARK), "  bars の items の項目: " + keys(BARS_ITEM, "bitem"), "  bars の lineChart: " + keys(BARS_LINE), "  bars の threshold: " + keys(BARS_THRESHOLD),
    "  card の items の項目: " + keys(CARD_ITEM), "  flow の nodes の項目: " + keys(FLOW_NODE, "node"), "  flow の edges の項目: " + keys(FLOW_EDGE, "edge"));
  if (Object.keys(extra).length) {
    lines.push("", "## composer の部品（type。id・w・h と、frame の中の x・y も書ける）");
    lines.push(...Object.entries(extra).map(([k, v]) => (has(SPEC_EL, k) ? `${k} に足したキー: ${keys(v, k)}` : `${k}: ${keys(v, k)}`)));
  }
  return lines.join("\n");
}

/** 書く形の JSON Schema（kumu schema が出す）。extra は composer の部品（新しい部品と、今の部品に足したキー） */
export function specSchema(extra: Record<string, Schema> = {}): Obj {
  const defs = elementDefinitions(extra, true);
  for (const [kind, schema] of Object.entries(SPEC_PAGE))
    defs["page_" + kind] = objectSchema(kind, schema, null, kind !== "page", "page", SLIDE_TYPES, slideUnit);
  defs.page = { anyOf: Object.keys(SPEC_PAGE).map((kind) => ({ $ref: "#/$defs/page_" + kind })) };
  defs.deck = objectSchema("deck", SPEC_DECK, null, false, "deck", SLIDE_TYPES, slideUnit);
  defs.suppress = suppressType(SLIDES_RULES).jsonSchema!();
  delete defs.deck.properties.type;
  defs.deck.allOf = DECK_THEME_KEYS.flatMap((a, i) => DECK_THEME_KEYS.slice(i + 1).map((b) => ({ not: { required: [a, b] } })));
  const root = (ref: string, k8s: string): Obj => ({ allOf: [{ $ref: `#/$defs/${ref}` }], properties: { kind: { const: k8s } }, required: ["apiVersion", "kind"] });
  return { $schema: JSON_SCHEMA, $id: `https://github.com/mats16/kumu/${API_VERSION}`, title: `kumu のページ（${API_VERSION}）`,
    anyOf: [root("deck", "deck"), root("page", "page"), root("element", "element"), root("theme", "theme")], $defs: defs };
}
