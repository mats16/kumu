// 外部依存ゼロの軽量 TS Schema Builder。Slides と Docs の両方から使う単一スキーマ基盤。
import { KumuError } from "./errors.ts";
import { childOrigin, getOrigin, type SourceOrigin } from "./origin.ts";

export interface SchemaType<T = unknown> {
  readonly name: string;
  readonly label: string;
  readonly check: (v: unknown) => v is T;
  readonly jsonSchema?: () => Record<string, unknown>;
  /** 合わない値 v の直し方（label より具体的に言えるときだけ返す） */
  readonly explain?: (v: unknown) => string | undefined;
}

export type Infer<S> = S extends SchemaType<infer T> ? T : never;

export type ObjectFields = Readonly<Record<string, SchemaType<any>>>;

export type InferObject<R extends ObjectFields, O extends ObjectFields> =
  { -readonly [K in keyof R]: Infer<R[K]> } & { -readonly [K in keyof O]?: Infer<O[K]> };

const isDict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const HEX6 = /^[0-9A-Fa-f]{6}$/;

/** 止める文に書く値の表記（NaN / Infinity を含む）。 */
export const showValue = (v: unknown): string => (typeof v === "number" && !Number.isFinite(v) ? String(v) : JSON.stringify(v) ?? "null");

export const s = {
  string: (label = "string"): SchemaType<string> => ({
    name: "string",
    label,
    check: (v): v is string => typeof v === "string",
    jsonSchema: () => ({ type: "string" }),
  }),
  nonEmptyString: (label = "nonempty string"): SchemaType<string> => ({
    name: "nonEmptyString",
    label,
    check: (v): v is string => typeof v === "string" && v.trim().length > 0,
    jsonSchema: () => ({ type: "string", minLength: 1 }),
  }),
  hex6: (label = "six-digit hexadecimal color without #"): SchemaType<string> => ({
    name: "hex6",
    label,
    check: (v): v is string => typeof v === "string" && HEX6.test(v),
    jsonSchema: () => ({ type: "string", pattern: "^[0-9A-Fa-f]{6}$" }),
  }),
  number: (label = "number (may be negative)"): SchemaType<number> => ({
    name: "number",
    label,
    check: isFiniteNum,
    jsonSchema: () => ({ type: "number" }),
  }),
  nonNegativeNumber: (label = "nonnegative number"): SchemaType<number> => ({
    name: "nonNegativeNumber",
    label,
    check: (v): v is number => isFiniteNum(v) && v >= 0,
    jsonSchema: () => ({ type: "number", minimum: 0 }),
  }),
  positiveNumber: (label = "positive number"): SchemaType<number> => ({
    name: "positiveNumber",
    label,
    check: (v): v is number => isFiniteNum(v) && v > 0,
    jsonSchema: () => ({ type: "number", exclusiveMinimum: 0 }),
  }),
  integer: (label = "integer"): SchemaType<number> => ({
    name: "integer",
    label,
    check: isInt,
    jsonSchema: () => ({ type: "integer" }),
  }),
  nonNegativeInteger: (label = "nonnegative integer"): SchemaType<number> => ({
    name: "nonNegativeInteger",
    label,
    check: (v): v is number => isInt(v) && v >= 0,
    jsonSchema: () => ({ type: "integer", minimum: 0 }),
  }),
  positiveInteger: (label = "positive integer"): SchemaType<number> => ({
    name: "positiveInteger",
    label,
    check: (v): v is number => isInt(v) && v >= 1,
    jsonSchema: () => ({ type: "integer", minimum: 1 }),
  }),
  boolean: (label = "true or false"): SchemaType<boolean> => ({
    name: "boolean",
    label,
    check: (v): v is boolean => typeof v === "boolean",
    jsonSchema: () => ({ type: "boolean" }),
  }),
  enum: <const T extends readonly string[]>(values: T, label?: string): SchemaType<T[number]> => ({
    name: "enum",
    label: label ?? values.join(", "),
    check: (v): v is T[number] => typeof v === "string" && (values as readonly string[]).includes(v),
    jsonSchema: () => ({ enum: [...values] }),
  }),
  array: <T>(item: SchemaType<T>, opts: { min?: number; max?: number; label?: string } = {}): SchemaType<T[]> => ({
    name: `array<${item.name}>`,
    label: opts.label ?? `array of ${item.label}`,
    check: (v): v is T[] =>
      Array.isArray(v)
      && (opts.min === undefined || v.length >= opts.min)
      && (opts.max === undefined || v.length <= opts.max)
      && v.every((x) => item.check(x)),
    jsonSchema: () => ({
      type: "array",
      ...(item.jsonSchema ? { items: item.jsonSchema() } : {}),
      ...(opts.min !== undefined ? { minItems: opts.min } : {}),
      ...(opts.max !== undefined ? { maxItems: opts.max } : {}),
    }),
  }),
  tuple: <const T extends readonly SchemaType<any>[]>(items: T, label?: string): SchemaType<{ [K in keyof T]: Infer<T[K]> }> => ({
    name: "tuple",
    label: label ?? `[${items.map((x) => x.label).join(", ")}]`,
    check: (v): v is { [K in keyof T]: Infer<T[K]> } =>
      Array.isArray(v) && v.length === items.length && items.every((t, i) => t.check(v[i])),
  }),
  record: <T>(val: SchemaType<T>, opts: { key?: (k: string) => boolean; label?: string } = {}): SchemaType<Record<string, T>> => ({
    name: `record<${val.name}>`,
    label: opts.label ?? `map from key to ${val.label}`,
    check: (v): v is Record<string, T> =>
      isDict(v) && Object.entries(v).every(([k, x]) => (!opts.key || opts.key(k)) && val.check(x)),
  }),
  union: <const T extends readonly SchemaType<any>[]>(items: T, label?: string): SchemaType<Infer<T[number]>> => ({
    name: "union",
    label: label ?? items.map((x) => x.label).join(" or "),
    check: (v): v is Infer<T[number]> => items.some((t) => t.check(v)),
  }),
  custom: <T>(name: string, label: string, check: (v: unknown) => v is T, jsonSchema?: () => Record<string, unknown>): SchemaType<T> => ({
    name,
    label,
    check,
    jsonSchema,
  }),
};

/** よく書き間違えるキー名から、許可されたキーの中で近い候補を 1 つ返す。 */
export function nearKey(k: string, keys: readonly string[], synonyms: Readonly<Record<string, readonly string[]>> = {}): string | undefined {
  const syn = (Object.hasOwn(synonyms, k) ? synonyms[k]! : []).find((x) => keys.includes(x));
  if (syn) return syn;
  const norm = (x: string) => x.toLowerCase().replace(/[_-]/g, "");
  const a = norm(k);
  const dist = (b: string): number => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length]!;
  };
  const scored = keys.filter((x) => x !== "type").map((x) => [x, norm(x)] as const)
    .map(([x, b]) => [x, dist(b) <= Math.min(2, Math.floor(a.length / 3)) || (a.length >= 3 && b.length >= 3 && (b.includes(a) || a.includes(b))) ? dist(b) : Infinity] as const);
  const best = scored.reduce((m, c) => (c[1] < m[1] ? c : m), ["", Infinity] as readonly [string, number]);
  return best[1] < Infinity ? best[0] : undefined;
}

export type ValidateOptions = {
  readonly loc: string;
  readonly origin?: SourceOrigin;
  readonly synonyms?: Readonly<Record<string, readonly string[]>>;
  readonly allowTypeKey?: boolean;
  readonly updateHint?: boolean;
};

/** オブジェクトが (required, optional) のスキーマに合うかを検証し、誤りがあれば SourceOrigin 付きの KumuError で止める。 */
export function validateObject<R extends ObjectFields, O extends ObjectFields>(
  value: unknown,
  required: R,
  optional: O,
  opts: ValidateOptions,
): InferObject<R, O> {
  const origin = opts.origin ?? getOrigin(value);
  if (!isDict(value)) throw new KumuError(`${opts.loc}: Expected an object {…}`, origin);
  const known: Record<string, SchemaType<any>> = {
    ...(opts.allowTypeKey ? { type: s.string() } : {}),
    ...required,
    ...optional,
  };
  const knownKeys = Object.keys(known);
  const bad = Object.keys(value).filter((k) => !Object.hasOwn(known, k));
  if (bad.length) {
    const near = bad.map((k) => nearKey(k, knownKeys, opts.synonyms)).filter(Boolean);
    const keyOrigin = origin ? childOrigin(origin, bad[0]!) : undefined;
    throw new KumuError(
      `${opts.loc}: Unknown key ${bad.join(", ")} (${near.length ? `Did you mean ${near.join(", ")}? ` : ""}Allowed keys: ${knownKeys.join(", ")}${opts.updateHint ? ". Update kumu if the key requires a newer version" : ""})`,
      keyOrigin,
    );
  }
  const lack = Object.keys(required).filter((k) => !(k in value));
  if (lack.length) throw new KumuError(`${opts.loc}: Missing required key ${lack.join(", ")}`, origin);
  for (const [k, v] of Object.entries(value)) {
    const schema = known[k]!;
    if (!schema.check(v)) {
      const keyOrigin = origin ? childOrigin(origin, k) : undefined;
      const why = schema.explain?.(v);
      throw new KumuError(`${opts.loc}.${k}: ${why ?? `Invalid value ${showValue(v)} (expected ${schema.label})`}`, keyOrigin);
    }
  }
  return value as InferObject<R, O>;
}
