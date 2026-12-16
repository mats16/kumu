import { documentSource, frontmatter } from "@kumu/docs-core/frontmatter";
// Google の実環境での確認。KUMU_TEST_DRIVE_FOLDER_ID にテスト専用の Drive のフォルダの ID を渡したときだけ動く（公開 CI は渡さないので、認証も Google への書き込みも要らない）。
// 組んだ文書は、終わりにゴミ箱に移す。動かし方: KUMU_TEST_DRIVE_FOLDER_ID=<フォルダの ID> bun test packages/docs-google/test/live.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRIVE, GoogleClient, trash } from "@kumu/google";
import { main } from "@kumu/cli/docs";

const FOLDER_ID = process.env.KUMU_TEST_DRIVE_FOLDER_ID;
const SAMPLES = join(import.meta.dir, "..", "..", "..", "fixtures", "docs", "samples");
const work = mkdtempSync(join(tmpdir(), "kumu-docs-live-"));
cpSync(SAMPLES, work, { recursive: true });
for (const name of ["basic", "themed"]) {
  const file = join(work, `${name}.md`), { data: meta, body } = frontmatter(readFileSync(file, "utf8"), file);
  meta.theme ??= "standard";
  meta.description = "文書の見本";
  writeFileSync(file, documentSource(meta, body.replace(/図: [^\n]*\n```mermaid\n[\s\S]*?```\n|```mermaid\n[\s\S]*?```\n/g, "")
    .replace(/\]\((https:\/\/example\.com\/[abc]\.(png|svg)[^)]*|img\.png)\)/g, "](gcp/bigquery.png)")));
}
const opts = ["--copyright", "© Example", "--logo", "gcp/bigquery.png", "--assets", join(SAMPLES, "..", "..", "assets"), "--theme-file", join(SAMPLES, "themes", "letter.json")];
const made: string[] = [];
const client = new GoogleClient();

/** kumu-docs を同じプロセスで動かし、終了コードと標準出力を返す。 */
async function cli(...args: string[]): Promise<[number, string]> {
  const out: string[] = [], w = process.stdout.write;
  process.stdout.write = ((s: string) => (out.push(s), true)) as typeof w;
  try {
    return [await main([...args, ...opts, ...(args[0] === "check" ? ["--out", join(work, "out")] : [])], client), out.join("")];
  } finally {
    process.stdout.write = w;
  }
}

afterAll(async () => {
  for (const id of made) await trash(id, client);
  rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!FOLDER_ID)("Google Docs", () => {
  test("new で組み、check で themed.md と同じになり、直していなければ apply が止まらない", async () => {
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const [, built] = await cli("new", FOLDER_ID!, `${day}_試し_米国向け_kumu-docs`, join(work, "themed.md"));
    const did = JSON.parse(built).documentId;
    made.push(did);
    const f = await client.request("GET", `${DRIVE}/files/${did}?fields=appProperties,properties,description&supportsAllDrives=true`);
    expect(f.description).toBe("文書の見本");
    expect(f.properties).toMatchObject({ kumu_api_version: "docs/v1", kumu_revision: f.appProperties.kumu_doc_body });
    const [code, text] = await cli("check", did, join(work, "themed.md"));
    expect(text).toContain("== 要修正（doc.md と組んだ文書の差。- が doc.md、+ が組んだ文書）: 0 ==");
    expect(code).toBe(0);
    expect(frontmatter(readFileSync(join(work, "themed.md"), "utf8"), "themed.md").data.remote).toEqual({ google: { fileId: did } }); // apply はここから読む
    expect((await cli("apply", join(work, "themed.md")))[0]).toBe(0); // 画面での修正もコメントもないので --force は要らない
  }, 300_000);

  test("表紙・箇条書き・引用・表・コードも、組んだ文書が themed.md と同じになる", async () => {
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const [, built] = await cli("new", FOLDER_ID!, `${day}_試し_Lakebase の検討_kumu-docs`, join(work, "basic.md"));
    const did = JSON.parse(built).documentId;
    made.push(did);
    const [, text] = await cli("check", did, join(work, "basic.md"));
    expect(text).toContain("== 要修正（doc.md と組んだ文書の差。- が doc.md、+ が組んだ文書）: 0 ==");
  }, 300_000);
});
