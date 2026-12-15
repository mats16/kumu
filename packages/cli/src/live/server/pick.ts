// kumu live をファイルなしで呼んだとき、指定したフォルダ以下の kumu の JSON から開くものをブラウザーで選ばせる。
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { createInput, type NewInput } from "../../create-input.ts";
import { createCatalog, type Material } from "../../search/catalog.ts";
import { mountWorkflows } from "./workflows.ts";
import { createLocalApp, errorStatus, sendShell } from "./app.ts";
import { openInOs, type LocalServer } from "./listen.ts";

type NewCandidate = NewInput & { title: string };
export type LiveCandidate = ((Material & { create?: never }) | NewCandidate) & { snippet?: string; page?: number; incompatible?: string[] };
/** 選択画面が最初に読む JSON（#kumu-boot） */
export type PickData = { pick: { dir: string; query: string; root: string; folders: string[]; platform: string; candidates: (LiveCandidate & { id: string; href: string })[] } };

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

export function newInputs(dir: string): NewCandidate[] {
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

export function pickInPage(server: LocalServer, candidates: (dir: string, query: string) => LiveCandidate[], root: string, open: boolean, show: (candidate: LiveCandidate, file: string, pickerUrl: () => string, previewPath: string) => Promise<void>): void {
  const base = new URL(server.url).pathname;
  const app = createLocalApp(() => server.port, server.refreshBrand, server.web);
  mountWorkflows(app, server.web, directory);
  const active = new Map<string, { pickerUrl: string; ready: Promise<void> }>();
  function previewPath(item: LiveCandidate, file: string) {
    return item.kind + "/" + relative(root, file).split(sep).map(part => encodeURIComponent(part)).join("/");
  }
  async function display(item: LiveCandidate, file: string, path: string) {
    const key = previewPath(item, file);
    const pickerUrl = path ? base + "?dir=" + encodeURIComponent(path) : base;
    const current = active.get(key);
    if (current) {
      current.pickerUrl = pickerUrl;
      return current.ready;
    }
    // 同じ原稿を二つのタブで同時に開いても監視は一つだけにする。
    const selection = { pickerUrl, ready: Promise.resolve().then((): Promise<void> => show(item, file, () => selection.pickerUrl, key)) };
    active.set(key, selection);
    try { await selection.ready; }
    catch (e) { active.delete(key); throw e; }
  }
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
      candidates: candidates(dir, query).map((item) => ({ ...item, id: JSON.stringify([item.kind, join(path, item.file), item.create]),
        href: base + previewPath(item, join(dir, item.file)) + (item.page ? `#p${item.page}` : "") })) };
  };
  app.get("/search", (c) => c.json(snapshot(c.req.query("dir") ?? "", c.req.query("q")?.trim())));
  app.post("/reveal", (c) => { openInOs(directory(c.req.query("dir"))); return c.body(null, 204); });
  app.post("/pick", async (c) => {
    const path = c.req.query("dir") ?? "";
    const form = new URLSearchParams(await c.req.text()), key = form.get("id"), en = form.get("language") === "en";
    const query = form.get("q")?.trim(), dir = directory(path), pick = snapshot(path, query, dir);
    const chosen = pick.candidates.find((item) => item.id === key);
    if (!chosen || chosen.incompatible) return c.json({ error: en ? "This file is unavailable. Choose again from the updated list." : "このファイルは開けません。更新された一覧から選び直してください。", pick }, 400);
    const file = join(dir, chosen.file);
    let created = false;
    try {
      if (chosen.create) {
        server.checkSwitch(previewPath(chosen, file));
        createInput(dir, chosen, en);
        created = true;
      }
      await display(chosen, file, path);
      return c.json({ path: chosen.href });
    } catch (e) {
      const reason = en && e instanceof Error && errorStatus(e) === 409 ? "Finish pending edits and feedback before switching files." : (e as Error).message;
      const error = !created ? reason : en ? `Created ${chosen.file} but could not open it.\n${reason}` : `${chosen.file} を作成しましたが、開けません。\n${reason}`;
      return c.json({ error, pick: snapshot(path, query) }, errorStatus(e) as 400);
    }
  });
  app.get("/", (c) => {
    const path = c.req.query("dir") ?? "";
    let pick: PickData["pick"];
    try { pick = snapshot(path); }
    catch (e) {
      // プレビュー中にフォルダが消えても一覧に戻れるようにする。作成・表示の POST は転送しない。
      if (path && (e instanceof KumuError || ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? ""))) return c.redirect(base);
      throw e;
    }
    return sendShell(c, server.web, "kumu live", { pick });
  });
  app.get("/:kind{slides|canvas|docs}", (c) => c.redirect(base));
  // ブックマークからの初回表示も選択画面と同じ候補に限定し、新規作成は POST だけで行う。
  app.get("/:kind{slides|canvas|docs}/*", async c => {
    const url = new URL(c.req.url);
    const parts = url.pathname.split("/").slice(2);
    const workflows = parts.at(-1) === "workflows";
    if (workflows) parts.pop();
    let names: string[];
    try { names = parts.map(decodeURIComponent); } catch { return c.notFound(); }
    if (names.some(name => !name || name.includes("/") || name.includes("\\") || name.startsWith("."))) return c.notFound();
    const file = names.pop(), path = names.join("/");
    const dir = directory(path);
    const item = candidates(dir, "").find(item => !item.create && !item.incompatible && item.kind === c.req.param("kind") && item.file === file);
    if (!item) return c.notFound();
    const source = join(dir, item.file);
    const key = previewPath(item, source) + (workflows ? "/workflows" : "");
    if (url.pathname !== "/" + key) return c.redirect(base + key);
    await display(item, source, path);
    return sendShell(c, server.web, item.title || "kumu live", workflows ? { workflows } : undefined);
  });
  server.use(app);
  console.error(`${server.url} (open or create a file)`);
  if (open) openInOs(server.url);
}
