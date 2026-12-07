// host.ts のブラウザー版（#host の browser）。ホストのファイルは読まない（read.ts が、呼ぶ側の渡したファイルだけを読む）。
// パスは / を起点にした POSIX の形。
import { OdError } from "kumu-core/errors";
import { fitName } from "./layouts.ts";

const noFile = (p: string): never => {
  throw Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: "ENOENT" });
};
export const readFileSync = (p: string, _enc?: "utf8"): never => noFile(p);
export const statSync = (p: string): never => noFile(p);
export const realpathSync = { native: (p: string): never => noFile(p) };
export const writeFileSync = (p: string, _data: unknown): never => {
  throw new OdError(`ブラウザーではファイルに書かない: ${p}`);
};

export const cwd = (): string => "/";
/** fit: cover の仮の画像のパス。ブラウザーでは書かない（手元の描画は置き換えたあとの本物の画像だけを読み、Google に組むのは Node） */
export const fitImage = (w: number, h: number): string => `/kumu-slides-fit/${fitName(w, h)[2]}`;
export const isAbsolute = (p: string): boolean => p.startsWith("/");
const norm = (p: string): string => {
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (s === "..") out.pop();
    else if (s && s !== ".") out.push(s);
  }
  return out.join("/");
};
export const resolve = (...ps: string[]): string => "/" + norm(ps.reduce((a, p) => (isAbsolute(p) ? p : `${a}/${p}`), cwd()));
export const readFilePath = resolve;
export const join = (...ps: string[]): string => {
  const p = ps.filter(Boolean).join("/"), n = norm(p);
  return isAbsolute(p) ? `/${n}` : n || ".";
};
export const dirname = (p: string): string => {
  const i = p.replace(/\/+$/, "").lastIndexOf("/");
  return i > 0 ? p.slice(0, i) : i === 0 ? "/" : ".";
};
export const basename = (p: string): string => {
  const s = p.replace(/\/+$/, "");
  return s.slice(s.lastIndexOf("/") + 1);
};
export const relative = (from: string, to: string): string => {
  const a = resolve(from).split("/").filter(Boolean), b = resolve(to).split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
};

/** 組むデッキの JSON の値（dict・配列・文字・数）を比べる。 */
export function isDeepStrictEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && isDeepStrictEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// shortcut: 同期の間だけ覚える。await の後のコールバックから組み直しても見分けない（compile の順番待ちは効く）。ブラウザーに AsyncContext が入ったら替える
export class AsyncLocalStorage<T> {
  #store: T | undefined;
  getStore(): T | undefined {
    return this.#store;
  }
  run<R>(store: T, fn: () => R): R {
    const prev = this.#store;
    this.#store = store;
    try {
      return fn();
    } finally {
      this.#store = prev;
    }
  }
}
