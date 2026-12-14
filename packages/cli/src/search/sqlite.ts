import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { dirname, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { KumuError } from "@kumu/core/errors";
import { codePoints } from "@kumu/core/py";
import type { Target } from "./discover.ts";
import type { Entry, Metadata } from "./extract.ts";
import type { SearchTerm } from "./query.ts";

export type Hit = { path: string; entry: Entry };

// 末尾の区切りまでを接頭辞にして BINARY 順の範囲を引く。LIKE の大小文字の同一視や %・_ の展開を避ける。
function pathRange(dir: string): [string, string] {
  const prefix = dir.endsWith(sep) ? dir : dir + sep;
  return [prefix, prefix.slice(0, -1) + String.fromCodePoint(sep.codePointAt(0)! + 1)];
}
const foldPath = (path: string) => path.normalize().toLowerCase();

// 親を同期せずに台帳や子フォルダを改名しても、同じ実体と確認できた旧表記は同じ範囲に含める。
function indexScope(db: DatabaseSync, { type, path }: Target) {
  const depth = path.split(sep).length, folded = foldPath(path);
  const roots = new Set([path]);
  const aliases = type === "ledger"
    ? db.prepare("SELECT path FROM files WHERE path_fold(path)=? AND path<>?").iterate(folded, path)
    : db.prepare("SELECT path FROM files WHERE path_fold(path)>=? AND path_fold(path)<? AND (path<? OR path>=?)")
        .iterate(...pathRange(folded), ...pathRange(path));
  for (const row of aliases) {
    const prior = type === "ledger" ? String(row.path) : String(row.path).split(sep, depth).join(sep);
    if (foldPath(prior) !== folded || roots.has(prior)) continue;
    try {
      const stat = lstatSync(prior);
      if ((type === "ledger" ? stat.isFile() : stat.isDirectory()) && realpathSync.native(prior) === path) roots.add(prior);
    } catch { /* 現在の起点と同じだと確認できない表記は対象外 */ }
  }
  if (type === "ledger") return { where: `path IN (${[...roots].map(() => "?").join(",")})`, bounds: [...roots] };
  const ranges = [...roots].map(pathRange);
  return { where: "(" + ranges.map(() => "(path>=? AND path<?)").join(" OR ") + ")", bounds: ranges.flat() };
}

const schema = `
  CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, stamp TEXT NOT NULL, meta TEXT NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS document_bodies(document TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
    path TEXT NOT NULL, PRIMARY KEY(path,document));
  CREATE INDEX IF NOT EXISTS by_document ON document_bodies(document);
  CREATE INDEX IF NOT EXISTS file_spellings ON files(path_fold(path));
  CREATE INDEX IF NOT EXISTS body_spellings ON document_bodies(path_fold(path));
  CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
    data TEXT NOT NULL, normalized TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS by_path ON entries(path);
  CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(original, forms, tokenize='trigram case_sensitive 1', content='', contentless_delete=1);
  CREATE TRIGGER IF NOT EXISTS forget AFTER DELETE ON entries BEGIN DELETE FROM terms WHERE rowid=old.id; END;
`;

// 3 文字以上は trigram で原文を部分一致検索。基本形は前後の空白を含めて語の境界を保つ。
function lookup(db: DatabaseSync, where: string, bounds: string[], terms: SearchTerm[]): Hit[] {
  if (!terms.length) return [];
  const args = [...bounds];
  const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
  const conditions = terms.map(({ word, forms }) => {
    const tests: string[] = [], match: string[] = [];
    if (codePoints(word).length < 3) { args.push(word); tests.push("instr(normalized, ?)>0"); }
    else match.push("original:" + quote(word));
    if (forms) match.push("forms:" + quote(forms));
    if (match.length) {
      args.push(match.join(" OR "));
      tests.push("id IN (SELECT rowid FROM terms WHERE terms MATCH ?)");
    }
    return "(" + tests.join(" OR ") + ")";
  });
  return db.prepare(`SELECT path,data FROM entries WHERE ${where} AND ${conditions.join(" AND ")} ORDER BY path,id`)
    .all(...args).map((row) => ({ path: String(row.path), entry: JSON.parse(String(row.data)) }));
}

export type Index = ReturnType<typeof scopedIndex>;
function scopedIndex(db: DatabaseSync, target: Target) {
  const { where, bounds } = indexScope(db, target);
  const forget = db.prepare("DELETE FROM files WHERE path=?");
  const add = db.prepare("INSERT INTO files VALUES(?,?,?,?)");
  const entry = db.prepare("INSERT INTO entries(path,data,normalized) VALUES(?,?,?)");
  const terms = db.prepare("INSERT INTO terms(rowid,original,forms) VALUES(?,?,?)");
  return {
    summary() {
      const row = db.prepare(`SELECT count(*) AS n,max(updated) AS last FROM files WHERE ${where}`).get(...bounds)!;
      return { files: Number(row.n), lastUpdated: row.last as string | null };
    },
    clear: () => Number(db.prepare(`DELETE FROM files WHERE ${where}`).run(...bounds).changes),
    previous() {
      return new Map(db.prepare(`SELECT path,stamp,meta FROM files WHERE ${where}`).all(...bounds)
        .map((r) => [String(r.path), { stamp: r.stamp, meta: String(r.meta) }]));
    },
    // 宣言時のパスはフォルダ名の表記も変わり得る。範囲は発見した本文との照合で絞る。
    bodyPaths: () => db.prepare("SELECT DISTINCT path FROM document_bodies WHERE path_fold(path)>=? AND path_fold(path)<? ORDER BY path")
      .all(...pathRange(foldPath(target.path))).map((r) => String(r.path)),
    remove: (path: string) => forget.run(path),
    insert(path: string, stamp: string, meta: Metadata, bodies: string[]) {
      add.run(path, stamp, JSON.stringify(meta), new Date().toISOString());
      if (bodies.length) {
        const body = db.prepare("INSERT OR IGNORE INTO document_bodies(document,path) VALUES(?,?)");
        for (const file of bodies) body.run(path, file);
      }
    },
    insertEntry(path: string, item: Entry, normalized: string, forms: string) {
      const { lastInsertRowid } = entry.run(path, JSON.stringify(item), normalized);
      terms.run(lastInsertRowid, normalized, forms);
    },
    lookup: (terms: SearchTerm[]) => lookup(db, where, bounds, terms),
  };
}

export function withIndex<T>(indexFile: string, target: Target, readOnly: boolean, operation: (index: Index) => T) {
  let db: DatabaseSync | undefined;
  try {
    if (!readOnly) {
      mkdirSync(dirname(indexFile), { recursive: true, mode: 0o700 });
      // 本文や台帳を保存するので、SQLite が既定の権限で作成する前に用意する。
      closeSync(openSync(indexFile, "a", 0o600));
    }
    db = new DatabaseSync(indexFile, { readOnly });
    db.function("path_fold", { deterministic: true }, (path) => foldPath(String(path)));
    db.exec("PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON");
    db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
    if (!readOnly) db.exec(schema);
    const result = operation(scopedIndex(db, target));
    db.exec("COMMIT");
    return result;
  } catch (e) {
    if (e instanceof KumuError) throw e;
    throw new KumuError(`Cannot access search index ${indexFile} (${(e as Error).message}). Check permissions and available space, then retry after other updates finish.`);
  } finally { db?.close(); }
}
