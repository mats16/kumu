import { createHash, randomUUID } from "node:crypto";
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { KumuError } from "@kumu/core/errors";
import { kumuHome, writeFileAtomic } from "@kumu/core/home";
import { decodeUtf8, recipes } from "./recipes.ts";

const text = z.string().trim().min(1), uuid = z.uuid().toLowerCase(), hash = z.string().regex(/^[a-f0-9]{64}$/);
const verbatim = z.string().regex(/\S/);
const recipe = z.string().regex(/^(user|project)\/.+/);
const count = z.int().nonnegative();
const check = z.strictObject({
  recipe, revision: hash.optional(), question: text,
  use: z.enum(["missed", "selected", "applied", "ineligible"]),
  reviewer: z.enum(["self", "independent", "user", "none"]),
  pages: z.array(z.strictObject({ scope: text, result: z.enum(["clean", "corrected", "open", "unchecked"]) })).nullable(),
  evidence: verbatim,
});
const metrics = z.strictObject({ pages: count, reviewRounds: count, durationSeconds: count, tokens: count, costUsd: z.number().nonnegative() }).partial();
const observation = z.strictObject({
  runId: uuid, material: text, audience: text, checks: z.array(check),
  metrics: metrics.optional(),
});
const note = z.strictObject({ runId: uuid, source: z.enum(["user", "independent", "self"]), correction: verbatim });
const proposal = z.strictObject({
  recipe, revision: hash, sources: z.array(uuid).min(1), intent: text,
  before: z.string().min(1), after: z.string(), rationale: text, counterexample: text, test: text,
});
const decision = z.strictObject({ id: uuid, digest: hash, decision: z.enum(["apply", "reject", "defer"]), reason: text });
const empty = z.strictObject({});
export const feedbackInputs = { record: observation, note, list: empty, stats: empty, propose: proposal, decide: decision };
type Action = keyof typeof feedbackInputs;
const stamp = { version: z.literal(1), created: z.iso.datetime() };
const saved = observation.extend(stamp), savedNote = note.extend({ ...stamp, id: uuid });
const savedProposal = proposal.extend({ ...stamp, id: uuid, status: z.enum(["pending", "deferred", "applied", "rejected"]),
  supersedes: z.array(uuid).optional(), reason: text.optional(), decided: z.iso.datetime().optional() });
type Proposal = z.infer<typeof savedProposal>;

function parse<T>(schema: z.ZodType<T>, value: unknown, where: string) {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const issue = r.error.issues[0]!;
  throw new KumuError(`${where} ${issue.path.join(".")}: ${issue.message}`);
}

function validate(row: z.infer<typeof observation>) {
  const seen = new Set<string>();
  for (const c of row.checks) {
    const key = JSON.stringify([c.recipe, c.question, c.reviewer]);
    if (seen.has(key)) throw new KumuError("Combine repeated checks for one recipe, question and reviewer.");
    seen.add(key);
    if (["applied", "selected"].includes(c.use) && !c.revision) throw new KumuError("Include the selected recipe revision from recipes_read.");
    if (c.pages && (!c.pages.length || new Set(c.pages.map(p => p.scope)).size !== c.pages.length))
      throw new KumuError("Use unique planned scopes or null for unknown scope.");
    if (c.pages?.some(p => p.result !== "unchecked") && (c.use !== "applied" || c.reviewer === "none"))
      throw new KumuError("Only reviewed applications can have checked results.");
  }
  return row;
}

function summarize(rows: z.infer<typeof saved>[]) {
  const groups = new Map<string, ReturnType<typeof group>>();
  function group(key: object) {
    return { ...key, measurements: [] as z.infer<typeof metrics>[], eligible: 0, selected: 0, applied: 0, missed: 0, ineligible: 0, fullyChecked: 0,
      partial: 0, unknown: 0, corrected: 0, openRuns: [] as string[] };
  }
  for (const { runId, material, audience, checks, metrics } of rows) for (const c of checks) {
    const key = { recipe: c.recipe, revision: c.revision ?? null, material, audience, question: c.question, reviewer: c.reviewer };
    const id = JSON.stringify(key), g = groups.get(id) ?? group(key);
    groups.set(id, g);
    if (c.use === "ineligible") { g.ineligible++; continue; }
    g.eligible++;
    if (c.use === "missed") { g.missed++; continue; }
    g.selected++;
    if (c.use !== "applied") continue;
    g.applied++;
    if (c.pages?.some(p => p.result === "open")) g.openRuns.push(runId);
    if (!c.pages) g.unknown++;
    else if (c.pages.some(p => p.result === "unchecked")) g.partial++;
    else {
      g.fullyChecked++;
      if (metrics) g.measurements.push(metrics);
      if (c.pages.some(p => p.result !== "clean")) g.corrected++;
    }
  }
  return [...groups.values()].map(({ measurements, ...g }) => {
    const averages = Object.fromEntries(metrics.keyof().options.map(key => {
      const values = measurements.flatMap(m => m[key] === undefined ? [] : [m[key]]);
      return [key, { samples: values.length, mean: values.length ? values.reduce((a, b) => a + b) / values.length : null }];
    }));
    return { ...g, correctionRate: g.fullyChecked ? g.corrected / g.fullyChecked : null, averages };
  });
}

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function markdown({ rationale, ...meta }: Proposal) {
  return "---\n" + JSON.stringify(meta, null, 2) + "\n---\n\n" + rationale + "\n";
}
function readProposal(raw: string, path: string) {
  const end = raw.indexOf("\n---\n", 4);
  if (!raw.startsWith("---\n") || end < 0) throw new KumuError("Invalid proposal frontmatter: " + path);
  return parse(savedProposal, { ...JSON.parse(raw.slice(4, end)), rationale: raw.slice(end + 5) }, path);
}

// 同時作成でも既存の記録を置換せず、書きかけの内容も見せない。
function create(path: string, data: string) {
  const tmp = path + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
  try { linkSync(tmp, path); } finally { unlinkSync(tmp); }
}

function regular(path: string) {
  if (!lstatSync(path).isFile()) throw new KumuError("Expected a regular file: " + path);
  return decodeUtf8(readFileSync(path));
}

export function feedback(action: Action, input: unknown, project?: string, home = kumuHome()) {
  const dir = project ? join(project, ".kumu", "project-feedback") : join(home, "feedback");
  const writing = action !== "list" && action !== "stats";
  function directory(path: string) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new KumuError("Use a real directory: " + path);
    if (!stat && writing) mkdirSync(path, { recursive: true, mode: 0o700 });
    return !!stat || writing;
  }
  if (project) directory(join(project, ".kumu"));
  directory(dir);
  function files<T>(name: string, ext: string, read: (raw: string, path: string) => T, key: (item: T) => string, include?: (file: string, raw: string) => boolean) {
    const folder = join(dir, name);
    if (!directory(folder)) return [];
    return readdirSync(folder).filter(f => f.endsWith(ext)).sort().flatMap(f => {
      const path = join(folder, f);
      try {
        const raw = regular(path);
        if (include && !include(f, raw)) return [];
        const item = read(raw, path);
        if (key(item) + ext !== f) throw new KumuError("ID does not match filename.");
        return [item];
      } catch (e) { throw new KumuError(path + ": " + e); }
    });
  }
  const now = { version: 1 as const, created: new Date().toISOString() };
  if (action === "record" || action === "note") {
    const row = action === "record" ? validate(parse(observation, input, action)) : { ...parse(note, input, action), id: randomUUID() };
    const id = "id" in row ? row.id : row.runId;
    const folder = join(dir, action === "record" ? "observations" : "notes");
    directory(folder);
    const path = join(folder, id + ".json");
    create(path, JSON.stringify({ ...now, ...row }, null, 2) + "\n");
    return { id, path };
  }
  const rows = files("observations", ".json", (s, p) => {
    const row = parse(saved, JSON.parse(s), p);
    validate(row);
    return row;
  }, r => r.runId);
  if (action === "stats") return { runs: rows.length, groups: summarize(rows) };
  const notes = files("notes", ".json", (s, p) => parse(savedNote, JSON.parse(s), p), r => r.id);
  function proposals(target?: string) {
    // JSON の UUID は大文字や Unicode エスケープでも書ける。対象への参照を否定できない履歴は検証する。
    const all = files("proposals", ".md", (s, p) => ({ ...readProposal(s, p), digest: digest(s) }), r => r.id,
      (file, raw) => !target || file === target + ".md" || raw.toLowerCase().includes(target) || raw.includes("\\u"));
    // 新しい提案だけを保存し、古い提案の履歴と承認時のダイジェストを保つ。
    const replaced = new Set(all.flatMap(p => p.supersedes ?? []));
    return all.map(p => replaced.has(p.id) && (p.status === "pending" || p.status === "deferred")
      ? { ...p, status: "superseded" as const } : p);
  }
  if (action === "list") return { observations: rows, notes, proposals: proposals() };
  const sources = new Set([...rows.map(r => r.runId), ...notes.map(n => n.id)]);
  function edit(p: Proposal) {
    if (p.sources.some(s => !sources.has(s))) throw new KumuError("Use observation or note IDs from this feedback scope.");
    if (!p.recipe.startsWith(project ? "project/" : "user/")) throw new KumuError("Use a recipe in the same feedback scope.");
    const item = recipes("snapshot", p.recipe, project, home);
    if (!("raw" in item) || item.revision !== p.revision) throw new KumuError("Recipe changed. Review the current revision and propose again.");
    const at = item.body.indexOf(p.before);
    if (!p.before.trim() || at < 0 || item.body.lastIndexOf(p.before) !== at || p.before === p.after)
      throw new KumuError("Replace one unique, nonempty passage in the recipe body with different text.");
    const { raw } = item;
    const start = raw.length - item.body.length + at;
    return { path: item.path, raw, next: raw.slice(0, start) + p.after + raw.slice(start + p.before.length) };
  }
  const folder = join(dir, "proposals");
  directory(folder);
  const lock = join(folder, ".deciding");
  closeSync(openSync(lock, "wx", 0o600));
  try {
    if (action === "propose") {
      const p: Proposal = { ...parse(proposal, input, action), ...now, id: randomUUID(), status: "pending" };
      edit(p);
      for (const old of proposals()) if (old.recipe === p.recipe && (old.intent === p.intent || (old.before === p.before && old.after === p.after))) {
        if (old.status === "superseded") continue;
        const open = old.status === "pending" || old.status === "deferred";
        if (open && old.revision !== p.revision) {
          (p.supersedes ??= []).push(old.id);
          continue;
        }
        if (open || p.sources.every(s => old.sources.includes(s)))
          throw new KumuError("Review existing proposal " + old.id + " before proposing again. Closed proposals need new evidence.");
      }
      const data = markdown(p);
      create(join(folder, p.id + ".md"), data);
      return { ...p, digest: digest(data) };
    }
    const d = parse(decision, input, action);
    const path = join(folder, d.id + ".md");
    const current = proposals(d.id).find(p => p.id === d.id);
    if (!current) throw new KumuError("Unknown proposal. Use an ID from feedback list.");
    if (current.status === "superseded") throw new KumuError("Proposal was superseded. Review the replacement and its digest.");
    const { digest: reviewed, ...p } = current;
    if (reviewed !== d.digest) throw new KumuError("Proposal changed. Review the latest diff and digest.");
    if (p.status === "applied" || p.status === "rejected") throw new KumuError("Proposal is already closed.");
    if (d.decision === "apply") {
      const change = edit(p);
      writeFileAtomic(change.path, change.next, () => {
        if (regular(change.path) !== change.raw) throw new KumuError("Recipe changed. Review again.");
      });
    }
    p.status = d.decision === "apply" ? "applied" : d.decision === "reject" ? "rejected" : "deferred";
    const data = markdown({ ...p, reason: d.reason, decided: now.created });
    writeFileAtomic(path, data);
    return { id: p.id, status: p.status, digest: digest(data) };
  } finally { unlinkSync(lock); }
}
