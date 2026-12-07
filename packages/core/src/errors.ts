/** 書き方の誤りなどで止めるときの例外。message は人と AI に見せる文。 */
export class KumuError extends Error {
  override name = "KumuError";
}
