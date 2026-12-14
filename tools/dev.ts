// bun run dev だけ、配布用の生成ファイルを変更せずに Live の画面を差し替える。
import { watch } from "node:fs";
import { main } from "../packages/cli/src/cli.ts";
import { runCli } from "../packages/cli/src/runtime.ts";
import type { LiveWeb } from "../packages/cli/src/live/server/app.ts";
import { serializedRebuild } from "../packages/cli/src/rebuild.ts";
import { bundleLive } from "./gen_web.ts";

export async function devAssets(dir: string, build: typeof bundleLive): Promise<LiveWeb & { close(): void }> {
  let revision = crypto.randomUUID();
  let [js, css] = await build();
  const rebuild = serializedRebuild(async () => {
    try {
      const [nextJs, nextCss] = await build();
      if (nextJs === js && nextCss === css) return;
      js = nextJs;
      css = nextCss;
      revision = crypto.randomUUID();
    } catch (error) { console.error(error); }
  });
  let timer: ReturnType<typeof setTimeout>;
  const watcher = watch(dir, { recursive: true }, (_, file) => {
    if (file && (!/\.(tsx?|css|json)$/.test(file) || file.endsWith(".gen.ts") || file.includes("node_modules"))) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 100);
  });
  watcher.unref();
  return {
    get revision() { return revision; },
    get LIVE_JS() {
      // プレビューとチャットが SSE を使うので、開発用の常時接続でブラウザの接続枠を埋めない。
      return `(async function check(devRevision) {
        try {
          const response = await fetch("/assets/revision");
          if (response.ok && await response.text() !== devRevision) return location.reload();
        } catch {}
        setTimeout(check, 500, devRevision);
      })(JSON.parse(document.getElementById("kumu-boot").textContent).devRevision);\n${js}`;
    },
    get LIVE_CSS() { return css; },
    close() { clearTimeout(timer); watcher.close(); },
  };
}

if (import.meta.main) await runCli(async (args) => {
  const web = await devAssets("packages", bundleLive);
  await main(["live", "--root-dir", "./playground", ...args], undefined, { web });
});
