// Deck の出力の期待値（fixtures/slides）。KUMU_WRITE_FIXTURES=1 bun test で書き直す（変えたら PR に理由を書く）。
import { expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../../../fixtures/", import.meta.url);
export const readFx = (path: string) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));

export const WRITE = !!process.env.KUMU_WRITE_FIXTURES;

/** fixtures/<path> に書く（入力と期待値を 1 つのファイルに持つ見本を、KUMU_WRITE_FIXTURES のときに書き直す）。 */
export function writeFx(path: string, o: unknown): void {
  const f = fileURLToPath(new URL(path, ROOT));
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(o, null, 1) + "\n");
}

/** got を fixtures/<path> の期待値と値で比べる。KUMU_WRITE_FIXTURES のときは比べずに書く。 */
export function matchFx(path: string, got: unknown): void {
  const f = fileURLToPath(new URL(path, ROOT));
  if (process.env.KUMU_WRITE_FIXTURES) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify(got, null, 1) + "\n");
  } else expect(JSON.parse(JSON.stringify(got))).toEqual(readFx(path));
}
