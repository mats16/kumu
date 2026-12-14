import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalApp } from "../packages/cli/src/live/server/app.ts";
import { devAssets } from "./dev.ts";

test("開発時の版の確認は毎回完了し、CSS だけの変更でも版が変わる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-dev-"));
  const file = join(dir, "style.css");
  writeFileSync(file, "body{}");
  const web = await devAssets(dir, async () => ["", await Bun.file(file).text()]);
  try {
    const app = createLocalApp(() => 1234, () => {}, web);
    const get = (path: string) => app.request("/assets/" + path, { headers: { host: "localhost:1234" } });
    const revision = async () => (await get("revision")).text();
    const initial = await revision();
    expect(await (await get("live.js")).text()).toContain(initial);
    expect(await Promise.all(Array.from({ length: 7 }, revision))).toEqual(Array(7).fill(initial));
    writeFileSync(file, "body{color:red}");
    for (let i = 0; i < 100 && web.revision === initial; i++) await Bun.sleep(20);
    expect(await revision()).not.toBe(initial);
    expect(await (await get("live.css")).text()).toBe("body{color:red}");
    expect(await (await get("live.js")).text()).toContain(await revision());
  } finally {
    web.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
