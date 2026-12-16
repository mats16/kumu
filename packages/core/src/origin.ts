// AST ノード・診断・エラーに付与する構造化ソース位置（SourceOrigin）。
// 正規表現逆引きに頼らず、ファイルパス・RFC 6901 JSON Pointer・Composer 展開チェーンを直接保持する。

export type ExpandedBy = {
  readonly composer: string;
  readonly component: string;
  readonly origin: SourceOrigin;
};

export type SourceOrigin = JsonOrigin | HtmlOrigin;
export type HtmlOrigin = {
  readonly file: string;
  readonly line: number;
  readonly range: readonly [number, number];
  readonly pointer?: never;
  readonly expandedBy?: never;
};
export type JsonOrigin = {
  readonly file?: string;
  readonly line?: number;
  readonly pointer: string; // RFC 6901 JSON Pointer（"" はルート）
  readonly expandedBy?: ExpandedBy;
};

export const escapePointerToken = (token: string): string => token.replace(/~/g, "~0").replace(/\//g, "~1");

export const childPointer = (pointer: string, key: string | number): string =>
  `${pointer}/${escapePointerToken(String(key))}`;

export function childOrigin(parent: JsonOrigin, key: string | number): JsonOrigin;
export function childOrigin(parent: SourceOrigin, key: string | number): SourceOrigin;
export function childOrigin(parent: SourceOrigin, key: string | number): SourceOrigin {
  if (parent.pointer === undefined) return parent;
  return {
    ...(parent.file !== undefined ? { file: parent.file } : {}),
    pointer: childPointer(parent.pointer, key),
    ...(parent.expandedBy ? { expandedBy: parent.expandedBy } : {}),
  };
}

/** 展開チェーンの最上位（利用者が書いた元の位置）を返す。 */
export function rootOrigin(origin: SourceOrigin): SourceOrigin {
  let cur = origin;
  while (cur.expandedBy) cur = cur.expandedBy.origin;
  return cur;
}

/** 人間・ログ向けの短い場所表記（例: p1.json#/body/0）。 */
export const formatOrigin = (origin: SourceOrigin): string =>
  origin.line !== undefined ? `${origin.file ?? ""}:${origin.line}` : origin.file ? `${origin.file}${origin.pointer ? `#${origin.pointer}` : ""}` : origin.pointer || "/";

const NODE_ORIGINS = new WeakMap<object, SourceOrigin>();

/** パース直後の JSON ツリー全オブジェクト／配列ノードに SourceOrigin を付与する。 */
export function attachOrigins(value: unknown, file?: string, pointer = ""): void {
  if (!value || typeof value !== "object") return;
  const origin: SourceOrigin = file !== undefined ? { file, pointer } : { pointer };
  NODE_ORIGINS.set(value, origin);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) attachOrigins(value[i], file, childPointer(pointer, i));
  } else {
    for (const [k, v] of Object.entries(value)) attachOrigins(v, file, childPointer(pointer, k));
  }
}

export const getOrigin = (value: unknown): SourceOrigin | undefined =>
  value && typeof value === "object" ? NODE_ORIGINS.get(value) : undefined;

export function setOrigin(value: unknown, origin: SourceOrigin): void {
  if (value && typeof value === "object") NODE_ORIGINS.set(value, origin);
}

/** SourceOrigin を引き継ぎながら JSON 値をディープクローンする。preserve のノードは、元の部品を包む展開の同一性を保つ。 */
export function cloneWithOrigins<T>(value: T, preserve?: ReadonlySet<object>): T {
  if (!value || typeof value !== "object") return value;
  if (preserve?.has(value)) return value;
  const origin = NODE_ORIGINS.get(value);
  if (Array.isArray(value)) {
    const out = value.map((x) => cloneWithOrigins(x, preserve));
    if (origin) NODE_ORIGINS.set(out, origin);
    return out as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "__proto__") Object.defineProperty(out, k, { value: cloneWithOrigins(v, preserve), enumerable: true, writable: true, configurable: true });
    else out[k] = cloneWithOrigins(v, preserve);
  }
  if (origin) NODE_ORIGINS.set(out, origin);
  return out as T;
}

/** Composer で新たに生成されたノード（まだ origin を持たないノード）へ、展開元への expandedBy チェーンを付与する。 */
export function markExpandedOrigins(value: unknown, expandedBy: ExpandedBy): void {
  if (!value || typeof value !== "object") return;
  if (!NODE_ORIGINS.has(value)) {
    const base = rootOrigin(expandedBy.origin);
    NODE_ORIGINS.set(value, base.pointer === undefined ? base : { ...(base.file !== undefined ? { file: base.file } : {}), pointer: base.pointer, expandedBy });
  }
  if (Array.isArray(value)) {
    for (const item of value) markExpandedOrigins(item, expandedBy);
  } else {
    for (const v of Object.values(value)) markExpandedOrigins(v, expandedBy);
  }
}
