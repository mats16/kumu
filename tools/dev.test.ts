import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { listen } from "../packages/cli/src/live/server/listen.ts";
import { pickInPage } from "../packages/cli/src/live/server/pick.ts";
import { servePreview } from "../packages/cli/src/live/server/preview.ts";
import { devAssets } from "./dev.ts";

test("開発時の版の確認は毎回完了し、CSS と JS の取得の間の更新も検出する", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-dev-"));
  const file = join(dir, "style.css");
  writeFileSync(file, "body{}");
  const web = await devAssets(dir, async () => ["", await Bun.file(file).text()]);
  const server = await listen("0", web);
  try {
    pickInPage(server, () => [], dir, false, async () => {});
    const source = join(dir, "deck.json");
    writeFileSync(source, "{}");
    await servePreview({ server, file: source, kind: "slides", announce: () => {},
      build: async () => { throw new Error("Incomplete draft"); } });
    const get = (path: string) => fetch(new URL(path, server.url));
    const revision = async () => (await get("/assets/revision")).text();
    const initial = await revision();
    expect(await Promise.all(Array.from({ length: 7 }, revision))).toEqual(Array(7).fill(initial));
    const boot = async (path = "/") => (await (await get(path)).text()).match(/id="kumu-boot">([^<]+)/)![1]!;
    const paths = ["/", "/workflows", "/slides", "/slides/workflows"];
    const before = await Promise.all(paths.map(boot));
    for (const data of before) expect(JSON.parse(data).devRevision).toBe(initial);
    expect(await (await get("/assets/live.css")).text()).toBe("body{}");
    writeFileSync(file, "body{color:red}");
    for (let i = 0; i < 100 && web.revision === initial; i++) await Bun.sleep(20);
    const script = await (await get("/assets/live.js")).text();
    const check = (textContent: string) => runInNewContext(script, {
      document: { getElementById: () => ({ textContent }) }, fetch: get,
      location: { reload: () => "reload" }, setTimeout: () => {},
    });
    for (const data of before) expect(await check(data)).toBe("reload");
    expect(await (await get("/assets/live.css")).text()).toBe("body{color:red}");
    for (const path of paths) expect(await check(await boot(path))).toBeUndefined();
  } finally {
    await server.close();
    web.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
