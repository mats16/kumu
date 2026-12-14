// kumu live をファイルなしで呼んだとき、指定したフォルダ以下の kumu の JSON から開くものをブラウザーで選ばせる。
import { lstatSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { createCatalog, type Material } from "../../search/catalog.ts";
import { createLocalApp, errorStatus, sendShell } from "./app.ts";
import { openInOs, type LocalServer } from "./listen.ts";

type NewInput = { file: string; title: string } & (
  | { kind: "slides"; create: { cover: string } }
  | { kind: "canvas"; create: Record<string, never> }
  | { kind: "docs"; create: { body: string } }
);
export type LiveCandidate = ((Material & { create?: never }) | NewInput) & { snippet?: string; page?: number; incompatible?: string[] };
/** 選択画面が最初に読む JSON（#kumu-boot） */
export type PickData = { pick: { dir: string; query: string; root: string; folders: string[]; platform: string; candidates: (LiveCandidate & { id: string })[] } };

/** dir の slides/v1 の deck・canvas/v1・docs/v1 を名前順に返す。 */
export function liveInputs(dir: string, query = "", catalog = createCatalog()): LiveCandidate[] {
  const root = realpathSync.native(dir);
  if (!query) return catalog.listFolder(root).map((m) => ({ ...m, file: basename(m.file) }));
  const { listMaterials, matches } = catalog.searchMaterials(root, query);
  const first = new Map<string, { snippet: string; page?: number }>();
  for (const hit of matches) {
    for (const { file, page } of hit.uses) {
      const current = first.get(file);
      if (!current || (page !== undefined && (current.page === undefined || page < current.page))) {
        first.set(file, { snippet: hit.snippet, page });
      }
    }
  }
  const term = query.normalize("NFKC").toLowerCase();
  return listMaterials((file) => first.has(file) || basename(file).normalize("NFKC").toLowerCase().includes(term))
    .map((m) => ({ ...m, file: relative(root, m.file), ...first.get(m.file) }));
}

export function newInputs(dir: string): NewInput[] {
  const unused = (stem: string, ext = ".json") => {
    let file = stem + ext;
    for (let i = 2; lstatSync(join(dir, file), { throwIfNoEntry: false }); i++) file = `${stem}-${i}${ext}`;
    return file;
  };
  return [
    { create: { cover: unused("01-cover") }, kind: "slides", file: unused("deck"), title: "" },
    { create: {}, kind: "canvas", file: unused("canvas"), title: "" },
    { create: { body: unused("body", ".md") }, kind: "docs", file: unused("doc"), title: "" },
  ];
}

function createInput(dir: string, candidate: NewInput, en: boolean): void {
  const { file } = candidate;
  const write = (path: string, data: object | string) => writeFileSync(join(dir, path),
    typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
  function pair(path: string, content: object | string, manifest: object) {
    write(path, content);
    try { write(file, manifest); }
    catch (e) { unlinkSync(join(dir, path)); throw e; }
  }
  try {
    if (candidate.kind === "canvas") {
      write(file, { apiVersion: "canvas/v1", kind: "canvas", name: en ? "New canvas" : "新しい Canvas", layout: "mindmap", nodes: [{ id: "root", type: "card", title: en ? "First idea" : "最初のアイデア" }], edges: [] });
    } else if (candidate.kind === "docs") {
      const { body } = candidate.create;
      const name = en ? "New document" : "新しい文書";
      pair(body, name + "\n", { apiVersion: "docs/v1", kind: "document", name, body: [body] });
    } else {
      const { cover } = candidate.create;
      const name = en ? "New presentation" : "新しいプレゼンテーション";
      pair(cover, { apiVersion: "slides/v1", kind: "page", type: "cover", title: name },
        { apiVersion: "slides/v1", kind: "deck", name, pages: [cover] });
    }
  } catch (e) {
    throw new KumuError(en ? `Could not create ${file}. Check for duplicate filenames and folder write access.\n${(e as Error).message}` : `${file} を作成できません。ファイル名の重複とフォルダの書き込み権限を確認してください。\n${(e as Error).message}`);
  }
}

export function pickInPage(server: LocalServer, candidates: (dir: string, query: string) => LiveCandidate[], root: string, open: boolean, show: (candidate: LiveCandidate, file: string, pickerUrl: () => string) => Promise<void>): void {
  const app = createLocalApp(() => server.port, server.refreshBrand, server.web);
  const active = new Map<string, { file: string; pickerUrl: string }>();
  let opening = false;
  const folders = (dir: string) => readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules").map((entry) => entry.name).sort();
  function directory(path = "") {
    let dir = root;
    // 各階層で実際に表示する名前だけを受け付け、リンクや親への移動を防ぐ。
    for (const part of path ? path.split("/") : []) {
      if (!folders(dir).includes(part)) throw new KumuError("フォルダが見つかりません。トップから選び直してください。");
      dir = join(dir, part);
    }
    return dir;
  }
  const snapshot = (path: string, query = "", dir = directory(path)): PickData["pick"] => {
    return { dir: path, query, root: basename(root) || root, folders: folders(dir), platform: process.platform,
      candidates: candidates(dir, query).map((item) => ({ ...item, id: JSON.stringify([item.kind, join(path, item.file), item.create]) })) };
  };
  app.get("/search", (c) => c.json(snapshot(c.req.query("dir") ?? "", c.req.query("q")?.trim())));
  app.post("/reveal", (c) => { openInOs(directory(c.req.query("dir"))); return c.body(null, 204); });
  app.post("/pick", async (c) => {
    const path = c.req.query("dir") ?? "";
    const form = new URLSearchParams(await c.req.text()), key = form.get("id"), en = form.get("language") === "en";
    const query = form.get("q")?.trim(), dir = directory(path), pick = snapshot(path, query, dir);
    const chosen = pick.candidates.find((item) => item.id === key);
    if (!chosen || chosen.incompatible) return c.json({ error: en ? "This file is unavailable. Choose again from the updated list." : "このファイルは開けません。更新された一覧から選び直してください。", pick }, 400);
    if (opening) return c.json({ error: en ? "Another file is opening. Try again shortly." : "別のファイルを開いています。少し待ってから選び直してください。", pick }, 409);
    const file = join(dir, chosen.file);
    const destination = "/" + chosen.kind + (chosen.page ? `#p${chosen.page}` : "");
    const pickerUrl = path ? "/?dir=" + encodeURIComponent(path) : "/";
    const current = active.get(chosen.kind);
    if (!chosen.create && current?.file === file) {
      current.pickerUrl = pickerUrl;
      return c.json({ path: destination });
    }
    let created = false;
    opening = true;
    try {
      server.checkSwitch(chosen.kind);
      if (chosen.create) {
        createInput(dir, chosen, en);
        created = true;
      }
      const selection = { file, pickerUrl };
      await show(chosen, file, () => selection.pickerUrl);
      active.set(chosen.kind, selection);
      return c.json({ path: destination });
    } catch (e) {
      const reason = en && e instanceof Error && errorStatus(e) === 409 ? "Finish pending edits and feedback before switching files." : (e as Error).message;
      const error = !created ? reason : en ? `Created ${chosen.file} but could not open it.\n${reason}` : `${chosen.file} を作成しましたが、開けません。\n${reason}`;
      return c.json({ error, pick: snapshot(path, query) }, errorStatus(e) as 400);
    } finally { opening = false; }
  });
  app.get("/", (c) => {
    const path = c.req.query("dir") ?? "";
    let pick: PickData["pick"];
    try { pick = snapshot(path); }
    catch (e) {
      // プレビュー中にフォルダが消えても一覧に戻れるようにする。作成・表示の POST は転送しない。
      if (path && (e instanceof KumuError || ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? ""))) return c.redirect("/");
      throw e;
    }
    return sendShell(c, "kumu live", { pick, devRevision: server.web?.revision });
  });
  app.get("/:kind{slides|canvas|docs}", (c) => c.redirect("/"));
  server.use(app);
  console.error(`${server.url} (open or create a file)`);
  if (open) openInOs(server.url);
}
