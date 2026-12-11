// kumu live をファイルなしで呼んだとき、今のフォルダの kumu の JSON から開くものをブラウザーで選ばせる。
// 選んだら、同じサーバーのアプリを本来の live に差し替える（ポートを開き直さない）。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { createLocalApp, sendShell } from "./app.ts";
import { openInOs, type LocalServer } from "./listen.ts";

export type LiveCandidate = { file: string; kind: "slides" | "canvas" | "docs"; title: string; detail: string; disabledReason?: string };
/** 選択画面が最初に読む JSON（#kumu-boot） */
export type PickData = { pick: { dir: string; reveal: string; error: string; candidates: (LiveCandidate & { openable: boolean })[] } };

export function canOpenLive(candidate: LiveCandidate): boolean {
  return candidate.kind !== "docs" && !candidate.disabledReason;
}

/** dir の slides/v1 の deck・canvas/v1・docs/v1 を名前順に返す。docs は一覧に見せるだけで、live では開けない。 */
export function liveInputs(dir: string): LiveCandidate[] {
  const found = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().flatMap((file): LiveCandidate[] => {
    let j: Record<string, unknown>;
    try { j = JSON.parse(readFileSync(join(dir, file), "utf8")); } catch { return []; }
    if (!j || typeof j !== "object") return [];
    const text = (v: unknown) => (typeof v === "string" ? v : ""), count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    if (j.apiVersion === "slides/v1" && j.kind === "deck") return [{ file, kind: "slides", title: text(j.name), detail: `${count(j.pages)} ページ` }];
    if (j.apiVersion === "canvas/v1") return [{ file, kind: "canvas", title: text(j.name), detail: `${count(j.nodes)} ノード` }];
    if (j.apiVersion === "docs/v1") return [{ file, kind: "docs", title: text(j.title) || text(j.name), detail: text(j.subtitle) }];
    return [];
  });
  if (!found.some((c) => c.kind !== "docs")) throw new KumuError(`${dir} に live で開けるもの（slides/v1 の kind: deck か canvas/v1 の JSON）がない。kumu live <deck.json|canvas.json> でファイルを渡す`);
  return found;
}

export function pickData(candidates: LiveCandidate[], dir: string, error = ""): PickData {
  const reveal = process.platform === "darwin" ? "Finder で開く" : process.platform === "win32" ? "エクスプローラーで開く" : "フォルダを開く";
  return { pick: { dir, reveal, error, candidates: candidates.map((c) => ({ ...c, openable: canOpenLive(c) })) } };
}

/** server のアプリを選択画面にし、選んだ候補を返す。選んだあとは、次のアプリを use するまで 503 で答える（画面はそれを待って読み直す）。 */
export function pickInPage(server: LocalServer, candidates: LiveCandidate[], dir: string, open: boolean, error = ""): Promise<LiveCandidate> {
  return new Promise((done) => {
    let picked = false;
    const app = createLocalApp(() => server.port);
    app.use(async (c, next) => { if (picked) return c.body(null, 503); await next(); });
    // 開くのはこのフォルダだけ。パスは画面から受け取らない。
    app.post("/reveal", (c) => { openInOs(dir); return c.body(null, 204); });
    app.post("/pick", async (c) => {
      const chosen = candidates[Number(new URLSearchParams(await c.req.text()).get("i") ?? "x")];
      if (!chosen || !canOpenLive(chosen)) return c.json({ error: "開けない候補" }, 400);
      picked = true;
      done(chosen);
      return c.body(null, 204);
    });
    app.get("/", (c) => sendShell(c, "kumu live — 開くファイルを選ぶ", pickData(candidates, dir, error)));
    server.use(app);
    const openable = candidates.filter(canOpenLive);
    console.error(`${server.url} （live で開けるものが ${openable.length} つある。ページで選ぶ: ${openable.map((c) => c.file).join("・")}。kumu live <ファイル> で直接開くこともできる）`);
    if (open) openInOs(server.url);
  });
}
