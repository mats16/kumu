// kumu live の対話サーバ側ハンドラ。
// ローカル通信ガード（Host/Origin/Content-Type）・要素検査・バリアント評価・エージェント提案セッション・安全書き戻し・Undo を提供する。
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { writeFileAtomic } from "@kumu/core/home";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { prepareDeck } from "@kumu/slides-google/engine";
import { svgToPng, type FontFile } from "@kumu/slides-render/raster";
import { annotateSvg, parseAnnotations, type Feedback } from "./live-feedback.ts";
import { LIVE_JS } from "./live-client.gen.ts";
import type { ServeLiveContext, ServeLiveHook } from "./serve.ts";
import {
  applyVariantPatch, ConflictError, evaluateVariants, ForbiddenError,
  inspectTarget, parseCandidates, resolveTargetSpec, sha256, type EvaluatedSet, type TargetInspection, type VariantCandidate,
} from "./variants.ts";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_UNDO = 20;

type SelectionState = {
  file: string;
  target: string;
  pointer: string;
  page: number;
  prompt: string;
  element: unknown;
  updatedAt: string;
};

type UndoEntry = {
  id: string;
  file: string;
  pointer: string;
  previousText: string;
  appliedHash: string;
};

type ProposalRecord = {
  id: string;
  status: "pending" | "accepted" | "discarded";
  acceptedVariantId?: string;
  evaluated: EvaluatedSet;
  fonts: FontFile[];
  waiters: Set<() => void>;
};

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.startsWith("application/json")) throw Object.assign(new KumuError("Content-Type は application/json を指定する"), { httpStatus: 415 });
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw Object.assign(new KumuError("リクエスト本文が大きすぎる（上限 2MB）"), { httpStatus: 413 });
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  let parsed: unknown;
  try { parsed = text ? JSON.parse(text) : {}; }
  catch { throw new KumuError("JSON 本文が読めない"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new KumuError("JSON 本文はオブジェクトで送る");
  return parsed as Record<string, unknown>;
}

/** DNS Rebinding と別タブからの CSRF を防ぐローカル通信ガード。 */
export function checkLocalGuard(req: IncomingMessage, port: number): void {
  const host = String(req.headers.host ?? "").toLowerCase();
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!allowedHosts.has(host)) throw new ForbiddenError(`許可されない Host ヘッダ: ${host}`);
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
      if (!allowedOrigins.has(origin.toLowerCase())) throw new ForbiddenError(`許可されない Origin ヘッダ: ${origin}`);
    }
  }
}

type FeedbackStatus = "queued" | "received" | "completed";

/** ブラウザーの指示を Agent が受け取るまで保つ。slides と canvas の live が共有し、live-poll は id と image だけを前提にする。 */
export function createFeedbackQueue<T extends { id: string; status: FeedbackStatus }>(summary: (item: T) => unknown) {
  const items = new Map<string, T>();
  const waiters = new Set<() => void>();
  return {
    summaries: () => [...items.values()].map(summary),
    newId: () => randomBytes(6).toString("hex"),
    checkRoom(): void {
      if ([...items.values()].filter((f) => f.status !== "completed").length >= 20) throw new KumuError("未処理の指示が 20 件ある。Agent が処理してから送り直す");
    },
    add(entry: T, ctx: ServeLiveContext): unknown {
      items.set(entry.id, entry);
      for (const [key, value] of items) if (value.status === "completed") items.delete(key);
      for (const wake of waiters) wake();
      ctx.broadcast("feedback", summary(entry));
      return summary(entry);
    },
    /** GET /api/live/feedback（wait=1 で最大 50 秒待つ）と /api/live/feedback/<id> の参照・状態更新を受ける。 */
    async handle(path: string, method: string, url: URL, req: IncomingMessage, res: ServerResponse, ctx: ServeLiveContext): Promise<boolean> {
      if (path === "/api/live/feedback" && method === "GET") {
        const next = () => [...items.values()].find((f) => f.status !== "completed");
        if (!next() && url.searchParams.get("wait") === "1") {
          await new Promise<void>((done) => {
            const finish = () => { clearTimeout(timer); waiters.delete(finish); res.off("close", finish); done(); };
            const timer = setTimeout(finish, 50_000);
            waiters.add(finish);
            res.once("close", finish);
          });
        }
        if (!res.destroyed) sendJson(res, 200, { feedback: next() ?? null });
        return true;
      }
      const match = /^\/api\/live\/feedback\/([a-f0-9]{12})$/.exec(path);
      if (!match) return false;
      const entry = items.get(match[1]!);
      if (!entry) { sendJson(res, 404, { error: "指示が見つからない。受信した id を確かめる" }); return true; }
      if (method === "GET") { sendJson(res, 200, summary(entry)); return true; }
      if (method !== "POST") return false;
      const body = await readJsonBody(req);
      if (body.status !== "received" && body.status !== "completed") throw new KumuError("status は received か completed にする");
      if (entry.status !== "completed") entry.status = body.status;
      ctx.broadcast("feedback", summary(entry));
      sendJson(res, 200, summary(entry));
      return true;
    },
  };
}

/** Live API の失敗を HTTP の状態コードに分ける。 */
export function liveErrorStatus(e: unknown): number {
  return e instanceof ForbiddenError ? 403
    : e instanceof ConflictError ? 409
      : typeof (e as { httpStatus?: unknown }).httpStatus === "number" ? (e as { httpStatus: number }).httpStatus
        : e instanceof KumuError ? 400
          : 500;
}

export function createSlidesLive(options: {
  deckFile: string;
  loadOpts: LoadOptions;
  fontsDir?: string;
  today?: string;
}): ServeLiveHook {
  const deckFile = resolve(options.deckFile);
  let buildError = "";
  let selection: SelectionState | null = null;
  let activeProposalId: string | undefined;
  const proposals = new Map<string, ProposalRecord>();
  const undoStack: UndoEntry[] = [];
  const feedback = createFeedbackQueue<Feedback>((item) => ({ id: item.id, status: item.status, target: item.target }));

  const makeProposal = async (target: TargetInspection, candidates?: VariantCandidate[], title?: string): Promise<ProposalRecord> => {
    let fonts: FontFile[] = [];
    const evaluated = await evaluateVariants(deckFile, target, candidates, {
      loadOpts: options.loadOpts, fontsDir: options.fontsDir, today: options.today, title, embedFonts: false,
      retainFonts: (evaluatedFonts) => { fonts = evaluatedFonts; },
    });
    const id = randomBytes(6).toString("hex");
    const rec: ProposalRecord = { id, status: "pending", evaluated, fonts, waiters: new Set() };
    proposals.set(id, rec);
    activeProposalId = id;
    return rec;
  };

  const settleProposal = (rec: ProposalRecord, status: "accepted" | "discarded", variantId?: string): void => {
    rec.status = status;
    if (variantId) rec.acceptedVariantId = variantId;
    if (activeProposalId === rec.id) activeProposalId = undefined;
    for (const wake of rec.waiters) wake();
    rec.waiters.clear();
  };

  const proposalSummary = (rec: ProposalRecord) => ({
    id: rec.id,
    status: rec.status,
    ...(rec.acceptedVariantId ? { acceptedVariantId: rec.acceptedVariantId } : {}),
    file: rec.evaluated.file,
    target: rec.evaluated.target,
    pointer: rec.evaluated.pointer,
    page: rec.evaluated.page,
    baseHash: rec.evaluated.baseHash,
    original: { errors: rec.evaluated.original.errors, warnings: rec.evaluated.original.warnings },
    variants: rec.evaluated.variants.map((v) => ({
      id: v.id, label: v.label, description: v.description,
      errors: v.errors, warnings: v.warnings, deltaErrors: v.deltaErrors ?? 0, deltaWarnings: v.deltaWarnings ?? 0,
    })),
    rejected: rec.evaluated.rejected ?? [],
  });

  return {
    scriptUrl: "/live.js",
    onBuild(err) { buildError = err; },
    async handle(req: IncomingMessage, res: ServerResponse, ctx: ServeLiveContext): Promise<boolean> {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${ctx.port}`);
      const path = url.pathname;
      const method = (req.method ?? "GET").toUpperCase();

      if (path === "/live.js" && method === "GET") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
        res.end(LIVE_JS);
        return true;
      }
      if (!path.startsWith("/api/live/")) return false;

      try {
        checkLocalGuard(req, ctx.port);

        if (path === "/api/live/state" && method === "GET") {
          const topUndo = undoStack.at(-1);
          sendJson(res, 200, {
            deckFile,
            selection,
            proposalId: activeProposalId,
            canUndo: Boolean(topUndo),
            ...(topUndo ? { undoId: topUndo.id, undoFile: topUndo.file } : {}),
            error: buildError || undefined,
            feedback: feedback.summaries(),
          });
          return true;
        }

        if (path === "/api/live/inspect" && method === "GET") {
          const file = url.searchParams.get("file") ?? "";
          const pointer = url.searchParams.get("pointer") ?? "";
          const page = url.searchParams.get("page") ? Number(url.searchParams.get("page")) : undefined;
          const prepared = prepareDeck(deckFile, { ...options.loadOpts, logWarnings: false });
          const resolved = file ? { file, pointer, page } : resolveTargetSpec(deckFile, url.searchParams.get("target") ?? undefined, prepared);
          sendJson(res, 200, inspectTarget(deckFile, resolved.file, resolved.pointer, prepared, resolved.page));
          return true;
        }

        if (path === "/api/live/variants" && method === "POST") {
          const body = await readJsonBody(req);
          const prepared = prepareDeck(deckFile, { ...options.loadOpts, logWarnings: false });
          const spec = typeof body.file === "string"
            ? { file: body.file, pointer: typeof body.pointer === "string" ? body.pointer : "", page: typeof body.page === "number" ? body.page : undefined }
            : resolveTargetSpec(deckFile, typeof body.target === "string" ? body.target : undefined, prepared);
          const target = inspectTarget(deckFile, spec.file, spec.pointer, prepared, spec.page);
          const rec = await makeProposal(target);
          sendJson(res, 200, { ...rec.evaluated, proposalId: rec.id });
          return true;
        }

        if (await feedback.handle(path, method, url, req, res, ctx)) return true;
        if (path === "/api/live/feedback" && method === "POST") {
          const body = await readJsonBody(req);
          if (typeof body.prompt !== "string" || body.prompt.length > 8000) throw new KumuError("指示は 8000 文字までの文字列で送る");
          const annotations = parseAnnotations(body);
          if (!body.prompt.trim() && !annotations.comments.length && !annotations.strokes.length) throw new KumuError("指示・コメント・手書きのいずれかを加える");
          feedback.checkRoom();
          const proposal = typeof body.proposalId === "string" ? proposals.get(body.proposalId) : undefined;
          if (!proposal) throw new KumuError("比較対象が見つからない。要素を選び直す");
          const evaluated = proposal.evaluated;
          const item = [evaluated.original, ...evaluated.variants].find((v) => v.id === body.variantId);
          if (!item) throw new KumuError("指示対象の案が見つからない。表示中の案を選び直す");
          if (sha256(readFileSync(evaluated.file, "utf8")) !== evaluated.baseHash) throw new ConflictError("原稿が変更された。要素を選び直して指示を送る");
          const image = Buffer.from(await svgToPng(annotateSvg(item.svg, annotations), proposal.fonts)).toString("base64");
          const entry: Feedback = {
            id: feedback.newId(), kind: "slides", status: "queued", file: evaluated.file, pointer: evaluated.pointer, page: evaluated.page,
            target: evaluated.target, baseHash: evaluated.baseHash, prompt: body.prompt,
            variantId: item.id, variantLabel: item.label, original: evaluated.original.value, value: item.value,
            createdAt: new Date().toISOString(), image, ...annotations,
          };
          sendJson(res, 200, feedback.add(entry, ctx));
          return true;
        }
        if (path === "/api/live/selection") {
          if (method === "GET") {
            sendJson(res, 200, { selection });
            return true;
          }
          if (method === "DELETE") {
            selection = null;
            ctx.broadcast("selection", { selection: null });
            sendJson(res, 200, { ok: true });
            return true;
          }
          if (method === "POST") {
            const body = await readJsonBody(req);
            const prepared = prepareDeck(deckFile, { ...options.loadOpts, logWarnings: false });
            const spec = typeof body.file === "string"
              ? { file: body.file, pointer: typeof body.pointer === "string" ? body.pointer : "", page: typeof body.page === "number" ? body.page : undefined }
              : resolveTargetSpec(deckFile, typeof body.target === "string" ? body.target : undefined, prepared);
            const info = inspectTarget(deckFile, spec.file, spec.pointer, prepared, spec.page);
            selection = {
              file: info.file,
              target: info.target,
              pointer: info.pointer,
              page: info.page,
              prompt: typeof body.prompt === "string" ? body.prompt : "",
              element: info.element,
              updatedAt: new Date().toISOString(),
            };
            ctx.broadcast("selection", { selection });
            sendJson(res, 200, { selection });
            return true;
          }
        }

        if (path === "/api/live/proposals" && method === "POST") {
          const body = await readJsonBody(req);
          const prepared = prepareDeck(deckFile, { ...options.loadOpts, logWarnings: false });
          const spec = typeof body.target === "string"
            ? resolveTargetSpec(deckFile, body.target, prepared)
            : typeof body.file === "string"
              ? resolveTargetSpec(deckFile, body.pointer ? `${body.file}#${String(body.pointer)}` : body.file, prepared)
              : selection
                ? { file: selection.file, pointer: selection.pointer, page: selection.page }
                : resolveTargetSpec(deckFile, undefined, prepared);
          const page = typeof body.page === "number" ? body.page : spec.page;
          const target = inspectTarget(deckFile, spec.file, spec.pointer, prepared, page);
          const candidates = parseCandidates(JSON.stringify(body.variants ?? []), "variants");
          const rec = await makeProposal(target, candidates, typeof body.title === "string" ? body.title : undefined);
          ctx.broadcast("proposal", { id: rec.id });
          sendJson(res, 200, { ...proposalSummary(rec), url: `http://127.0.0.1:${ctx.port}/#p${rec.evaluated.page}` });
          return true;
        }

        const propMatch = /^\/api\/live\/proposals\/([a-zA-Z0-9_-]+)$/.exec(path);
        if (propMatch) {
          const rec = proposals.get(propMatch[1]!);
          if (!rec) { sendJson(res, 404, { error: `提案 ${propMatch[1]} が見つからない` }); return true; }
          if (method === "DELETE") {
            if (rec.status === "pending") settleProposal(rec, "discarded");
            sendJson(res, 200, proposalSummary(rec));
            return true;
          }
          if (method === "GET") {
            if (url.searchParams.get("wait") === "1" && rec.status === "pending") {
              const rawTimeout = Number(url.searchParams.get("timeout") ?? 60_000);
              const timeout = Number.isFinite(rawTimeout) ? Math.max(100, Math.min(300_000, rawTimeout)) : 60_000;
              await new Promise<void>((done) => {
                const timer = setTimeout(() => { rec.waiters.delete(wake); done(); }, timeout);
                const wake = () => { clearTimeout(timer); done(); };
                rec.waiters.add(wake);
                req.once("close", () => { clearTimeout(timer); rec.waiters.delete(wake); done(); });
              });
            }
            if (url.searchParams.get("detail") === "1") {
              sendJson(res, 200, { ...rec.evaluated, proposalId: rec.id, status: rec.status });
            } else {
              sendJson(res, 200, proposalSummary(rec));
            }
            return true;
          }
        }

        if (path === "/api/live/apply" && method === "POST") {
          const body = await readJsonBody(req);
          if (typeof body.file !== "string" || typeof body.pointer !== "string" || typeof body.baseHash !== "string" || !Object.hasOwn(body, "value")) {
            throw new KumuError("file・pointer・baseHash・value が必要");
          }
          const applied = applyVariantPatch(deckFile, {
            file: body.file, pointer: body.pointer, value: body.value, baseHash: body.baseHash,
          }, options.loadOpts);
          const undoId = randomBytes(6).toString("hex");
          undoStack.push({ id: undoId, file: applied.file, pointer: applied.pointer, previousText: applied.previousText, appliedHash: applied.newHash });
          if (undoStack.length > MAX_UNDO) undoStack.shift();
          if (typeof body.proposalId === "string") {
            const rec = proposals.get(body.proposalId);
            if (rec && rec.status === "pending") settleProposal(rec, "accepted", typeof body.variantId === "string" ? body.variantId : undefined);
          }
          ctx.broadcast("applied", { file: applied.file, pointer: applied.pointer, undoId });
          await ctx.rebuild();
          sendJson(res, 200, { ok: true, file: applied.file, pointer: applied.pointer, undoId, newHash: applied.newHash });
          return true;
        }

        if (path === "/api/live/undo" && method === "POST") {
          const body = await readJsonBody(req);
          const idx = typeof body.undoId === "string"
            ? undoStack.findIndex((u) => u.id === body.undoId)
            : undoStack.length - 1;
          if (idx < 0) throw new KumuError("元に戻せる変更がない");
          const entry = undoStack[idx]!;
          const curHash = sha256(readFileSync(entry.file, "utf8"));
          if (curHash !== entry.appliedHash) {
            throw new ConflictError(`${entry.file}: 反映後に外部で変更されたため元に戻せない`);
          }
          writeFileAtomic(entry.file, entry.previousText);
          undoStack.splice(idx, 1);
          await ctx.rebuild();
          sendJson(res, 200, { ok: true, file: entry.file, pointer: entry.pointer });
          return true;
        }

        sendJson(res, 404, { error: `未知の Live API: ${method} ${path}` });
        return true;
      } catch (e) {
        sendJson(res, liveErrorStatus(e), { error: (e as Error).message });
        return true;
      }
    },
  };
}
