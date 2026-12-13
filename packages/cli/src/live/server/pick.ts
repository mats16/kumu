// kumu live をファイルなしで呼んだとき、今のフォルダの kumu の JSON から開くものをブラウザーで選ばせる。
import { lstatSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { createLocalApp, errorStatus, sendShell } from "./app.ts";
import { openInOs, type LocalServer } from "./listen.ts";

export type LiveCandidate = { file: string; kind: "slides" | "canvas" | "docs"; title: string; detail: string; disabledReason?: string; create?: { cover?: string } };
/** 選択画面が最初に読む JSON（#kumu-boot） */
export type PickData = { pick: { dir: string; reveal: string; candidates: (LiveCandidate & { id: string })[] } };

/** dir の slides/v1 の deck・canvas/v1・docs/v1 を名前順に返す。 */
export function liveInputs(dir: string): LiveCandidate[] {
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().flatMap((file): LiveCandidate[] => {
    let j: Record<string, unknown>;
    try { j = JSON.parse(readFileSync(join(dir, file), "utf8")); } catch { return []; }
    if (!j || typeof j !== "object") return [];
    const text = (v: unknown) => (typeof v === "string" ? v : ""), count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    if (j.apiVersion === "slides/v1" && j.kind === "deck") return [{ file, kind: "slides", title: text(j.name), detail: `${count(j.pages)} ページ` }];
    if (j.apiVersion === "canvas/v1") return [{ file, kind: "canvas", title: text(j.name), detail: `${count(j.nodes)} ノード` }];
    if (j.apiVersion === "docs/v1") return [{ file, kind: "docs", title: text(j.title) || text(j.name), detail: text(j.subtitle) }];
    return [];
  });
}

export function newInputs(dir: string): LiveCandidate[] {
  const unused = (stem: string) => {
    let file = stem + ".json";
    for (let i = 2; lstatSync(join(dir, file), { throwIfNoEntry: false }); i++) file = `${stem}-${i}.json`;
    return file;
  };
  const cover = unused("01-cover");
  return [
    { create: { cover }, kind: "slides", file: unused("deck"), title: "スライドを作成", detail: cover },
    { create: {}, kind: "canvas", file: unused("canvas"), title: "Canvas を作成", detail: "" },
  ];
}

function createInput(dir: string, candidate: LiveCandidate): void {
  const write = (file: string, json: object) => writeFileSync(join(dir, file), JSON.stringify(json, null, 2) + "\n", { flag: "wx" });
  const { file } = candidate, cover = candidate.create?.cover;
  try {
    if (!cover) {
      write(file, { apiVersion: "canvas/v1", kind: "canvas", name: "新しい Canvas", layout: "mindmap", nodes: [{ id: "root", type: "card", title: "最初のアイデア" }], edges: [] });
    } else {
      const name = "新しいプレゼンテーション";
      write(cover, { apiVersion: "slides/v1", kind: "page", type: "cover", title: name });
      try { write(file, { apiVersion: "slides/v1", kind: "deck", name, pages: [cover] }); }
      catch (e) { unlinkSync(join(dir, cover)); throw e; }
    }
  } catch (e) {
    throw new KumuError(`${file} を作成できません。ファイル名の重複とフォルダの書き込み権限を確認してください。\n${(e as Error).message}`);
  }
}

export function pickInPage(server: LocalServer, candidates: () => LiveCandidate[], dir: string, open: boolean, show: (candidate: LiveCandidate) => Promise<void>): void {
  const reveal = process.platform === "darwin" ? "Finder で開く" : process.platform === "win32" ? "エクスプローラーで開く" : "フォルダを開く";
  const app = createLocalApp(() => server.port);
  const active = new Map<string, string>();
  let opening = false;
  // 別タブの作成で候補の順や空き名が変わっても、選んだ原稿以外を開かない。
  const id = (c: LiveCandidate) => JSON.stringify([c.kind, c.file, c.create]);
  const snapshot = (): PickData["pick"] => ({ dir, reveal, candidates: candidates().map((item) => ({ ...item, id: id(item) })) });
  app.post("/reveal", (c) => { openInOs(dir); return c.body(null, 204); });
  app.post("/pick", async (c) => {
    const key = new URLSearchParams(await c.req.text()).get("id");
    const chosen = candidates().find((item) => id(item) === key);
    if (!chosen || chosen.disabledReason) return c.json({ error: "このファイルは開けません。更新された一覧から選び直してください。", pick: snapshot() }, 400);
    if (opening) return c.json({ error: "別のファイルを開いています。少し待ってから選び直してください。", pick: snapshot() }, 409);
    if (!chosen.create && active.get(chosen.kind) === chosen.file) return c.json({ path: "/" + chosen.kind });
    let created = false;
    opening = true;
    try {
      server.checkSwitch(chosen.kind);
      if (chosen.create) {
        createInput(dir, chosen);
        created = true;
      }
      await show(chosen);
      active.set(chosen.kind, chosen.file);
      return c.json({ path: "/" + chosen.kind });
    } catch (e) {
      const reason = (e as Error).message;
      const error = created ? `${chosen.file} を作成しましたが、開けません。\n${reason}` : reason;
      return c.json({ error, pick: snapshot() }, errorStatus(e) as 400);
    } finally { opening = false; }
  });
  app.get("/", (c) => sendShell(c, "kumu live — 開くファイルを選ぶ", {
    pick: snapshot(),
  } satisfies PickData));
  app.get("/:kind{slides|canvas|docs}", (c) => c.redirect("/"));
  server.use(app);
  console.error(`${server.url} （ファイルを開く・新規作成）`);
  if (open) openInOs(server.url);
}
