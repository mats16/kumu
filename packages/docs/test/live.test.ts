// Google の実環境での確認。KUMU_TEST_DRIVE_FOLDER_ID にテスト専用の Drive のフォルダの ID を渡したときだけ動く（公開 CI は渡さないので、認証も Google への書き込みも要らない）。
// 組んだ文書は、終わりにゴミ箱に移す。動かし方: KUMU_TEST_DRIVE_FOLDER_ID=<フォルダの ID> bun test packages/docs/test/live.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trash } from "@kumu/google";
import { main } from "../src/cli.ts";

const FOLDER_ID = process.env.KUMU_TEST_DRIVE_FOLDER_ID;
const SAMPLES = join(import.meta.dir, "..", "..", "..", "fixtures", "docs", "samples");
const work = mkdtempSync(join(tmpdir(), "kumu-docs-live-"));
// 見本の画像の URL は実在しないので、手元の画像にする（手元の画像を Google に運ぶ carry も通る）
writeFileSync(join(work, "doc.md"), readFileSync(join(SAMPLES, "themed.md"), "utf8").replace("https://example.com/c.png", "gcp/bigquery.png"));
// 表紙・箇条書き・引用・表・コード・改ページのある見本。mermaid は npx で mermaid-cli と Chrome を取ってくるので外し、画像とロゴは手元の画像にする
writeFileSync(join(work, "basic.md"), readFileSync(join(SAMPLES, "basic.md"), "utf8").replace("---\nname:", "---\ntheme: standard\nname:").replace(/図: [^\n]*\n```mermaid\n[\s\S]*?```\n|```mermaid\n[\s\S]*?```\n/g, "")
  .replace(/\]\((https:\/\/example\.com\/[ab]\.(png|svg)[^)]*|img\.png)\)/g, "](gcp/bigquery.png)"));
const opts = ["--copyright", "© Example", "--logo", "gcp/bigquery.png", "--assets", join(SAMPLES, "..", "..", "assets"), "--theme-file", join(SAMPLES, "themes", "letter.json"), "--out", join(work, "out")];
const made: string[] = [];

/** kumu-docs を同じプロセスで動かし、終了コードと標準出力を返す。 */
async function cli(...args: string[]): Promise<[number, string]> {
  const out: string[] = [], w = process.stdout.write;
  process.stdout.write = ((s: string) => (out.push(s), true)) as typeof w;
  try {
    return [await main([...args, ...opts]), out.join("")];
  } finally {
    process.stdout.write = w;
  }
}

afterAll(async () => {
  for (const id of made) await trash(id);
  rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!FOLDER_ID)("Google Docs", () => {
  test("new で組み、check で doc.md と同じになり、直していなければ build が止まらない", async () => {
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const [, built] = await cli("new", FOLDER_ID!, `${day}_試し_米国向け_kumu-docs`, join(work, "doc.md"));
    const did = JSON.parse(built).documentId;
    made.push(did);
    const [code, text] = await cli("check", did, join(work, "doc.md"));
    expect(text).toContain("== 要修正（doc.md と組んだ文書の差。- が doc.md、+ が組んだ文書）: 0 ==");
    expect(code).toBe(0);
    expect((await cli("build", did, join(work, "doc.md")))[0]).toBe(0); // 画面での修正もコメントもないので --force は要らない
  }, 300_000);

  test("表紙・箇条書き・引用・表・コードも、組んだ文書が doc.md と同じになる", async () => {
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const [, built] = await cli("new", FOLDER_ID!, `${day}_試し_Lakebase の検討_kumu-docs`, join(work, "basic.md"));
    const did = JSON.parse(built).documentId;
    made.push(did);
    const [, text] = await cli("check", did, join(work, "basic.md"));
    expect(text).toContain("== 要修正（doc.md と組んだ文書の差。- が doc.md、+ が組んだ文書）: 0 ==");
  }, 300_000);
});
