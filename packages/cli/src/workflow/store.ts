import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { kumuHome } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { current, type Dispatch, type Run } from "./graph.ts";
import { strip } from "./definition.ts";

type Event =
  | { kind: "dispatch"; step: string; content: Pick<Dispatch, "dispatchId" | "name" | "task"> & { attempt: number } }
  | { kind: "dispatch_result"; step: string; content: { dispatchId: string; attempt: number; name: string; status: "done" | "failed"; text: string } }
  | { kind: "plan"; step: null; content: Run["graph"] & { source: "workflow"; version: 1 } }
  | { kind: "status"; step: string; content: { status: "started" | "done" | "needs_input" | "failed"; text: string | null } }
  | { kind: "note"; step: string | null; content: { body: string }; action?: "answer" | "retry" | "release" | "cancel" };
type Entry = Event & { id: string; position: number; created_at: number };

const storePath = () => join(kumuHome(), "state", "workflow-journal.sqlite");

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
    if (readOnly) return fn(db);
    db.exec(`
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, root TEXT, revision INTEGER, data TEXT);
      CREATE TABLE IF NOT EXISTS journal(
        run_id TEXT NOT NULL REFERENCES runs(id), position INTEGER NOT NULL, id TEXT UNIQUE NOT NULL,
        created_at INTEGER NOT NULL, kind TEXT NOT NULL, step TEXT, content TEXT NOT NULL, action TEXT,
        PRIMARY KEY(run_id, position)
      );
    `);
    db.exec("BEGIN IMMEDIATE");
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (e) {
    if (e instanceof KumuError) throw e;
    throw new KumuError(`Cannot access workflow storage at ${file}: ${(e as Error).message}. Check permissions and retry.`);
  } finally { db?.close(); }
}

function get(db: DatabaseSync, id: string): Run {
  const row = db.prepare("SELECT data FROM runs WHERE id=?").get(id);
  if (!row) throw new KumuError(`Unknown run ${id}. Use workflow_list in the working directory.`);
  return JSON.parse(String(row.data));
}

export function readRun(id: string) {
  if (!existsSync(storePath())) throw new KumuError("No saved workflows. Start a workflow first.");
  return database(true, db => get(db, id));
}

function append(db: DatabaseSync, runId: string, event: Event) {
  const id = event.kind === "dispatch" ? event.content.dispatchId : randomUUID().replaceAll("-", "");
  const { kind, step, content } = event;
  if (kind === "note") {
    content.body = strip(content.body);
    if (!content.body || Buffer.from(content.body).toString() !== content.body || Buffer.byteLength(content.body) > 4096)
      throw new KumuError("Provide a nonempty Markdown body of at most 4096 UTF-8 bytes.");
  }
  const row = db.prepare(`
    INSERT INTO journal(run_id, position, id, created_at, kind, step, content, action)
    VALUES (?, (SELECT coalesce(max(position), -1) + 1 FROM journal WHERE run_id=?), ?, unixepoch(), ?, ?, ?, ?)
    RETURNING position
  `).get(runId, runId, id, kind, step, JSON.stringify(content), event.kind === "note" ? event.action ?? null : null);
  return { id, position: Number(row!.position) };
}

export function saveRun(run: Run) {
  return database(false, db => {
    const { changes } = db.prepare("INSERT INTO runs VALUES (?, ?, 0, ?) ON CONFLICT(id) DO NOTHING")
      .run(run.runId, run.root, JSON.stringify(run));
    const saved = changes ? run : get(db, run.runId);
    if (changes) append(db, run.runId, { kind: "plan", step: null, content: { ...run.graph, source: "workflow", version: 1 } });
    else if (saved.workflow !== run.workflow || saved.root !== run.root || JSON.stringify(saved.graph) !== JSON.stringify(run.graph))
      throw new KumuError(`Conflicting workflow request. Inspect run ${run.runId} with workflow_status. Use a fresh runId for different work.`);
    return { ...current(saved), reused: !changes };
  });
}

export function updateRun(id: string, change: (run: Run) => Event) {
  return database(false, db => {
    // 状態の検証、履歴の追記、現在値の更新を一緒に確定する。
    const run = get(db, id);
    if (run.cancelled) throw stale();
    const event = change(run);
    const receipt = append(db, id, event);
    run.revision++;
    run.updatedAt = new Date().toISOString();
    if (event.step) {
      const state = run.states[event.step]!;
      state.updatedAt = run.updatedAt;
      if (event.kind === "status" && event.content.status === "started") state.startedAt = run.updatedAt;
    }
    db.prepare("UPDATE runs SET revision=?, data=? WHERE id=?").run(run.revision, JSON.stringify(run), id);
    return { run, receipt };
  });
}

function checkStep(run: Run, step?: string) {
  if (step !== undefined && !Object.hasOwn(run.states, step))
    throw new KumuError("Unknown step. Choose a step ID from workflow_status.");
}

export function writeNote(runId: string, body: string, step?: string) {
  return database(false, db => {
    const run = get(db, runId);
    checkStep(run, step);
    const content = { body };
    const receipt = append(db, runId, { kind: "note", step: step ?? null, content });
    const state = step && run.states[step];
    if (state && state.status === "started") {
      // 作業メモは引き継ぎ用。担当権や回答に使うリビジョンは変えない。
      state.updatedAt = new Date().toISOString();
      state.lastNote = { at: state.updatedAt, body: content.body };
      db.prepare("UPDATE runs SET data=? WHERE id=?").run(JSON.stringify(run), runId);
    }
    return receipt;
  });
}

// 履歴パネルのページ境界をまたぐ委任も、登録時点から結果の報告または中断までを計る。
export function dispatchTimes(runId: string) {
  return database(true, db => {
    const times: Record<string, { start: number; end?: number }> = {};
    const results = new Map<string, number>(), stopped = new Map<string, number>();
    for (const row of db.prepare(`
      SELECT step, kind, created_at, json_extract(content, '$.dispatchId') AS job
      FROM journal WHERE run_id=? AND (kind IN ('dispatch','dispatch_result') OR action='release'
        OR (kind='status' AND json_extract(content, '$.status')='failed')) ORDER BY position DESC
    `).all(runId)) {
      const at = Number(row.created_at) * 1000, step = String(row.step), id = String(row.job);
      if (row.kind === "dispatch_result") results.set(id, at);
      else if (row.kind === "dispatch") times[id] = { start: at, end: results.get(id) ?? stopped.get(step) };
      else stopped.set(step, at);
    }
    return times;
  });
}

type Query = { kind?: Event["kind"]; step?: string; cursor?: number; limit?: number };
export function readJournal(runId: string, { kind, step, cursor, limit = 50 }: Query = {}) {
  return database(true, db => {
    checkStep(get(db, runId), step);
    const rows = db.prepare(`
      SELECT id, position, created_at, kind, step, content, action FROM journal
      WHERE run_id=? AND position<? AND (? IS NULL OR kind=?) AND (? IS NULL OR step=?)
      ORDER BY position DESC LIMIT ?
    `).all(runId, cursor ?? Number.MAX_SAFE_INTEGER, kind ?? null, kind ?? null, step ?? null, step ?? null, limit + 1);
    const has_more = rows.length > limit;
    if (has_more) rows.pop();
    const entries = rows.reverse().map(({ action, content, ...row }) =>
      ({ ...row, ...(action ? { action } : {}), content: JSON.parse(String(content)) }) as Entry);
    return { entries, page: { has_more, next_cursor: has_more ? entries[0]!.position : null } };
  });
}

export const stale = () => new KumuError("Stale workflow revision or attempt. Read workflow_status and check the step before retrying.");

export function runsUnder(dir: string) {
  const root = realpathSync.native(dir);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (!existsSync(storePath())) return [];
  return database(true, db => db.prepare("SELECT data FROM runs WHERE root=? OR instr(root, ?)=1")
    .all(root, prefix).map((row): Run => JSON.parse(String(row.data))).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
}

export function listRuns(dir: string) {
  return runsUnder(dir).map(current).map(({ runId, root, name, ready, attention, status, revision, updatedAt }) =>
    ({ runId, root, name, ready, attention, status, revision, updatedAt }));
}
