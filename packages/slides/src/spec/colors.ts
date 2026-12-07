// slides/v1: 色を使い方の名前で書く。Deck・テーマの枠では内部の名前を使うので、読むときに直す。
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { COLOR_NAMES, ROLE_COLORS, ROLE_COLOR_NAMES } from "../consts.ts";

export { ROLE_COLORS, ROLE_COLOR_NAMES };
const TO_INTERNAL: Record<string, string> = Object.fromEntries(ROLE_COLOR_NAMES.map((k) => [k, ROLE_COLORS[k]![0]]));
const TO_ROLE: Record<string, string> = Object.fromEntries(ROLE_COLOR_NAMES.filter((k) => k !== "ON_INVERSE").map((k) => [ROLE_COLORS[k]![0], k]));

/** 色を書くキー（文字列の値だけ）。backgroundColors は [行, 列, 色] の並び。raw の中は Deck の引数なので、内部の名前のまま読む。 */
export const COLOR_KEYS = new Set(["borderColor", "color", "backgroundColor", "markColor"]);

type Obj = Record<string, unknown>;

function walk(o: unknown, f: (c: string, key: string, loc: string, origin?: SourceOrigin) => string, loc: string): unknown {
  const origin = getOrigin(o);
  if (Array.isArray(o)) {
    const out = o.map((v, i) => walk(v, f, `${loc}[${i}]`));
    if (origin) setOrigin(out, origin);
    return out;
  }
  if (!o || typeof o !== "object") return o;
  // fromEntries は __proto__ のキーも自身のキーとして残す（代入だとプロトタイプになり、知らないキーとして止められない）
  const out: Obj = Object.fromEntries(Object.entries(o as Obj).map(([k, v]) => {
    const at = `${loc}.${k}`;
    const kOrigin = origin ? childOrigin(origin, k) : undefined;
    if (k === "raw" || (k === "json" && (o as Obj).type === "code")) return [k, v];
    if (COLOR_KEYS.has(k) && typeof v === "string") return [k, f(v, k, at, kOrigin)];
    if (k === "backgroundColors" && Array.isArray(v))
      return [k, v.map((x, i) => (Array.isArray(x) && typeof x[2] === "string"
        ? x.map((c, j) => j === 2 ? f(c, "backgroundColors", `${at}[${i}][2]`, kOrigin ? childOrigin(childOrigin(kOrigin, i), 2) : undefined) : c)
        : x))];
    return [k, walk(v, f, at)];
  }));
  if (origin) setOrigin(out, origin);
  return out;
}

/** 本文の色を、内部の名前に直す。知らない名前と古い名前は、場所を付けて止める。 */
export function fromRoleColors<T>(body: T, where: string): T {
  return walk(body, (c, _k, loc, origin) => {
    if (c in TO_INTERNAL) return TO_INTERNAL[c]!;
    const hint = c in TO_ROLE ? `（古い名前。${TO_ROLE[c]} と書く）` : c === "WHITE" ? "（古い名前。文字なら ON_INVERSE、地なら CARD と書く）" : "";
    throw new KumuError(`${where}${loc}: 色 ${JSON.stringify(c)} は書けない${hint}（${ROLE_COLOR_NAMES.join("・")}。6 桁は書けない）`, origin);
  }, "") as T;
}

/** 内部の色の名前 c を役割の名前にする（raw を形のキーに昇格するとき）。WHITE は、文字（color）なら ON_INVERSE、地なら CARD。 */
export const colorToRole = (c: string, key: string): string => (c === "WHITE" ? (key === "color" ? "ON_INVERSE" : "CARD") : TO_ROLE[c] ?? c);

/** テーマのファイルの colors のキーを、内部の名前に直す。 */
export function themeColorsFromRoles(colors: Record<string, string>, where: string): Record<string, string> {
  return Object.fromEntries(Object.entries(colors).map(([k, v]) => {
    if (!(k in TO_INTERNAL) || k === "ON_INVERSE") throw new KumuError(`${where}: colors の ${k} は書けない（${ROLE_COLOR_NAMES.filter((n) => n !== "ON_INVERSE").join("・")}）`);
    return [TO_INTERNAL[k]!, v];
  }));
}

/** schema の色の enum とテーマの colors のキーを、役割の名前にする。 */
export function schemaRoleColors<T>(o: T): T {
  const internal = JSON.stringify([...COLOR_NAMES]);
  const go = (x: unknown): unknown => {
    if (Array.isArray(x)) return JSON.stringify(x) === internal ? [...ROLE_COLOR_NAMES] : x.map(go);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x as Obj).map(([k, v]) => [k, k === "colors" ? colorsSchema(v) : go(v)]));
    return x;
  };
  return go(o) as T;
}

/** テーマのファイルの colors の schema のキーを、役割の名前にする。 */
function colorsSchema(v: unknown): unknown {
  const o = v as { properties?: Obj } & Obj;
  if (!o || typeof o !== "object" || !o.properties) return v;
  return { ...o, properties: Object.fromEntries(Object.entries(o.properties).map(([k, d]) => [TO_ROLE[k] ?? k, d])) };
}

/** 早見表（spec_brief）の色の行を、役割の名前と使い方にする。 */
export const briefRoleColors = (brief: string): string =>
  brief.replace(/^色: .*$/m, "色（使い方の名前。値はテーマが決める。文字の色は塗りと地から決まる）:\n" + ROLE_COLOR_NAMES.map((n) => `  ${n}: ${ROLE_COLORS[n]![1]}`).join("\n"));
