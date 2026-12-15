import { closeSync, existsSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { kumuHome } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { current, type Run } from "./graph.ts";

const storePath = () => join(kumuHome(), "state", "workflow-dag.sqlite");

function database<T>(readOnly: boolean, fn: (db: DatabaseSync) => T) {
  const file = storePath();
  let db: DatabaseSync | undefined;
  try {
    if (!readOnly) {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      closeSync(openSync(file, "a", 0o600));
    }
    db = new DatabaseSync(file, { readOnly });
    db.exec("PRAGMA busy_timeout=3000");
    if (!readOnly) db.exec("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, root TEXT, revision INTEGER, data TEXT); CREATE TABLE IF NOT EXISTS definitions(id TEXT PRIMARY KEY, data TEXT)");
    return fn(db);
  } catch (e) {
    if (e instanceof KumuError) throw e;
    throw new KumuError(`Cannot access workflow storage at ${file}: ${(e as Error).message}. Check permissions and retry.`);
  } finally { db?.close(); }
}

function get(db: DatabaseSync, id: string): Run {
  const row = db.prepare("SELECT data FROM runs WHERE id=?").get(id);
  if (!row) throw new KumuError(`Unknown run ${id}. Use kumu workflow list in the material folder.`);
  return JSON.parse(String(row.data));
}

export function readRun(id: string) {
  if (!existsSync(storePath())) throw new KumuError("No saved workflows. Start a workflow first.");
  return database(true, db => get(db, id));
}

export type Definition = Pick<Run, "root" | "graph">;
export function trust(id: string, definition: Definition) {
  database(false, db => db.prepare("INSERT OR IGNORE INTO definitions VALUES (?, ?)").run(id, JSON.stringify(definition)));
}

export function trusted(id: string): Definition {
  const row = database(false, db => db.prepare("SELECT data FROM definitions WHERE id=?").get(id));
  if (!row) throw new KumuError("Unknown definition. Register a reviewed workflow with kumu workflow trust first.");
  return JSON.parse(String(row.data));
}

export function saveRun(run: Run) {
  database(false, db => db.prepare("INSERT INTO runs VALUES (?, ?, 0, ?)").run(run.runId, run.root, JSON.stringify(run)));
  return current(run);
}

export function updateRun(id: string, change: (run: Run) => void) {
  return database(false, db => {
    // 別の工程の完了と競合しても、最新の状態に対して担当権を照合する。
    db.exec("BEGIN IMMEDIATE");
    const run = get(db, id);
    change(run);
    db.prepare("UPDATE runs SET revision=?, data=? WHERE id=?").run(run.revision, JSON.stringify(run), id);
    db.exec("COMMIT");
    return current(run);
  });
}

export const stale = () => new KumuError("Stale workflow revision or claim. Read workflow status and check the step before retrying.");

export function runsUnder(dir: string) {
  const root = realpathSync.native(dir);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (!existsSync(storePath())) return [];
  return database(true, db => db.prepare("SELECT data FROM runs WHERE root=? OR instr(root, ?)=1")
    .all(root, prefix).map((row): Run => JSON.parse(String(row.data))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
}

export function listRuns(dir: string) {
  return runsUnder(dir).map(current).map(({ runId, root, name, ready, status, revision, updatedAt }) =>
    ({ runId, root, name, ready, status, revision, updatedAt }));
}
