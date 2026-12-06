// テーマ・字幅・asset の共有設定を、段落を先読みしてから組み終わるまで別のコンパイルに渡さない。
import { AsyncLocalStorage } from "#host";
import { OdError } from "kumu-core/errors";
import { useFiles } from "./read.ts";

// 組んでいる途中かどうか。コールバックに受け継がれた値は、組み終わると open が落ちる。
const active = new AsyncLocalStorage<{ open: boolean }>();
let tail: Promise<unknown> = Promise.resolve();
export function compile<T>(run: () => Promise<T>): Promise<T> {
  // 組んでいる途中のコールバックから組むと、待てば親が終わらずに止まり、待たなければ親の設定を書き換える。
  if (active.getStore()?.open) return Promise.reject(new OdError("組んでいる途中のコールバック（segment・record など）からは、別のデッキを組めない。組み終わってから呼ぶか、先に組んだ結果を渡す"));
  const owner = { open: true };
  const next = tail.then(() => active.run(owner, async () => {
    try { return await run(); } finally { owner.open = false; useFiles(); } // 呼ぶ側が渡したファイルを、次のコンパイルや組む外の読み込みに残さない
  }));
  tail = next.catch(() => undefined);
  return next;
}
