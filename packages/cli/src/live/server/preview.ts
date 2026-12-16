// 原稿を見張って組み直し、画面へ session（今の表示のデータ）を送る。
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import type { Hono } from "hono";
import type { VirtualFS } from "@kumu/core/fs";
import type { CanvasInput, ViewerInput } from "@kumu/render/viewer-input";
import { ConflictError, snapshotFs } from "../../source-file.ts";
import { liveInbox, liveNext } from "../../live-feedback.ts";
import { metadata, saveMetadata } from "./metadata.ts";
import { mountWorkflows } from "./workflows.ts";
import { createLocalApp, jsonBody, liveError, sendShell } from "./app.ts";
import type { Conversation } from "../claude-history.ts";
import { createEvents } from "./events.ts";
import { listen, openInOs, type LocalServer } from "./listen.ts";
import type { CanvasLayout } from "./canvas.ts";
import { watchBuild } from "./watch.ts";

export type LiveSlidesInput = ViewerInput & { pageSources?: Record<string, string>[] };
export type LiveCanvasInput = CanvasInput & CanvasLayout & { buildId: number; revision: string; viewRevisions: Record<string, string> };

/** 画面が受け取る今の表示。組めなかったときも、最後に組めた input を残して error を出す。 */
export type Session = { previewId: string; metadata?: ReturnType<typeof metadata>; file: string; title: string; error: string; pickerUrl?: string; mode?: "claude" | "feedback" | "channel" | "preview"; revision?: string } & (
  | { kind: "slides"; input: LiveSlidesInput | null }
  | { kind: "docs"; input: ViewerInput | null }
  | { kind: "canvas"; input: LiveCanvasInput | null }
);

export type LiveInstruction = {
  requestId: string; file: string; prompt: string; selection?: unknown; buildError?: string; images: string[];
};

export type PreviewStartOptions = {
  history?: () => Promise<Conversation | null>;
  sendInstruction?: (message: LiveInstruction) => Promise<void>;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  warnings?: (messages: string[]) => void;
  announce?: (message: { url: string; file: string; next?: string }) => void;
  rejectInitialBuildError?: boolean;
  /** 選択画面が開いているサーバー。原稿ごとの URL にアプリを載せる */
  server?: LocalServer;
  previewPath?: string;
  pickerUrl?: () => string;
};

export type PreviewContext = {
  readonly sendInstruction?: PreviewStartOptions["sendInstruction"];
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly url: string;
  readonly signal: AbortSignal;
  readonly buildError?: string;
  rebuild(): Promise<void>;
  watchFiles?(paths: Iterable<string>): void;
  /** state（選択・案・指示の状態）を今の値で送り直す */
  sendState(): void;
};

type Kind = { kind: "slides"; previewOnly?: () => boolean; build: (read: Set<string>, fs: VirtualFS) => Promise<{ input: LiveSlidesInput; title: string; revision?: string }> }
  | { kind: "docs"; build: (read: Set<string>) => Promise<{ input: ViewerInput; title: string; revision?: string }> }
  | { kind: "canvas"; build: (read: Set<string>) => Promise<{ input: LiveCanvasInput; title: string }> };

export async function servePreview(o: PreviewStartOptions & Kind & {
  file: string;
  /** Agent への指示を受け付ける（画面に指示の欄を出し、起動の行に live-poll の next を添える） */
  feedback?: boolean;
  port?: string;
  open?: boolean;
  /** 組み直すたび（失敗も）に、session を送る前に呼ぶ */
  onBuild?: (error: string) => void;
  /** live の API を足す */
  routes?: (app: Hono, ctx: PreviewContext) => void;
  /** 接続のたびと sendState で送る値 */
  state?: () => { feedback: { status: string }[] };
}): Promise<{ url: string; rebuild(): Promise<void>; close(): Promise<void> }> {
  const file = resolve(o.file), events = createEvents();
  const previewId = randomUUID();
  let session: Session = { previewId, kind: o.kind, file, title: "", error: "", input: null, mode: o.sendInstruction ? "channel" : o.feedback ? "feedback" : o.routes ? "claude" : undefined } as Session;
  const previewOnly = () => o.kind === "slides" && o.previewOnly?.();
  const snapshot = () => ({ ...session, mode: previewOnly() ? "preview" : session.mode, pickerUrl: o.pickerUrl?.() });
  let brandRevision = o.server?.brandRevision;
  const watcher = await watchBuild<{ metadata: ReturnType<typeof metadata>; input: ViewerInput | CanvasInput; title: string; revision?: string }>({
    file, build: async (read) => {
      read.add(file);
      if (o.kind === "slides") {
        const fs = snapshotFs(), info = metadata(file, fs);
        return { ...await o.build(read, fs), metadata: info };
      }
      const info = metadata(file);
      return { ...await o.build(read), metadata: info };
    }, rejectInitialBuildError: o.rejectInitialBuildError,
    onBuild: (r) => {
      session = (r.value ? { ...session, metadata: r.value.metadata, input: r.value.input, title: r.value.title, revision: r.value.revision, error: "" } : { ...session, error: r.error }) as Session;
      o.onBuild?.(r.error);
      events.send("session", snapshot());
    },
  });
  let server: LocalServer;
  try {
    server = o.server ?? await listen(o.port);
    // 登録前のプレビューには別タブの設定変更が届かない。
    while (o.kind !== "canvas" && brandRevision !== undefined && brandRevision !== server.brandRevision) {
      brandRevision = server.brandRevision;
      await watcher.rebuild();
    }
  }
  catch (e) { watcher.close(); throw e; }
  const key = o.previewPath ?? o.kind;
  const url = server.url + key;
  const lifetime = new AbortController();
  const ctx: PreviewContext = { url, sendInstruction: o.sendInstruction, cwd: o.cwd, env: o.env, signal: lifetime.signal, get buildError() { return session.error; }, rebuild: watcher.rebuild, watchFiles: watcher.watchFiles, sendState: () => { if (o.state) events.send("state", o.state()); } };
  const app = createLocalApp(() => server.port, server.refreshBrand, server.web);
  // 同じ URL に別の原稿を開いた後、古いタブの操作が届くことがある。外部 Agent は現在の URL を直接指定する。
  app.use("/api/*", async (c, next) => {
    const id = c.req.header("X-Kumu-Preview");
    const browserWrite = c.req.method !== "GET" && c.req.header("origin") !== undefined;
    const channelChat = o.sendInstruction && c.req.path === `/api/${o.kind}/chat`;
    if ((id !== undefined || channelChat || browserWrite) && id !== previewId)
      return c.json({ error: c.req.header("X-Kumu-Language") === "en" ? "The file changed. Wait for the preview to refresh and try again." : "原稿が切り替わりました。画面の更新を待って操作し直してください" }, 409);
    await next();
  });
  // live-poll や古い画面が来ても、何が足りないかを言って断る
  if (!o.feedback && o.kind !== "docs") app.all(`/api/${o.kind}/feedback/*`, (c) => c.json({ error: c.req.header("X-Kumu-Language") === "en" ? "Restart kumu live with --feedback to receive instructions via live-poll." : "外部 Agent の指示の受け取りは kumu live を --feedback で起動したときだけ（AI の Agent が live-poll で受け取る）。--feedback を付けて起動し直す" }, 404));
  app.post(`/api/${o.kind}/metadata`, jsonBody, async (c) => {
    const body = c.req.valid("json");
    if (session.error || !session.metadata || body.hash !== session.metadata.hash)
      throw liveError("Wait for the preview to refresh and reopen the dialog.", "画面の更新を待って編集し直してください", ConflictError);
    saveMetadata(file, body);
    await watcher.rebuild();
    return c.json({ ok: true });
  });
  if (o.kind === "slides") app.use("/api/slides/*", async (c, next) => {
    if (previewOnly() && !/^\/api\/slides\/(events$|workflows$|publish(?:$|\/))/.test(c.req.path)) return c.notFound();
    await next();
  });
  if (o.sendInstruction) app.get(`/api/${o.kind}/history`, async c => {
    if (c.req.header("X-Kumu-Preview") !== previewId) return c.notFound();
    c.header("Cache-Control", "no-store");
    try { return c.json({ conversation: await o.history?.() ?? null }); }
    catch { return c.json({ conversation: null }, 503); }
  });
  o.routes?.(app, ctx);
  mountWorkflows(app, server.web, () => dirname(file), "/" + o.kind, previewId);
  app.get(`/api/${o.kind}/events`, (c) => events.stream(c, () => [["session", snapshot()], ...(o.state ? [["state", o.state()] as ["state", unknown]] : [])]));
  if (!o.pickerUrl) app.get("/", (c) => c.redirect(new URL(url).pathname));
  app.get("/" + o.kind, (c) => sendShell(c, server.web, session.title || "kumu live"));
  server.mount(key, app, () => !!o.state?.().feedback.some((f) => f.status !== "completed"), () => { lifetime.abort(); watcher.close(); events.close(); }, o.kind === "canvas" ? undefined : watcher.rebuild);
  const next = o.feedback && !previewOnly() ? liveNext.start(url, liveInbox(url)) : undefined;
  if (o.announce) o.announce({ url, file, next });
  else {
    console.error(`${url} (watching ${file})`);
    console.log(JSON.stringify({ url, next }));
    if (o.open !== false && !o.server) openInOs(url);
  }
  return { url, rebuild: watcher.rebuild, close: server.close };
}
