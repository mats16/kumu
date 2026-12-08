import type { SourceOrigin } from "./origin.ts";

/** 書き方の誤りなどで止めるときの例外。message は人と AI に見せる文、origin は元の JSON の位置。 */
export class KumuError extends Error {
  override name = "KumuError";
  readonly origin?: SourceOrigin;
  constructor(message: string, origin?: SourceOrigin) {
    super(message);
    if (origin) this.origin = origin;
  }
}
