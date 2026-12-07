// AST ノード・診断・エラーに付与する構造化ソース位置（SourceOrigin）。
// 正規表現逆引きに頼らず、ファイルパス・RFC 6901 JSON Pointer・Composer 展開チェーンを直接保持する。

export type ExpandedBy = {
  readonly composer: string;
  readonly component: string;
  readonly origin: SourceOrigin;
};

export type SourceOrigin = {
  readonly file?: string;
  readonly pointer: string; // RFC 6901 JSON Pointer（"" はルート）
  readonly expandedBy?: ExpandedBy;
};

export const escapePointerToken = (token: string): string => token.replace(/~/g, "~0").replace(/\//g, "~1");

export const childPointer = (pointer: string, key: string | number): string =>
  `${pointer}/${escapePointerToken(String(key))}`;

export const childOrigin = (parent: SourceOrigin, key: string | number): SourceOrigin => ({
  ...(parent.file !== undefined ? { file: parent.file } : {}),
  pointer: childPointer(parent.pointer, key),
  ...(parent.expandedBy ? { expandedBy: parent.expandedBy } : {}),
});

/** 展開チェーンの最上位（利用者が書いた元の位置）を返す。 */
export function rootOrigin(origin: SourceOrigin): SourceOrigin {
  let cur = origin;
  while (cur.expandedBy) cur = cur.expandedBy.origin;
  return cur;
}

/** 人間・ログ向けの短い場所表記（例: p1.json#/body/0）。 */
export const formatOrigin = (origin: SourceOrigin): string =>
  origin.file ? `${origin.file}${origin.pointer ? `#${origin.pointer}` : ""}` : origin.pointer || "/";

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

/** SourceOrigin を引き継ぎながら JSON 値をディープクローンする。 */
export function cloneWithOrigins<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  const origin = NODE_ORIGINS.get(value);
  if (Array.isArray(value)) {
    const out = value.map((x) => cloneWithOrigins(x));
    if (origin) NODE_ORIGINS.set(out, origin);
    return out as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "__proto__") Object.defineProperty(out, k, { value: cloneWithOrigins(v), enumerable: true, writable: true, configurable: true });
    else out[k] = cloneWithOrigins(v);
  }
  if (origin) NODE_ORIGINS.set(out, origin);
  return out as T;
}

/** Composer で新たに生成されたノード（まだ origin を持たないノード）へ、展開元への expandedBy チェーンを付与する。 */
export function markExpandedOrigins(value: unknown, expandedBy: ExpandedBy): void {
  if (!value || typeof value !== "object") return;
  if (!NODE_ORIGINS.has(value)) {
    const base = rootOrigin(expandedBy.origin);
    NODE_ORIGINS.set(value, { ...(base.file !== undefined ? { file: base.file } : {}), pointer: base.pointer, expandedBy });
  }
  if (Array.isArray(value)) {
    for (const item of value) markExpandedOrigins(item, expandedBy);
  } else {
    for (const v of Object.values(value)) markExpandedOrigins(v, expandedBy);
  }
}

/** 組むときの場所の続き（".rows[0].bars[1]"・"（table）.from" など）を origin の下にたどる。json を渡すと、そこにあるキーまでで止める。
 * 部品が組んだ図形（ガントの棒・グラフの値・ページの見出し）に、それを書いた JSON の場所を付けるため */
// shortcut: 場所の文字列（.key・[n]）を読む。組む部品が子の origin を直接渡すようになったら外す
export function descendOrigin(origin: SourceOrigin, suffix: string, json?: unknown): SourceOrigin {
  let out = origin, v = json;
  for (const m of suffix.replace(/（[^）]*）/g, "").matchAll(/\.([^.[:\s]+)|\[(\d+)\]/g)) {
    const key: string | number = m[1] ?? Number(m[2]);
    if (json !== undefined) {
      if (!v || typeof v !== "object" || !Object.hasOwn(v, key)) break;
      v = (v as Record<string, unknown>)[key as string];
    }
    out = childOrigin(out, key);
  }
  return out;
}
