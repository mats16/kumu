// スライドの live の API：要素の点検・選択・案（組み込みの変換と Agent の提案）・反映・元に戻す・指示。
// 選択と開いている案はサーバーが持ち、変わるたびに state で全部のタブへ送る。
import type { HtmlPart } from "@kumu/render/viewer-input";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { deepEqual } from "@kumu/core/fs";
import { isDict } from "@kumu/elements/spec/schema";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import type { GoogleClient } from "@kumu/google";
import { chatApi } from "./chat.ts";
import { publishApi } from "./publish.ts";
import { canonicalFile, nodeFs } from "@kumu/core/fs-node";
import { writeFileAtomic } from "@kumu/core/home";
import { prepareDeck, type PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { localImages, slideRevision } from "./slide-source.ts";
import { svgToPng, type FontFile } from "@kumu/render/raster";
import { annotateSvg, parseAnnotations, type Feedback } from "../../live-feedback.ts";
import { applyVariantPatch, inspectTarget, patchedSourceOptions, resolveTargetSpec, type TargetInspection } from "../../variants/target.ts";
import { ConflictError, sha256, snapshotFs, SourceInputs } from "../../source-file.ts";
import { readDeckPages, relativePageFile } from "../../slide-pages.ts";
import { evaluateVariants, parseCandidates, type EvaluatedSet, type VariantCandidate } from "../../variants/evaluate.ts";
import { jsonBody, liveError } from "./app.ts";
import { createFeedbackQueue } from "./feedback.ts";
import type { PreviewContext } from "./preview.ts";

const MAX_UNDO = 20;

function htmlElement(part: HtmlPart, start: unknown): HtmlPart | undefined {
  if (part.source && part.source.range[0] === start) return part;
  for (const child of part.children) {
    if (typeof child === "string") continue;
    const found = htmlElement(child, start);
    if (found) return found;
  }
}

type PageSnapshot = {
  page: number;
  revision: string;
  inputs: SourceInputs;
  variants: { page: number; revision: string; fs: PreparedDeck["meta"]["fs"] }[];
};

function recordPage(inputs: PageSnapshot["inputs"], p: PreparedDeck, index: number) {
  const page = p.scene.pages[index]!, { pageFiles, pageBases, pageReads, layoutDefs } = p.meta;
  const images = localImages({ ...p.scene, pages: [page] });
  for (const file of [pageFiles[page.id], pageBases[page.id], layoutDefs.themeFile, ...pageReads[page.id] ?? [], ...images]) {
    if (file) inputs.record(file);
  }
}

type ProposalRecord = {
  id: string;
  status: "pending" | "accepted" | "discarded";
  acceptedVariantId?: string;
  /** Agent が案を渡した提案。画面は案 1 から見せる */
  byAgent: boolean;
  evaluated: EvaluatedSet;
  snapshot: PageSnapshot;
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

type UndoEntry = ReturnType<typeof applyVariantPatch> & { id: string };

const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export function slidesLive(options: { html?: () => PreparedDeck | undefined; deckFile: string; loadOpts: LoadOptions; lintFlags?: string[]; fontsDir?: string; today?: string; feedback: boolean; client?: GoogleClient }) {
  const deckFile = resolve(options.deckFile);
  let selection: Selection | null = null, active: ProposalRecord | null = null, buildError = "";
  // 選択・案の作成・選択の解除の順番。遅く終わった古い案が、新しい選択を上書きしない
  let ticket = 0;
  const proposals = new Map<string, ProposalRecord>();
  const undoStack: UndoEntry[] = [];
  let ctx: PreviewContext | undefined;
  let editor: PageSnapshot | null = null, building: PageSnapshot | null = null;
  const watchInputs = () => ctx?.watchFiles?.(new Set([...editor?.inputs.keys() ?? [], ...building?.inputs.keys() ?? []]));
  const changed = (): void => { watchInputs(); ctx?.sendState(); };
  const feedback = createFeedbackQueue<Feedback, SlidesState["feedback"][number]>((item) => ({ id: item.id, status: item.status, target: item.target }), changed);
  const prepared = () => prepareDeck(deckFile, { ...options.loadOpts, fs: snapshotFs(options.loadOpts.fs), logWarnings: false });
  // 比較案はページ全体の SVG。元の要素だけでなく spotlight の注釈や章の変更でも古くなる。
  const pageRevision = (p: PreparedDeck, page: number) => {
    const order = p.scene.pages.map(({ id }) => [p.meta.pageFiles[id], p.meta.pageBases[id]]);
    const scene = { ...p.scene, pages: [p.scene.pages[page - 1]!], diagnostics: [] };
    return sha256(JSON.stringify([order, scene]));
  };
  const snapshot = ({ page, file, baseHash }: TargetInspection): PageSnapshot => {
    const p = prepared(), inputs = new SourceInputs();
    if (baseHash) inputs.set(file, realpathSync.native(file) + "\0" + baseHash);
    recordPage(inputs, p, page - 1);
    return { page, inputs, revision: pageRevision(p, page), variants: [] };
  };
  const outdated = (before: PageSnapshot, rebuilding = false) => {
    if (before.inputs.changed()) return true;
    try { if (pageRevision(prepared(), before.page) !== before.revision) return true; }
    // 無関係なページの一時的な構文エラーでは表示を保つが、公開・採用には再検証が必要。
    catch { return !rebuilding; }
    // 別案だけが直前の章番号を引き継ぐこともある。差し替えた原稿を固定し、ほかの入力は読み直す。
    return before.variants.some(({ fs, page, revision }) => {
      try {
        const next = prepareDeck(deckFile, { ...options.loadOpts, fs, files: undefined, logWarnings: false });
        return pageRevision(next, page) !== revision;
      } catch { return true; }
    });
  };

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
      : file !== undefined ? resolveTargetSpec(deckFile, { file, pointer: String(body.pointer ?? "") }, p)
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
    editor = snapshot(info);
    buildError = "";
  };
  const makeProposal = async (target: TargetInspection, candidates: VariantCandidate[] | undefined, title?: string): Promise<ProposalRecord> => {
    const mine = ++ticket;
    const started = building = snapshot(target);
    changed();
    try {
      let fonts: FontFile[] = [];
      const evaluated = await evaluateVariants(deckFile, target, candidates, {
        loadOpts: options.loadOpts, fontsDir: options.fontsDir, today: options.today, title, embedFonts: false,
        retainFonts: (f) => { fonts = f; },
        onPage(p, index, variant) {
          if (mine !== ticket) return;
          recordPage(started.inputs, p, index);
          if (variant) started.variants.push({ fs: p.meta.fs, page: index + 1, revision: pageRevision(p, index + 1) });
          watchInputs();
        },
      });
      const rec: ProposalRecord = { id: randomBytes(6).toString("hex"), status: "pending", byAgent: candidates !== undefined, evaluated, snapshot: started, fonts, waiters: new Set() };
      proposals.set(rec.id, rec);
      // 選択のない Agent 提案でも、生成中に保存された古い原稿の案を公開しない
      if (mine !== ticket || evaluated.baseHash !== target.baseHash || outdated(started)) rec.status = "discarded";
      else {
        if (active) settle(active, "discarded");
        active = rec;
        editor = started;
        if (selection?.file !== target.file || selection.pointer !== target.pointer || selection.page !== target.page) selection = { ...target, prompt: "", updatedAt: new Date().toISOString() };
      }
      return rec;
    } catch (e) {
      if (mine === ticket) buildError = (e as Error).message;
      throw e;
    } finally {
      if (mine === ticket) building = null;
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
      selection, proposal: active ? view(active) : null, building: !!building, buildError,
      undo: top ? { id: top.id, file: top.file } : null,
      feedback: feedback.summaries(),
    };
  };
  /** 原稿が変わったら、そのファイルを指す選択と案を外す（指した場所がずれているかもしれない）。関係のないファイルの保存では外さない */
  const onBuild = (): void => {
    // 別ページの提案を生成中も、表示中の案はそのページが変わるまで保つ。
    let cleared = false;
    if (editor && outdated(editor, true)) {
      if (active) settle(active, "discarded");
      selection = null;
      editor = null;
      cleared = true;
    }
    if (building && outdated(building, true)) {
      ticket++;
      building = null;
      cleared = true;
    }
    if (cleared) changed();
  };

  const checkInputs = (rec: ProposalRecord) => {
    if (!outdated(rec.snapshot)) return;
    if (rec === active) {
      settle(rec, "discarded");
      selection = editor = null;
      changed();
    }
    throw liveError("The source or a referenced file changed. Select the element again.", "原稿または参照先が変更されました。要素を選び直してください", ConflictError);
  };
  const currentProposal = (id: unknown) => {
    if (!active || active.id !== id || active.status !== "pending") throw liveError("Select the displayed variant again.", "表示中の案を選び直してください", ConflictError);
    checkInputs(active);
    return active;
  };
  const apply = async (patch: Parameters<typeof applyVariantPatch>[1], proposalId: unknown, variantId: unknown) => {
    let rec: ProposalRecord | undefined;
    if (proposalId !== undefined || variantId !== undefined) {
      rec = currentProposal(proposalId);
      const { file, pointer, baseHash, variants } = rec.evaluated;
      const item = variants.find((v) => v.id === variantId);
      if (!item || patch.file !== file || patch.pointer !== pointer || patch.baseHash !== baseHash || !deepEqual(patch.value, item.value))
        throw liveError("The changes do not match this variant. Select it again.", "採用する案と変更内容が一致しません。表示中の案を選び直してください", ConflictError);
      patch = { file, pointer, baseHash, value: item.value };
    }
    const applied = applyVariantPatch(deckFile, patch, options.loadOpts);
    const undoId = randomBytes(6).toString("hex");
    undoStack.push({ ...applied, id: undoId });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    if (rec) settle(rec, "accepted", text(variantId));
    // 反映した要素の選択は役目を終えた（ずれた場所を指し続けない）
    if (selection?.file === applied.file) { selection = null; editor = null; if (active) settle(active, "discarded"); }
    changed();
    await ctx!.rebuild();
    return { ok: true, file: applied.file, pointer: applied.pointer, undoId, newHash: applied.newHash };
  };
  function lintArgs(file: string) {
    const html = options.html?.();
    if (html) {
      const edited = canonicalFile(file);
      if (html.meta.readFiles.some(path => canonicalFile(path) === edited)) return [deckFile, ...options.lintFlags ?? []];
      return;
    }
    if (!/\.json$/i.test(file)) return;
    // 同じターンでページの追加や並べ替えもできる。保存前の選択や再描画待ちの画面には頼らない。
    try {
      const relative = relativePageFile(deckFile), edited = relative(file);
      const flags = options.lintFlags ?? [];
      if (edited === relative(deckFile)) return [deckFile, ...flags];
      const pages = readDeckPages(deckFile).rows
        .filter(({ baseFile, json }) => baseFile === edited || json.file === edited)
        .map(({ json }) => json.page);
      if (pages.length) return [deckFile, "--pages", pages.join(","), ...flags];
    } catch { /* デッキをたどれないときも、保存したファイル自体のエラーは返す。 */ }
    return [file];
  }
  const currentDeck = (): PreparedDeck => {
    const html = options.html?.();
    return html ? { ...html, meta: { ...html.meta, fs: snapshotFs(options.loadOpts.fs) } } : prepared();
  };
  const chat = (c: PreviewContext) => chatApi("kumu-slides", c, deckFile, (body) => {
    const page = body.page, p = currentDeck();
    if (typeof page !== "number" || !Number.isInteger(page) || !p.scene.pages[page - 1]) throw liveError("Specify the current page number.", "表示中のページ番号を指定する");
    const rec = body.proposalId !== undefined || body.variantId !== undefined ? currentProposal(body.proposalId) : undefined;
    if (slideRevision(p).revision !== body.revision) throw liveError("The source changed. Wait for the preview to refresh and try again.", "原稿が変更されました。画面の更新を待って送り直してください", ConflictError);
    const id = p.scene.pages[page - 1]!.id;
    const pageFile = p.meta.pageFiles[id];
    if (!pageFile) throw liveError("This page has no editable source.", "このページには編集できる原稿がありません");
    if (p.htmlPages) {
      const root = p.htmlPages[page - 1]!.root;
      const part = body.htmlStart === undefined ? root : htmlElement(root, body.htmlStart);
      if (!part?.source || body.element !== undefined) throw liveError("Select an element on this slide.", "表示中のスライドの要素を選び直してください");
      return { page, pageFile: realpathSync.native(pageFile), slideId: root.source?.id, element: part.source };
    }
    let file = pageFile, pointer = "", variant: unknown, element: unknown;
    if (rec) {
      const proposal = rec.evaluated;
      const item = [proposal.original, ...proposal.variants].find((v) => v.id === body.variantId);
      if (!item || proposal.page !== page) throw liveError("Select the displayed variant again.", "表示中の案を選び直してください", ConflictError);
      file = proposal.file;
      pointer = proposal.pointer;
      variant = item.value;
    } else if (body.element !== undefined) {
      const target = body.element;
      if (!isDict(target) || typeof target.file !== "string" || typeof target.pointer !== "string" ||
        (target.file !== file && target.file !== p.meta.pageBases[id])) throw liveError("Select an element on the current page.", "表示中のページの要素を選び直してください");
      file = target.file;
      pointer = target.pointer;
      element = inspectTarget(deckFile, target.file, pointer, p, page).element;
    }
    return { page, pageFile: realpathSync.native(pageFile), file: realpathSync.native(file), pointer, element, variant };
  }, lintArgs);
  const routes = (app: Hono, c: PreviewContext): void => {
    ctx = c;
    c.signal.addEventListener("abort", () => {
      ticket++;
      if (active) settle(active, "discarded");
      feedback.close();
    }, { once: true });
    if (options.feedback) app.route("/api/slides/feedback", feedback.routes);
    else app.route("/api/slides", chat(c));
    app.route("/api/slides", api);
  };
  const api = new Hono()
    .route("/publish", publishApi(deckFile, options, () => {
      const current = currentDeck();
      return { revision: slideRevision(current).revision, input: options.html?.() ?? current, error: ctx?.buildError };
    }, () => ctx!.rebuild()))
    .use(async (c, next) => {
      if (options.html?.() && /^\/api\/slides\/(inspect|selection|proposals|apply|undo|feedback)(?:\/|$)/.test(c.req.path)) return c.notFound();
      await next();
    })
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
      building = null;
      select(snap(targetOf(body, null)), text(body.prompt) ?? "");
      changed();
      return c.json({ selection: selection! });
    })
    .delete("/selection", (c) => {
      ticket++;
      if (active) settle(active, "discarded");
      selection = null;
      editor = null;
      building = null;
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
      return c.json({ ...summary(rec), url: `${ctx!.url}#p${rec.evaluated.page}` });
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
        throw liveError("Provide file, pointer, baseHash and value.", "file・pointer・baseHash・value が必要");
      const result = await apply({ file: body.file, pointer: body.pointer, value: body.value, baseHash: body.baseHash }, body.proposalId, body.variantId);
      return c.json(result);
    })
    .post("/undo", jsonBody, async (c) => {
      const body = c.req.valid("json");
      const idx = typeof body.undoId === "string" ? undoStack.findIndex((u) => u.id === body.undoId) : undoStack.length - 1;
      if (idx < 0) throw liveError("No changes to undo.", "元に戻せる変更がない");
      const { file, previousText, newHash, pointer } = undoStack[idx]!;
      try {
        if (realpathSync.native(file) !== file || sha256(readFileSync(file)) !== newHash) throw new ConflictError(file);
      } catch { throw liveError(`Cannot undo. ${file} changed since the last edit.`, `${file}: 反映後に外部で変更されたため元に戻せない`, ConflictError); }
      const opts = options.loadOpts;
      const patched = patchedSourceOptions(opts.fs ?? nodeFs(), opts, new Map([[file, previousText]]));
      try { prepareDeck(deckFile, { ...patched, logWarnings: false }); }
      catch (e) { throw liveError(`Undo would break the deck. Check the referenced files.\n${(e as Error).message}`, `元に戻すとデッキを組めません。参照先を確認してください。\n${(e as Error).message}`, ConflictError); }
      writeFileAtomic(file, previousText);
      undoStack.splice(idx, 1);
      changed();
      await ctx!.rebuild();
      return c.json({ ok: true, file, pointer });
    })
    .post("/feedback", jsonBody, async (c) => {
      const body = c.req.valid("json");
      if (typeof body.prompt !== "string" || body.prompt.length > 8000) throw liveError("Enter up to 8,000 characters.", "指示は 8000 文字までの文字列で送る");
      const annotations = parseAnnotations(body);
      if (!body.prompt.trim() && !annotations.comments.length && !annotations.strokes.length) throw liveError("Add a message, comment or drawing.", "指示・コメント・手書きのいずれかを加える");
      feedback.checkRoom();
      const proposal = text(body.proposalId) ? proposals.get(text(body.proposalId)!) : undefined;
      if (!proposal) throw liveError("Comparison unavailable. Select the element again.", "比較対象が見つからない。要素を選び直す");
      const evaluated = proposal.evaluated;
      const item = [evaluated.original, ...evaluated.variants].find((v) => v.id === body.variantId);
      if (!item) throw liveError("Variant unavailable. Select the displayed variant again.", "指示対象の案が見つからない。表示中の案を選び直す");
      checkInputs(proposal);
      const image = Buffer.from(await svgToPng(annotateSvg(item.svg, annotations), proposal.fonts)).toString("base64");
      checkInputs(proposal);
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
