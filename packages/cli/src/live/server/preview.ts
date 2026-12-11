// 原稿を見張って組み直し、画面へ session（今の表示のデータ）を送る。kumu live のスライド・Canvas と kumu-docs serve が使う。
import { resolve } from "node:path";
import type { Hono } from "hono";
import type { CanvasInput, ViewerInput } from "@kumu/slides-render/viewer";
import { liveInbox, liveNext } from "../../live-feedback.ts";
import { createLocalApp, sendShell } from "./app.ts";
import { createEvents } from "./events.ts";
import { listen, openInOs, type LocalServer } from "./listen.ts";
import { watchBuild } from "./watch.ts";

/** 画面が受け取る今の表示。組めなかったときも、最後に組めた input を残して error を出す。feedback は Agent への指示の欄を出すか（kumu live --feedback） */
export type Session = { file: string; title: string; error: string; feedback: boolean } & (
  | { kind: "slides" | "docs"; input: ViewerInput | null }
  | { kind: "canvas"; input: CanvasInput | null }
);

export type PreviewStartOptions = {
  rejectInitialBuildError?: boolean;
  /** 選択画面が開いているサーバー。渡すと、ポートを開き直さずにこのアプリへ差し替える */
  server?: LocalServer;
};

export type PreviewContext = {
  readonly port: number;
  rebuild(): Promise<void>;
  /** state（選択・案・指示の状態）を今の値で送り直す */
  sendState(): void;
};

type Kind = { kind: "slides" | "docs"; build: (read: Set<string>) => Promise<{ input: ViewerInput; title: string }> }
  | { kind: "canvas"; build: (read: Set<string>) => Promise<{ input: CanvasInput; title: string }> };

export async function servePreview(o: PreviewStartOptions & Kind & {
  file: string;
  /** Agent への指示を受け付ける（画面に指示の欄を出し、起動の行に live-poll の next を添える） */
  feedback?: boolean;
  port?: number;
  open?: boolean;
  /** 組み直すたび（失敗も）に、session を送る前に呼ぶ */
  onBuild?: (error: string) => void;
  /** live の API を足す */
  routes?: (app: Hono, ctx: PreviewContext) => void;
  /** 接続のたびと sendState で送る値 */
  state?: () => unknown;
}): Promise<{ url: string; rebuild(): Promise<void>; close(): Promise<void> }> {
  const file = resolve(o.file), events = createEvents();
  let session: Session = { kind: o.kind, file, title: "", error: "", input: null, feedback: o.feedback === true } as Session;
  const watcher = await watchBuild<{ input: ViewerInput | CanvasInput; title: string }>({
    file, build: o.build, rejectInitialBuildError: o.rejectInitialBuildError,
    onBuild: (r) => {
      session = (r.value ? { ...session, input: r.value.input, title: r.value.title, error: "" } : { ...session, error: r.error }) as Session;
      o.onBuild?.(r.error);
      events.send("session", session);
    },
  });
  let server: LocalServer;
  try { server = o.server ?? await listen(o.port ?? 8080); }
  catch (e) { watcher.close(); throw e; }
  const ctx: PreviewContext = { get port() { return server.port; }, rebuild: watcher.rebuild, sendState: () => { if (o.state) events.send("state", o.state()); } };
  const app = createLocalApp(() => server.port);
  // live-poll や古い画面が来ても、何が足りないかを言って断る
  if (!o.feedback && o.kind !== "docs") app.all("/api/*", async (c, next) => (/^\/api\/(feedback\/|\w+\/feedback$)/.test(c.req.path) ? c.json({ error: "指示の受け付けは kumu live を --feedback で起動したときだけ（AI の Agent が live-poll で受け取る）。--feedback を付けて起動し直す" }, 404) : next()));
  o.routes?.(app, ctx);
  app.get("/api/events", (c) => events.stream(c, () => [["session", session], ...(o.state ? [["state", o.state()] as ["state", unknown]] : [])]));
  app.get("/", (c) => sendShell(c, session.title || "kumu live"));
  server.use(app);
  console.error(`${server.url} （${file} ${o.routes ? "を Live Mode で見張る" : "を見張る"}）`);
  // kumu live の Agent が読む 1 行。--feedback のときだけ、次に打つ live-poll を添える
  if (o.kind !== "docs") console.log(JSON.stringify({ url: server.url, ...(o.feedback ? { next: liveNext.start(server.url, liveInbox(server.url)) } : {}) }));
  if (o.open !== false && !o.server) openInOs(server.url);
  return { url: server.url, rebuild: watcher.rebuild, close: async () => { watcher.close(); await server.close(); } };
}
