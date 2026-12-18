// 回線・時計・待ちの型と既定値。GoogleClient がインスタンスごとに保持する。

export const TIMEOUT = 120; // 秒。付けないと、つながったまま返事が来ないとき止まり続ける
export const SLOW = 600; // POST の秒。pptx の変換や大きい batchUpdate は、返事が 2 分を超えうる。POST は送ったあとに切れても取り直さないので、長く待つ

/** fetch の init に、待つ秒（timeout）を足したもの。Bun は timeout をミリ秒で読むため、実際の fetch には signal だけで期限を伝える。 */
export type FetchInit = RequestInit & { timeout?: number };
export type Fetch = (url: string, init: FetchInit) => Promise<Response>;

export const defaultFetch: Fetch = (url, { timeout, ...init }) => {
  if (timeout !== undefined) init.signal ??= AbortSignal.timeout(timeout * 1000);
  return fetch(url, init);
};
export const defaultSleep = (s: number): Promise<void> => new Promise((r) => setTimeout(r, s * 1000));
export const defaultNow = (): number => Date.now() / 1000;
export const defaultErr = (line: string): void => { process.stderr.write(line + "\n"); };
