// スライドの live の API：要素の点検・選択・案（組み込みの変換と Agent の提案）・反映・元に戻す・指示。
// 選択と開いている案はサーバーが持ち、変わるたびに state で全部のタブへ送る。
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { KumuError } from "@kumu/core/errors";
import { writeFileAtomic } from "@kumu/core/home";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { prepareDeck } from "@kumu/slides-google/prepare-deck";
import { svgToPng, type FontFile } from "@kumu/render/raster";
import { annotateSvg, parseAnnotations, type Feedback } from "../../live-feedback.ts";
import { applyVariantPatch, inspectTarget, resolveTargetSpec, type TargetInspection } from "../../variants/target.ts";
import { ConflictError, sha256 } from "../../source-file.ts";
import { evaluateVariants, parseCandidates, type EvaluatedSet, type VariantCandidate } from "../../variants/evaluate.ts";
import { jsonBody } from "./app.ts";
import { createFeedbackQueue } from "./feedback.ts";
import type { PreviewContext } from "./preview.ts";

const MAX_UNDO = 20;

type ProposalRecord = {
  id: string;
  status: "pending" | "accepted" | "discarded";
  acceptedVariantId?: string;
  /** Agent が案を渡した提案。画面は案 1 から見せる */
  byAgent: boolean;
  evaluated: EvaluatedSet;
  fonts: FontFile[];
  waiters: Set<() => void>;
};

export type Selection = TargetInspection & { prompt: string; updatedAt: string };
/** 画面が描くのに要る、開いている案の中身（書体は画面が Google Fonts から読むので送らない） */
export type ProposalView = Omit<EvaluatedSet, "fonts"> & { id: string; byAgent: boolean };
export type SlidesState = {
  selection: Selection | null;
  proposal: ProposalView | null;
  /** 選んだ要素の案を組んでいる間 true */
  building: boolean;
  /** 案を組めなかった理由（次の選択で消える） */
  buildError: string;
  undo: { id: string; file: string } | null;
  feedback: { id: string; status: Feedback["status"]; target: string }[];
};

type UndoEntry = { id: string; file: string; pointer: string; previousText: string; appliedHash: string };

const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** feedback が false なら、Agent への指示（/api/slides/feedback と live-poll の /api/feedback/*）を受け付けない */
export function slidesLive(options: { deckFile: string; loadOpts: LoadOptions; fontsDir?: string; today?: string; feedback: boolean }) {
  const deckFile = resolve(options.deckFile);
  let selection: Selection | null = null, active: ProposalRecord | null = null, building = false, buildError = "";
  // 選択・案の作成・選択の解除の順番。遅く終わった古い案が、新しい選択を上書きしない
  let ticket = 0;
  const proposals = new Map<string, ProposalRecord>();
  const undoStack: UndoEntry[] = [];
  let ctx: PreviewContext | undefined;
  const changed = (): void => ctx?.sendState();
  const feedback = createFeedbackQueue<Feedback, SlidesState["feedback"][number]>((item) => ({ id: item.id, status: item.status, target: item.target }), changed);
  const prepared = () => prepareDeck(deckFile, { ...options.loadOpts, logWarnings: false });
  const stale = (file: string, hash: string) => { try { return sha256(readFileSync(file, "utf8")) !== hash; } catch { return true; } };
  // ページ本文が同じでも、並べ替え・除去・base の差し替えで画面との対応は変わる
  const pageOrder = (): string | null => {
    try {
      const p = prepared();
      return JSON.stringify(p.scene.pages.map((page) => [p.meta.pageFiles[page.id], p.meta.pageBases[page.id]]));
    } catch { return null; }
  };
  let editorPages: string | null = null;

  const settle = (rec: ProposalRecord, status: "accepted" | "discarded", variantId?: string): void => {
    if (rec.status !== "pending") return;
    rec.status = status;
    if (variantId) rec.acceptedVariantId = variantId;
    if (active === rec) active = null;
    for (const wake of rec.waiters) wake();
    rec.waiters.clear();
  };
  const summary = (rec: ProposalRecord) => ({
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
  /** 本文の file・pointer・page か target（"p01.json#/body/0"）から要素を引く。どちらもなければ今の選択 */
  const targetOf = (body: Record<string, unknown>, fallback: Selection | null): TargetInspection => {
    const p = prepared(), file = text(body.file), page = typeof body.page === "number" ? body.page : undefined;
    const spec = text(body.target) !== undefined ? resolveTargetSpec(deckFile, text(body.target), p)
      : file !== undefined ? resolveTargetSpec(deckFile, body.pointer ? `${file}#${String(body.pointer)}` : file, p)
        : fallback ? { file: fallback.file, pointer: fallback.pointer, page: fallback.page }
          : resolveTargetSpec(deckFile, undefined, p);
    return inspectTarget(deckFile, spec.file, spec.pointer, p, page ?? spec.page);
  };
  /** 指したのがグラフの棒などのデータの行なら、いちばん近い要素（type を持つオブジェクト）に上げる */
  const snap = (info: TargetInspection): TargetInspection => {
    if (!info.editable) return info;
    const set = new Set(info.elements);
    let p = info.pointer;
    while (p && !set.has(p)) p = p.slice(0, p.lastIndexOf("/"));
    return p === info.pointer ? info : inspectTarget(deckFile, info.file, p, prepared(), info.page);
  };
  const select = (info: TargetInspection, prompt = ""): void => {
    if (active) settle(active, "discarded");
    selection = { ...info, prompt, updatedAt: new Date().toISOString() };
    editorPages = pageOrder();
    buildError = "";
  };
  const makeProposal = async (target: TargetInspection, candidates: VariantCandidate[] | undefined, title?: string): Promise<ProposalRecord> => {
    const mine = ++ticket;
    const pages = editorPages = pageOrder();
    building = true;
    changed();
    try {
      let fonts: FontFile[] = [];
      const evaluated = await evaluateVariants(deckFile, target, candidates, {
        loadOpts: options.loadOpts, fontsDir: options.fontsDir, today: options.today, title, embedFonts: false,
        retainFonts: (f) => { fonts = f; },
      });
      const rec: ProposalRecord = { id: randomBytes(6).toString("hex"), status: "pending", byAgent: candidates !== undefined, evaluated, fonts, waiters: new Set() };
      proposals.set(rec.id, rec);
      // 選択のない Agent 提案でも、生成中に保存された古い原稿の案を公開しない
      if (mine !== ticket || stale(evaluated.file, evaluated.baseHash) || pages === null || pages !== pageOrder()) rec.status = "discarded";
      else {
        if (active) settle(active, "discarded");
        active = rec;
        if (selection?.file !== target.file || selection.pointer !== target.pointer) selection = { ...target, prompt: "", updatedAt: new Date().toISOString() };
      }
      return rec;
    } catch (e) {
      if (mine === ticket) buildError = (e as Error).message;
      throw e;
    } finally {
      if (mine === ticket) building = false;
      changed();
    }
  };
  const view = (rec: ProposalRecord): ProposalView => {
    const { fonts: _, ...evaluated } = rec.evaluated;
    return { ...evaluated, id: rec.id, byAgent: rec.byAgent };
  };
  const state = (): SlidesState => {
    const top = undoStack.at(-1);
    return {
      selection, proposal: active ? view(active) : null, building, buildError,
      undo: top ? { id: top.id, file: top.file } : null,
      feedback: feedback.summaries(),
    };
  };
  /** 原稿が変わったら、そのファイルを指す選択と案を外す（指した場所がずれているかもしれない）。関係のないファイルの保存では外さない */
  const onBuild = (): void => {
    const pages = editorPages === null ? null : pageOrder();
    if (editorPages !== null && pages !== null && editorPages !== pages) {
      if (active) settle(active, "discarded");
      selection = null;
      editorPages = null;
      ticket++;
      building = false;
      changed();
      return;
    }
    let cleared = false;
    if (active && stale(active.evaluated.file, active.evaluated.baseHash)) { settle(active, "discarded"); cleared = true; }
    if (selection && stale(selection.file, selection.baseHash)) { selection = null; ticket++; building = false; cleared = true; }
    if (cleared) changed();
  };

  const routes = (app: Hono, c: PreviewContext): void => {
    ctx = c;
    if (options.feedback) app.route("/api/feedback", feedback.routes);
    app.route("/api/slides", api);
  };
  const api = new Hono()
    .get("/inspect", (c) => {
      const q = c.req.query(), p = prepared();
      const page = q.page ? Number(q.page) : undefined;
      const spec = q.file ? { file: q.file, pointer: q.pointer ?? "", page } : resolveTargetSpec(deckFile, q.target, p);
      return c.json(inspectTarget(deckFile, spec.file, spec.pointer, p, spec.page));
    })
    .get("/selection", (c) => c.json({ selection }))
    .put("/selection", jsonBody, (c) => {
      const body = c.req.valid("json");
      ticket++;
      building = false;
      select(snap(targetOf(body, null)), text(body.prompt) ?? "");
      changed();
      return c.json({ selection: selection! });
    })
    .delete("/selection", (c) => {
      ticket++;
      if (active) settle(active, "discarded");
      selection = null;
      editorPages = null;
      building = false;
      buildError = "";
      changed();
      return c.json({ ok: true });
    })
    // variants を省くと組み込みの変換で案を作る（画面で要素を選んだとき）
    .post("/proposals", jsonBody, async (c) => {
      const body = c.req.valid("json");
      onBuild();
      const target = targetOf(body, selection);
      const candidates = body.variants === undefined ? undefined : parseCandidates(JSON.stringify(body.variants), "variants");
      const rec = await makeProposal(target, candidates, text(body.title));
      return c.json({ ...summary(rec), url: `http://127.0.0.1:${ctx!.port}/#p${rec.evaluated.page}` });
    })
    .get("/proposals/:id", async (c) => {
      const rec = proposals.get(c.req.param("id"));
      if (!rec) return c.json({ error: `提案 ${c.req.param("id")} が見つからない` }, 404);
      if (c.req.query("wait") === "1" && rec.status === "pending") {
        const raw = Number(c.req.query("timeout") ?? 60_000), timeout = Number.isFinite(raw) ? Math.max(100, Math.min(300_000, raw)) : 60_000;
        const signal = c.req.raw.signal;
        await new Promise<void>((done) => {
          const finish = () => { clearTimeout(timer); rec.waiters.delete(finish); signal.removeEventListener("abort", finish); done(); };
          const timer = setTimeout(finish, timeout);
          rec.waiters.add(finish);
          signal.addEventListener("abort", finish);
        });
      }
      return c.req.query("detail") === "1" ? c.json({ ...view(rec), status: rec.status }) : c.json(summary(rec));
    })
    .delete("/proposals/:id", (c) => {
      const rec = proposals.get(c.req.param("id"));
      if (!rec) return c.json({ error: `提案 ${c.req.param("id")} が見つからない` }, 404);
      settle(rec, "discarded");
      changed();
      return c.json(summary(rec));
    })
    .post("/apply", jsonBody, async (c) => {
      const body = c.req.valid("json");
      if (typeof body.file !== "string" || typeof body.pointer !== "string" || typeof body.baseHash !== "string" || !Object.hasOwn(body, "value"))
        throw new KumuError("file・pointer・baseHash・value が必要");
      const applied = applyVariantPatch(deckFile, { file: body.file, pointer: body.pointer, value: body.value, baseHash: body.baseHash }, options.loadOpts);
      const undoId = randomBytes(6).toString("hex");
      undoStack.push({ id: undoId, file: applied.file, pointer: applied.pointer, previousText: applied.previousText, appliedHash: applied.newHash });
      if (undoStack.length > MAX_UNDO) undoStack.shift();
      const rec = text(body.proposalId) && proposals.get(text(body.proposalId)!);
      if (rec) settle(rec, "accepted", text(body.variantId));
      // 反映した要素の選択は役目を終えた（ずれた場所を指し続けない）
      if (selection?.file === applied.file) { selection = null; ticket++; building = false; }
      changed();
      await ctx!.rebuild();
      return c.json({ ok: true, file: applied.file, pointer: applied.pointer, undoId, newHash: applied.newHash });
    })
    .post("/undo", jsonBody, async (c) => {
      const body = c.req.valid("json");
      const idx = typeof body.undoId === "string" ? undoStack.findIndex((u) => u.id === body.undoId) : undoStack.length - 1;
      if (idx < 0) throw new KumuError("元に戻せる変更がない");
      const entry = undoStack[idx]!;
      if (sha256(readFileSync(entry.file, "utf8")) !== entry.appliedHash) throw new ConflictError(`${entry.file}: 反映後に外部で変更されたため元に戻せない`);
      writeFileAtomic(entry.file, entry.previousText);
      undoStack.splice(idx, 1);
      changed();
      await ctx!.rebuild();
      return c.json({ ok: true, file: entry.file, pointer: entry.pointer });
    })
    .post("/feedback", jsonBody, async (c) => {
      const body = c.req.valid("json");
      if (typeof body.prompt !== "string" || body.prompt.length > 8000) throw new KumuError("指示は 8000 文字までの文字列で送る");
      const annotations = parseAnnotations(body);
      if (!body.prompt.trim() && !annotations.comments.length && !annotations.strokes.length) throw new KumuError("指示・コメント・手書きのいずれかを加える");
      feedback.checkRoom();
      const proposal = text(body.proposalId) ? proposals.get(text(body.proposalId)!) : undefined;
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
      return c.json(feedback.add(entry));
    });
  return { routes, state, onBuild, api };
}

export type SlidesApi = ReturnType<typeof slidesLive>["api"];
