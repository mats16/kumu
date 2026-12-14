// RFC 6901 JSON Pointer のパース・読み取り・不変更新・祖先列挙（ブラウザー安全・プロトタイプ汚染防御付き）。
import { KumuError } from "./errors.ts";
import { childPointer } from "./origin.ts";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ARRAY_INDEX = /^(?:0|[1-9][0-9]*)$/;

/** RFC 6901 のトークンを元のキー文字列に戻す。不正な ~ 並びは KumuError で止める。 */
export function unescapePointerToken(token: string): string {
  if (/~(?![01])/.test(token)) throw new KumuError(`Invalid JSON Pointer escape in "${token}". Use ~0 for ~ and ~1 for /.`);
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** RFC 6901 JSON Pointer をトークン列へ分解する（"" はルート []）。プロトタイプ汚染キーは拒否する。 */
export function parsePointer(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new KumuError(`JSON Pointer must be empty or start with /: "${pointer}"`);
  const tokens = pointer.slice(1).split("/").map(unescapePointerToken);
  for (const t of tokens) if (FORBIDDEN_KEYS.has(t)) throw new KumuError(`Invalid JSON Pointer key: "${t}"`);
  return tokens;
}

/** ルート "" から対象 pointer までの祖先ポインタ列を返す。 */
export function ancestorPointers(pointer: string): string[] {
  const tokens = parsePointer(pointer), out = [""];
  let cur = "";
  for (const t of tokens) {
    cur = childPointer(cur, t);
    out.push(cur);
  }
  return out;
}

/** root から RFC 6901 JSON Pointer が指す値を読む（見つからなければ found: false）。 */
export function getAtPointer(root: unknown, pointer: string): { found: boolean; value: unknown } {
  let cur: unknown = root;
  for (const token of parsePointer(pointer)) {
    if (Array.isArray(cur)) {
      if (!ARRAY_INDEX.test(token)) return { found: false, value: undefined };
      const i = Number(token);
      if (i >= cur.length) return { found: false, value: undefined };
      cur = cur[i];
    } else if (cur && typeof cur === "object" && Object.hasOwn(cur, token)) {
      cur = (cur as Record<string, unknown>)[token];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: cur };
}

/** root の pointer が指す既存ノードを value で置き換えた新しい JSON ツリーを返す（元オブジェクトは変更しない）。 */
export function setAtPointer(root: unknown, pointer: string, value: unknown): unknown {
  const tokens = parsePointer(pointer);
  if (!tokens.length) return value;
  const update = (cur: unknown, depth: number): unknown => {
    const token = tokens[depth]!;
    const last = depth === tokens.length - 1;
    if (Array.isArray(cur)) {
      if (!ARRAY_INDEX.test(token)) throw new KumuError(`JSON Pointer "${pointer}": Expected an integer array index, got "${token}"`);
      const i = Number(token);
      if (i >= cur.length) throw new KumuError(`JSON Pointer "${pointer}": Array index ${i} out of bounds (length ${cur.length})`);
      const next = cur.slice();
      next[i] = last ? value : update(cur[i], depth + 1);
      return next;
    }
    if (cur && typeof cur === "object" && Object.hasOwn(cur, token)) {
      const obj = cur as Record<string, unknown>;
      return { ...obj, [token]: last ? value : update(obj[token], depth + 1) };
    }
    throw new KumuError(`JSON Pointer "${pointer}": No match for "${token}"`);
  };
  return update(root, 0);
}
