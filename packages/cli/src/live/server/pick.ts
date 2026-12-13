// kumu live をファイルなしで呼んだとき、今のフォルダの kumu の JSON から開くものをブラウザーで選ばせる。
import { lstatSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { createLocalApp, errorStatus, sendShell } from "./app.ts";
import { openInOs, type LocalServer } from "./listen.ts";

export type LiveCandidate = { file: string; kind: "slides" | "canvas" | "docs"; title: string; detail: string | number; incompatible?: string[]; create?: { cover?: string } };
/** 選択画面が最初に読む JSON（#kumu-boot） */
export type PickData = { pick: { dir: string; platform: string; candidates: (LiveCandidate & { id: string })[] } };

/** dir の slides/v1 の deck・canvas/v1・docs/v1 を名前順に返す。 */
export function liveInputs(dir: string): LiveCandidate[] {
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().flatMap((file): LiveCandidate[] => {
    let j: Record<string, unknown>;
    try { j = JSON.parse(readFileSync(join(dir, file), "utf8")); } catch { return []; }
    if (!j || typeof j !== "object") return [];
    const text = (v: unknown) => (typeof v === "string" ? v : ""), count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    if (j.apiVersion === "slides/v1" && j.kind === "deck") return [{ file, kind: "slides", title: text(j.name), detail: count(j.pages) }];
    if (j.apiVersion === "canvas/v1") return [{ file, kind: "canvas", title: text(j.name), detail: count(j.nodes) }];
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
    { create: { cover }, kind: "slides", file: unused("deck"), title: "", detail: cover },
    { create: {}, kind: "canvas", file: unused("canvas"), title: "", detail: "" },
  ];
}

function createInput(dir: string, candidate: LiveCandidate, en: boolean): void {
  const write = (file: string, json: object) => writeFileSync(join(dir, file), JSON.stringify(json, null, 2) + "\n", { flag: "wx" });
  const { file } = candidate, cover = candidate.create?.cover;
  try {
    if (!cover) {
      write(file, { apiVersion: "canvas/v1", kind: "canvas", name: en ? "New canvas" : "新しい Canvas", layout: "mindmap", nodes: [{ id: "root", type: "card", title: en ? "First idea" : "最初のアイデア" }], edges: [] });
    } else {
      const name = en ? "New presentation" : "新しいプレゼンテーション";
      write(cover, { apiVersion: "slides/v1", kind: "page", type: "cover", title: name });
      try { write(file, { apiVersion: "slides/v1", kind: "deck", name, pages: [cover] }); }
      catch (e) { unlinkSync(join(dir, cover)); throw e; }
    }
  } catch (e) {
    throw new KumuError(en ? `Could not create ${file}. Check for duplicate filenames and folder write access.\n${(e as Error).message}` : `${file} を作成できません。ファイル名の重複とフォルダの書き込み権限を確認してください。\n${(e as Error).message}`);
  }
}

export function pickInPage(server: LocalServer, candidates: () => LiveCandidate[], dir: string, open: boolean, show: (candidate: LiveCandidate) => Promise<void>): void {
  const app = createLocalApp(() => server.port);
  const active = new Map<string, string>();
  let opening = false;
  // 別タブの作成で候補の順や空き名が変わっても、選んだ原稿以外を開かない。
  const id = (c: LiveCandidate) => JSON.stringify([c.kind, c.file, c.create]);
  const snapshot = (): PickData["pick"] => ({ dir, platform: process.platform, candidates: candidates().map((item) => ({ ...item, id: id(item) })) });
  app.post("/reveal", (c) => { openInOs(dir); return c.body(null, 204); });
  app.post("/pick", async (c) => {
    const form = new URLSearchParams(await c.req.text()), key = form.get("id"), en = form.get("language") === "en";
    const chosen = candidates().find((item) => id(item) === key);
    if (!chosen || chosen.incompatible) return c.json({ error: en ? "This file is unavailable. Choose again from the updated list." : "このファイルは開けません。更新された一覧から選び直してください。", pick: snapshot() }, 400);
    if (opening) return c.json({ error: en ? "Another file is opening. Try again shortly." : "別のファイルを開いています。少し待ってから選び直してください。", pick: snapshot() }, 409);
    if (!chosen.create && active.get(chosen.kind) === chosen.file) return c.json({ path: "/" + chosen.kind });
    let created = false;
    opening = true;
    try {
      server.checkSwitch(chosen.kind);
      if (chosen.create) {
        createInput(dir, chosen, en);
        created = true;
      }
      await show(chosen);
      active.set(chosen.kind, chosen.file);
      return c.json({ path: "/" + chosen.kind });
    } catch (e) {
      const reason = en && e instanceof Error && errorStatus(e) === 409 ? "Finish pending edits and feedback before switching files." : (e as Error).message;
      const error = !created ? reason : en ? `Created ${chosen.file} but could not open it.\n${reason}` : `${chosen.file} を作成しましたが、開けません。\n${reason}`;
      return c.json({ error, pick: snapshot() }, errorStatus(e) as 400);
    } finally { opening = false; }
  });
  app.get("/", (c) => sendShell(c, "kumu live", {
    pick: snapshot(),
  } satisfies PickData));
  app.get("/:kind{slides|canvas|docs}", (c) => c.redirect("/"));
  server.use(app);
  console.error(`${server.url} （ファイルを開く・新規作成）`);
  if (open) openInOs(server.url);
}
