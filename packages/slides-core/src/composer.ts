// 組み方（composer）。ページの装飾と JSON の部品を、組む前に組み込みの JSON へ書き換える（skills/kumu-slides-composers/references/api.md）。
// 書き換えた後は今の部品と同じ道を通るので、自動レイアウトと、Google と SVG の一致は composer によらない。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, markExpandedOrigins, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { ALIGN_KEYS, NO_H, NO_SIZE, ROLE_COLOR_NAMES, type RoleColor } from "./consts.ts";
import { _GEO, has, isDict, nearKey, SPEC_EL, specCheck, specLabel, specOk, type BARS_ITEM, type BARS_LINE, type BARS_THRESHOLD, type CARD_ITEM, type FieldMap, type FLOW_EDGE, type FLOW_NODE, type GANTT_BAR, type GANTT_MARK, type GANTT_ROW, type LIST_ITEM, type Obj, type Schema, type SpecEl, type TABLE_CELL } from "./spec/schema.ts";
import { specColor } from "./spec/md.ts";
import { DEFAULT_THEME_CONTEXT, hexOf, type ThemeContext } from "./theme.ts";
import { sharp } from "./composers/sharp.ts";

/** JSON に書く形の部品（{"type": …, …}）。色は役割の名前（ACCENT など）で書く */
export type ElementJson = { type: string; [key: string]: any };

// 値の型は SPEC_TYPE の型名から。範囲（0 以上・1 から）と、並びの長さや組み合わせは、組むときの検証に任せる。
type Value<T> = T extends "string" | "markup" ? string : T extends "color" ? RoleColor
  : T extends "nonNegativeNumber" | "number" | "positiveNumber" | "integer" | "positiveInteger" | "nonNegativeInteger" ? number
  : T extends "boolean" ? boolean
  : T extends "stringOrNumber" | "stringOrInteger" ? string | number
  : T extends "width" ? number | "fit"
  : T extends "positiveNumbers" | "positiveIntegers" | "barValues" | "barLineValues" ? number[]
  : T extends "strings" | "periods" | "barSeries" ? string[]
  : T extends "rowHeight" ? number | number[]
  : T extends "point" ? string | [number, number]
  : T extends "lineSpan" ? [number, number]
  : T extends "columnAligns" ? (typeof ALIGN_KEYS)[number][]
  : T extends "tableFills" ? [number | "all", number | "all", RoleColor][]
  : T extends "accentBar" ? { side: "left" | "top"; color: RoleColor }
  : T extends "barTentative" ? boolean | number[]
  : T extends "cardItems" ? Fields<typeof CARD_ITEM>[]
  : T extends "listItems" ? (string | Fields<typeof LIST_ITEM>)[]
  : T extends "tableRows" ? (string | Fields<typeof TABLE_CELL>)[][]
  : T extends "ganttRows" ? Fields<typeof GANTT_ROW>[] : T extends "ganttBars" ? Fields<typeof GANTT_BAR>[] : T extends "ganttMarks" ? Fields<typeof GANTT_MARK>[]
  : T extends "barItems" ? Fields<typeof BARS_ITEM>[] : T extends "barLineChart" ? Fields<typeof BARS_LINE> : T extends "barThreshold" ? Fields<typeof BARS_THRESHOLD>
  : T extends "flowNodes" ? Fields<typeof FLOW_NODE>[] : T extends "flowEdges" ? Fields<typeof FLOW_EDGE>[]
  : T extends "elements" | "nonEmptyElements" ? ElementJson[]
  : T extends readonly (infer U)[] ? U : unknown;
/** (要るキー, 書けるキー) の形の値 */
type Fields<S extends Schema> = { -readonly [k in keyof S[0]]: Value<S[0][k]> } & { -readonly [k in keyof S[1]]?: Value<S[1][k]> };
type Common<K> = { id?: string; x?: number; y?: number } & (K extends (typeof NO_SIZE)[number] ? {} : { w?: K extends "tag" ? number | "fit" : number } & (K extends (typeof NO_H)[number] ? {} : { h?: number }));
/** 組み込みの部品 K の、JSON に書く形 */
export type BuiltinElement<K extends keyof SpecEl> = { type: K } & Fields<SpecEl[K]> & Common<K>;
/** 組み込みの部品だけの ElementJson。expand が新しく書く部品に satisfies で付けると、キーの書き間違い（fontSzie）を tsc が止める。
 * 返り値の型にはしない: 継いだ composer が使うキーを付けて返すこともあるため */
export type BuiltinElementJson = { [K in keyof SpecEl]: BuiltinElement<K> }[keyof SpecEl];

/** 直前の章の扉の情報 */
export type Chapter = { readonly num: string; readonly title: string };

/** expand が読めるもの。テーマの値と章の情報は読むだけ */
export type ExpandContext = {
  /** 書き換える部品の、元の JSON の場所（spec[0].body[1]、p3.json.body[0]） */
  readonly loc: string;
  readonly theme: {
    /** 角丸の半径（in。テーマの cornerRadius） */
    readonly cornerRadius: number;
    /** 色の役割の名前 → 6 桁の色（# なし） */
    readonly colors: Readonly<Record<string, string>>;
  };
  /** 直前の章の扉（最初の扉より前は null） */
  readonly chapter: Chapter | null;
  /** 組むときの警告（json/build）に出す。場所は部品の場所を付ける */
  warn(message: string): void;
};

/** page.expand が受け取り・返せるページの装飾キー */
export const PAGE_CHROME_KEYS = ["kicker", "takeaway", "badges", "badgePlacement", "pageLayout"] as const;
const PAGE_CHROME_SET: ReadonlySet<string> = new Set(PAGE_CHROME_KEYS);

export type PageType = "page" | "cover" | "divider" | "blank";

/** page.expand が受け取り・返すページの装飾（ページ本文やタイトルは渡さない） */
export type PageChrome = {
  kicker?: string | { text?: string; num?: string; placement?: "title" | "corner" };
  takeaway?: string | { text: string; subtitle?: string; shape?: "rectangle" | "round-rectangle" };
  badges?: { text: string; backgroundColor?: RoleColor }[];
  badgePlacement?: "slot" | "corner";
  pageLayout?: string;
};

/** page.expand が読める文脈 */
export type PageExpandContext = ExpandContext & {
  /** このページの種別 */
  readonly pageType: PageType;
};

export type Component = {
  /** 書けるキー。required は要るキー、optional は書けるキー。型は SCHEMA_TYPES の名前（"string"・"markup"・"nonNegativeNumber"・"color" など。skills/kumu-slides-composers/references/api.md）か、選ぶ値の並び。
   * 新しい部品には id・x・y・w・h を共通の側が足す。今の部品に書くと、足したキーになる（expand の中で使い切る） */
  schema?: { required?: Readonly<Record<string, SchemaType>>; optional?: Readonly<Record<string, SchemaType>> };
  /** 部品を、今の JSON の部品（の木）に書き換える。同じ部品に同じ結果を返す。同じ種類を返すと、継いだ composer か組み込みの部品が受け取る */
  expand: (e: ElementJson, ctx: ExpandContext) => ElementJson;
};

export type PageComposer = {
  /** ページの装飾（PageChrome）を書き換える。継いだ composer のものも子 → 親の順に通る */
  expand: (p: PageChrome, ctx: PageExpandContext) => PageChrome;
};

export type Composer = {
  /** Google のデッキ（appProperties の kumu_composer）に残す名前。英数字と . _ - */
  name: string;
  /** 継ぐ composer（組み込みの名前か composer）。書かなければ default */
  extends?: string | Composer;
  /** この composer では当てはまらない、組み込みの決まりの警告を止める（QUIET_RULES） */
  quiet?: readonly string[];
  /** 部品の種類 → 書き換え */
  components?: Readonly<Record<string, Component>>;
  /** ページの装飾（PageChrome）の書き換え */
  page?: PageComposer;
};

/** quiet に書ける、組み込みの決まりの警告の ID（deck-design の決まり） */
export const QUIET_RULES = ["slides-visual-018", "slides-visual-024"] as const;

/** schema に書ける型の名前 → SPEC_TYPE の自己説明的な型名 */
export const SCHEMA_TYPES = Object.freeze({
  string: "string", markup: "markup", number: "number", nonNegativeNumber: "nonNegativeNumber", positiveNumber: "positiveNumber",
  integer: "integer", positiveInteger: "positiveInteger", boolean: "boolean", color: "color", elements: "nonEmptyElements", strings: "strings",
} as const);
/** schema のキーの型: SCHEMA_TYPES の名前か、選ぶ値の並び */
export type SchemaType = keyof typeof SCHEMA_TYPES | readonly string[];
const specTypes = (o: Readonly<Record<string, SchemaType>> | undefined): FieldMap =>
  Object.fromEntries(Object.entries(o ?? {}).map(([k, ty]) => [k, typeof ty === "string" ? SCHEMA_TYPES[ty] : ty]));

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CONTAINER = new Set(["row", "stack", "grid", "frame"]);
const GEO = ["x", "y", "w", "h"] as const;

const DEFAULT: Composer = Object.freeze({ name: "default", components: Object.freeze({}) });
const BUILTIN_MAP: Record<string, Composer> = { default: DEFAULT };

/** 組むときに使う形: 継ぐ順（自分が先）に並べた部品とページの書き換え */
export type ResolvedComposer = {
  name: string;
  layers: Readonly<Record<string, Component>>[];
  pageLayers: { name: string; expand: PageComposer["expand"] }[];
  quiet: ReadonlySet<string>;
  schemas: Record<string, Schema>;
};

const fail = (d: string, msg: string): never => {
  throw new KumuError(`composer「${d}」: ${msg}`);
};

/** composer を確かめて返す（型のある書き方の入口。渡さなくても loadDeck・compileDeck が確かめる） */
export function defineComposer<T extends Composer>(d: T): T {
  check(d, new Set());
  return d;
}

function check(d: unknown, seen: Set<unknown>): asserts d is Composer {
  if (!isDict(d)) throw new KumuError(`composer は {"name": …, "components": {…}} のオブジェクトで渡す（${typeof d}）`);
  const name = typeof d.name === "string" ? d.name : "";
  if (!NAME.test(name)) fail(name || "?", `name は英数字で始まる 64 字までの英数字と . _ -（Google のデッキに残す）: ${JSON.stringify(d.name)}`);
  if (has(BUILTIN_MAP, name) && BUILTIN_MAP[name] !== d) fail(name, `name は組み込みの composer の名前と同じにできない（${Object.keys(BUILTIN_MAP).join("・")}）。組み込みを変えるなら extends: "${name}" で継いで別の名前を付ける`);
  if (seen.has(d)) fail(name, "extends が自分に戻る");
  seen.add(d);
  const bad = Object.keys(d).filter((k) => !["name", "extends", "quiet", "components", "page"].includes(k));
  if (bad.length) fail(name, `知らないキー ${bad.join(", ")}（書けるもの: name・extends・quiet・components・page）`);
  if (d.extends !== undefined && typeof d.extends !== "string") check(d.extends, seen);
  if (typeof d.extends === "string" && !has(BUILTIN_MAP, d.extends)) fail(name, `extends の composer「${d.extends}」はない（組み込み: ${Object.keys(BUILTIN_MAP).join("・")}）`);
  const inherited = new Set<string>(); // 継いだ composer が schema を書いた新しい部品（包むだけなら schema は要らない）
  for (let x = d.extends; x !== undefined; x = typeof x === "string" ? BUILTIN_MAP[x]?.extends : x.extends)
    for (const [t, el] of Object.entries((typeof x === "string" ? BUILTIN_MAP[x]?.components : (x as Composer).components) ?? {})) if (isDict(el) && el.schema) inherited.add(t);
  for (const q of (d.quiet ?? []) as unknown[])
    if (!(QUIET_RULES as readonly unknown[]).includes(q)) fail(name, `quiet に書けるのは ${QUIET_RULES.join("・")}: ${JSON.stringify(q)}`);
  if (d.page !== undefined) {
    if (!isDict(d.page) || typeof d.page.expand !== "function") fail(name, "page: expand(p, ctx) を書く（ページの装飾を書き換える関数）");
    const extra = Object.keys(d.page).filter((k) => k !== "expand");
    if (extra.length) fail(name, `page: 知らないキー ${extra.join(", ")}（書けるもの: expand）`);
  }
  if (d.components !== undefined && !isDict(d.components)) fail(name, "components は 部品の種類 → {expand, schema} のオブジェクト");
  for (const [t, el] of Object.entries((d.components ?? {}) as Obj)) {
    const at = `components.${t}`;
    if (!/^[a-z][a-zA-Z0-9-]*$/.test(t)) fail(name, `${at}: 部品の種類は英小文字で始まる英数字と -`);
    if (!isDict(el) || typeof el.expand !== "function") fail(name, `${at}: expand(e, ctx) を書く（部品を今の部品に書き換える関数）`);
    const extra = Object.keys(el).filter((k) => k !== "expand" && k !== "schema");
    if (extra.length) fail(name, `${at}: 知らないキー ${extra.join(", ")}（書けるもの: expand・schema）`);
    if (el.schema === undefined) {
      if (!has(SPEC_EL, t) && !inherited.has(t)) fail(name, `${at}: 新しい部品には schema を書く（{required: {…}, optional: {…}}）`);
      continue;
    }
    if (!isDict(el.schema) || Object.keys(el.schema).some((k) => k !== "required" && k !== "optional")) fail(name, `${at}.schema は {required: {キー: 型}, optional: {キー: 型}}`);
    for (const [k, ty] of Object.entries({ ...(el.schema.required ?? {}), ...(el.schema.optional ?? {}) } as Obj)) {
      if (!(typeof ty === "string" ? has(SCHEMA_TYPES, ty) : Array.isArray(ty) && ty.length > 0)) {
        const near = typeof ty === "string" ? (ty === "md" ? "markup" : nearKey(ty, Object.keys(SCHEMA_TYPES))) : undefined;
        fail(name, `${at}.schema の ${k}: ${JSON.stringify(ty)} は型の名前ではない（${near ? `近いもの: ${near}。` : ""}型は ${Object.keys(SCHEMA_TYPES).join("・")} か、選ぶ値の並び（["info", "warn"]））`);
      }
      if (k === "type" || has(_GEO, k)) fail(name, `${at}.schema の ${k}: type・id・x・y・w・h は共通の側が決めるので書かない`);
      if (has(SPEC_EL, t) && (has(SPEC_EL[t]![0], k) || has(SPEC_EL[t]![1], k))) fail(name, `${at}.schema の ${k}: ${t} にもとからあるキーは書かない`);
    }
    if (has(SPEC_EL, t) && el.schema.required && Object.keys(el.schema.required).length) fail(name, `${at}.schema: 今の部品に足すキーは optional に書く（今の JSON が書けなくなるため）`);
  }
}

BUILTIN_MAP.sharp = Object.freeze(defineComposer(sharp));
/** 組み込みの composer。追加するときは src/composers/<名前>.ts に置いてここに並べる */
export const BUILTIN_COMPOSERS: Readonly<Record<string, Composer>> = Object.freeze(BUILTIN_MAP);

/** 名前か composer を、組む形にする。書かなければ default */
export function resolveComposer(d: string | Composer | undefined): ResolvedComposer {
  if (d === undefined) d = DEFAULT;
  if (typeof d === "string") {
    if (!has(BUILTIN_COMPOSERS, d)) throw new KumuError(`composer「${d}」はない（組み込み: ${Object.keys(BUILTIN_COMPOSERS).join("・")}）。自分の composer は、API なら defineComposer で作ったオブジェクトを、CLI なら --composer にモジュールのパスを渡す`);
    d = BUILTIN_COMPOSERS[d]!;
  }
  check(d, new Set());
  const layers: Readonly<Record<string, Component>>[] = [], pageLayers: { name: string; expand: PageComposer["expand"] }[] = [];
  const quiet = new Set<string>(), schemas: Record<string, Schema> = {};
  for (let x: string | Composer | undefined = d; x !== undefined; x = typeof x === "string" ? BUILTIN_COMPOSERS[x]!.extends : x.extends) {
    const o: Composer = typeof x === "string" ? BUILTIN_COMPOSERS[x]! : x;
    if (o.page) pageLayers.push({ name: o.name, expand: o.page.expand });
    const els = o.components ?? {};
    if (Object.keys(els).length) layers.push(els);
    for (const q of o.quiet ?? []) quiet.add(q);
    for (const [t, el] of Object.entries(els)) {
      if (!el.schema) continue;
      if (has(schemas, t)) {
        // 組み込みへの追加キーは合成する。新しい部品の schema は自分の定義が勝つ。
        if (has(SPEC_EL, t)) schemas[t] = [{}, { ...specTypes(el.schema.optional), ...schemas[t]![1] }];
      } else schemas[t] = [specTypes(el.schema.required), specTypes(el.schema.optional)];
    }
  }
  return { name: d.name, layers, pageLayers, quiet, schemas };
}

/** 書き換えで場所が変わった部品の、元の場所。from は、その部品を生んだ部品の種類（生んだ部品なら） */
type Origin = { loc: string; from?: string; inner?: string };

export type ComposerWarning = { message: string; origin?: SourceOrigin };

/** 書き換えた後の場所（組むときの、木の中の位置）→ 元の JSON の場所。警告・エラー・odPath・lint の場所を元に戻す */
export class Origins {
  private map = new Map<string, Origin>();
  private token: RegExp;
  /** expand の ctx.warn（ページを作ってから出す） */
  warns: ComposerWarning[] = [];

  constructor(where: string) {
    this.token = new RegExp(`(?<![\\w./-])${where.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\[\\d+\\]|\\.[A-Za-z0-9_-]+)*`, "g");
  }

  set(at: string, o: Origin): void {
    // 同じ場所も残し、生成された親の対応が元の子まで及ばないようにする。
    this.map.set(at, o);
  }

  get size(): number {
    return this.map.size;
  }

  /** 文の中の、書き換えた後の場所を元の場所にする */
  user(s: string): string {
    if (!this.map.size) return s;
    return s.replace(this.token, (tok) => {
      for (let key = tok; ; ) {
        const o = this.map.get(key);
        if (o) {
          const rest = tok.slice(key.length);
          if (!o.from) return o.loc + rest;
          const inner = `${o.inner ?? ""}${rest}`.replace(/^\./, "");
          return `${o.loc}（${o.from} を書き換えた部品${inner ? `の ${inner}` : ""}）`;
        }
        const cut = key.search(/(?:\[\d+\]|\.[A-Za-z0-9_-]+)$/);
        if (cut <= 0) return tok;
        key = key.slice(0, cut);
      }
    });
  }
}

/** JSON の値の中のオブジェクト → 元の JSON の場所 */
function paths(v: unknown, at: string, out: Map<object, string>): void {
  if (Array.isArray(v)) v.forEach((x, i) => paths(x, `${at}[${i}]`, out));
  else if (isDict(v)) {
    out.set(v, at);
    for (const [k, x] of Object.entries(v)) if (/^[A-Za-z0-9_-]+$/.test(k)) paths(x, `${at}.${k}`, out);
  }
}

const countId = (v: unknown, id: unknown): number =>
  Array.isArray(v) ? v.reduce((n: number, x) => n + countId(x, id), 0) : isDict(v) ? (v.id === id ? 1 : 0) + Object.entries(v).reduce((n, [k, x]) => n + (v.type === "code" && k === "json" ? 0 : countId(x, id)), 0) : 0;

const themeCtx = (theme: ThemeContext): ExpandContext["theme"] => Object.freeze({
  cornerRadius: theme.radius,
  colors: Object.freeze(Object.fromEntries(ROLE_COLOR_NAMES.map((r) => [r, hexOf(specColor(r), theme)]))),
});

/** ページの装飾（PageChrome）だけを composer の page.expand（子 → 親）で書き換える。色は役割の名前のまま。
 * 渡すのは許可キーだけの独立コピーなので、ページ本文やタイトルへの破壊的変更は構造的に起きない。 */
export function expandPage(body: Obj, where: string, pageType: PageType, d: ResolvedComposer, chapter: Chapter | null = null, themeContext: ThemeContext = DEFAULT_THEME_CONTEXT): { body: Obj; warns: ComposerWarning[] } {
  if (!d.pageLayers.length) return { body, warns: [] };
  const warns: ComposerWarning[] = [];
  const theme = themeCtx(themeContext);
  const pageOrigin = getOrigin(body);
  const ctx: PageExpandContext = Object.freeze({
    loc: where,
    theme,
    chapter,
    pageType,
    warn: (m: string) => void warns.push({ message: `${where}（${pageType}）: ${m}`, origin: pageOrigin }),
  });
  let chrome: PageChrome = {};
  for (const k of PAGE_CHROME_KEYS) if (has(body, k) && body[k] !== undefined) chrome[k] = structuredClone(body[k]);
  for (const layer of d.pageLayers) {
    let out: unknown;
    try {
      out = layer.expand(chrome, ctx);
    } catch (x) {
      if (x instanceof KumuError) throw new KumuError(`${where}（${pageType}）: ${x.message}`, x.origin ?? pageOrigin);
      throw new KumuError(`${where}（${pageType}）: composer「${layer.name}」の page.expand が止まった（${x instanceof Error ? x.message : String(x)}）`, pageOrigin);
    }
    if (!isDict(out))
      throw new KumuError(`${where}（${pageType}）: composer「${layer.name}」の page.expand はオブジェクトを返す（返した値: ${JSON.stringify(out) ?? String(out)}）`, pageOrigin);
    const bad = Object.keys(out).filter((k) => !PAGE_CHROME_SET.has(k));
    if (bad.length)
      throw new KumuError(`${where}（${pageType}）: composer「${layer.name}」の page.expand は ${PAGE_CHROME_KEYS.join("・")} だけ返せる（返したキー: ${bad.join(", ")}）`, pageOrigin);
    chrome = out as PageChrome;
  }
  const next: Obj = { ...body };
  if (pageOrigin) setOrigin(next, pageOrigin);
  for (const k of PAGE_CHROME_KEYS) delete next[k];
  for (const k of PAGE_CHROME_KEYS) if (has(chrome, k) && chrome[k] !== undefined) next[k] = chrome[k];
  return { body: next, warns };
}

/** ページ・テーマの領域（か部品 1 つのファイル）の部品を composer で書き換える。
 * 場所は SpecPage と同じに数える（body[i]・areas.<名前>[i]・items[i]）。部品 1 つのファイルは、型のないページの body[0] に置かれる */
export function expandBody(body: Obj, where: string, element: boolean, d: ResolvedComposer, chapter: Chapter | null = null, themeContext: ThemeContext = DEFAULT_THEME_CONTEXT): { body: Obj; origins: Origins } {
  const origins = new Origins(where);
  if (!d.layers.length && !Object.keys(d.schemas).length) return { body, origins };
  const orig = new Map<object, string>();
  if (element) paths(body, `${where}.body[0]`, orig);
  else paths(body, where, orig);
  const theme = themeCtx(themeContext);

  type Gen = { loc: string; from: string; at: string };
  const node = (e: unknown, at: string, used: Set<string>, gen: Gen | null, ancestors: ReadonlySet<object> = new Set()): unknown => {
    if (!isDict(e)) return e;
    const mine = orig.get(e);
    if (mine !== undefined) { // 利用者が書いた部品（書き換えで動いていても、元の場所に戻す）
      // 自身を子にして包んだ場合は、適用済みの書き換えを繰り返さない。
      if (!ancestors.has(e)) {
        used = new Set();
        ancestors = new Set(ancestors).add(e);
      }
      gen = null;
      origins.set(at, { loc: mine });
    } else if (gen) origins.set(at, { loc: gen.loc, from: gen.from, inner: at.slice(gen.at.length) });
    const shown = (): string => mine ?? (gen ? `${gen.loc}（${gen.from} を書き換えた部品${at.length > gen.at.length ? `の ${at.slice(gen.at.length).replace(/^\./, "")}` : ""}）` : at);
    let cur: Obj = e;
    const added = new Set<string>();
    for (;;) {
      const t = cur.type;
      if (typeof t !== "string") break;
      const checked = `schema\0${t}`;
      const curOrigin = getOrigin(cur) ?? getOrigin(e);
      if (has(d.schemas, t) && !used.has(checked)) {
        used.add(checked); // 継いだ composer に渡すときは、消費済みの必須キーを求めない。
        const [need, opt] = d.schemas[t]!;
        if (has(SPEC_EL, t)) { // 今の部品に足したキーだけを確かめる（ほかは組み込みの解釈が確かめる）
          for (const [k, ty] of Object.entries(opt)) {
            if (!has(cur, k)) continue;
            added.add(k);
            if (!specOk(cur[k], ty))
              throw new KumuError(`${shown()}（${t}）.${k}: ${JSON.stringify(cur[k])} は書けない（${specLabel(ty)}。composer「${d.name}」が足したキー）`, curOrigin ? childOrigin(curOrigin, k) : undefined);
          }
        } else {
          specCheck(cur, [need, opt],
            `${shown()}（${t}）`, _GEO, curOrigin);
        }
      }
      const i = d.layers.findIndex((l, j) => has(l, t) && !used.has(`${j}\0${t}`));
      if (i < 0) break;
      used.add(`${i}\0${t}`);
      const here = shown();
      let out: unknown;
      try {
        out = d.layers[i]![t]!.expand(cur as ElementJson, { loc: here, theme, chapter, warn: (m: string) => void origins.warns.push({ message: `${here}（${t}）: ${m}`, origin: curOrigin }) });
      } catch (x) {
        if (x instanceof KumuError) throw new KumuError(`${here}（${t}）: ${x.message}`, x.origin ?? curOrigin);
        throw new KumuError(`${here}（${t}）: composer「${d.name}」の expand が止まった（${x instanceof Error ? x.message : String(x)}）`, curOrigin);
      }
      if (!isDict(out) || typeof out.type !== "string")
        throw new KumuError(`${here}（${t}）: composer「${d.name}」の expand は部品（{"type": …}）を返す（返した値: ${JSON.stringify(out) ?? String(out)}）`, curOrigin);
      if (out === cur) continue;
      const carried: Obj = { ...out };
      for (const k of GEO) if (has(cur, k) && !has(out, k)) carried[k] = cur[k];
      if (has(cur, "id")) {
        const n = countId(out, cur.id);
        if (n > 1) throw new KumuError(`${here}（${t}）: composer「${d.name}」の expand が、id「${cur.id}」を ${n} つの部品に書いた（つなぎ先にする部品 1 つにだけ書く）`, curOrigin);
        if (n === 0) carried.id = cur.id;
      }
      if (curOrigin) markExpandedOrigins(carried, { composer: d.name, component: t, origin: curOrigin });
      if (!gen) gen = { loc: mine ?? at, from: e.type as string, at };
      origins.set(at, { loc: gen.loc, from: gen.from, inner: at.slice(gen.at.length) });
      cur = carried;
    }
    const t = cur.type;
    const finalOrigin = getOrigin(cur) ?? getOrigin(e);
    if (typeof t === "string" && !has(SPEC_EL, t))
      throw new KumuError(`${shown()}（${t}）: ` + (d.layers.some((l) => has(l, t)) ? `composer「${d.name}」の書き換えが、また ${t} を返した（expand は今の部品 ${Object.keys(SPEC_EL).join("・")} を返す）`
        : `type「${t}」の部品はない（今の部品は ${Object.keys(SPEC_EL).join("・")}。composer「${d.name}」の部品は ${Object.keys(d.schemas).filter((k) => !has(SPEC_EL, k)).join("・") || "なし"}）`), finalOrigin);
    const left = [...added].filter((k) => has(cur, k));
    if (left.length) throw new KumuError(`${shown()}（${t}）: composer「${d.name}」が足したキー ${left.join(", ")} が、書き換えた後に残った（expand の中で使い切る）`, finalOrigin);
    if (typeof t === "string" && CONTAINER.has(t) && Array.isArray(cur.items)) {
      const items = cur.items.map((c: unknown, k: number) => node(c, `${at}.items[${k}]`, new Set(used), gen, ancestors));
      if (items.some((c: unknown, k: number) => c !== cur.items[k])) {
        const prev = cur;
        cur = { ...cur, items };
        const o = getOrigin(prev);
        if (o) setOrigin(cur, o);
      }
    }
    return cur;
  };
  const list = (xs: unknown, at: string): unknown => (Array.isArray(xs) ? xs.map((e, i) => node(e, `${at}[${i}]`, new Set(), null)) : xs);
  if (element) return { body: node(body, `${where}.body[0]`, new Set(), null) as Obj, origins };
  const out: Obj = { ...body };
  const rootOrig = getOrigin(body);
  if (rootOrig) setOrigin(out, rootOrig);
  for (const k of ["body", "content"]) if (has(body, k)) out[k] = list(body[k], `${where}.${k}`);
  if (isDict(body.areas)) out.areas = Object.fromEntries(Object.entries(body.areas).map(([n, xs]) => [n, list(xs, `${where}.areas.${n}`)]));
  return { body: out, origins };
}
