// kumu live・kumu-docs serve の画面の入口。選択画面は殻に埋め込んだ候補で、それ以外は SSE の session で描く。
import { render } from "preact";
import { useMemo } from "preact/hooks";
import { clients, LiveApi } from "./api.ts";
import { Icon, Spinner } from "@kumu/ui";
import type { CanvasState } from "../server/canvas.ts";
import type { PickData } from "../server/pick.ts";
import type { SlidesState } from "../server/slides.ts";
import { CanvasApp } from "./canvas/App.tsx";
import { useLive } from "./events.ts";
import { PickApp } from "./pick/App.tsx";
import { SlidesApp } from "./slides/App.tsx";
import { SlideViewer } from "./viewer.tsx";

function Live() {
  const { session, state } = useLive<unknown>();
  const api = useMemo(() => clients(session?.previewId ?? ""), [session?.previewId]);
  if (!session) return <div class="live-wait"><Spinner>読み込み中…</Spinner></div>;
  document.title = session.title || "kumu live";
  // 最初の組み立てに失敗したときは、直して保存するまで理由だけを見せる（組めたら同じタブで描く）
  if (!session.input) return <pre class="live-failed" role="alert">{session.error}</pre>;
  const home = session.picker && <a class="kumu-icon-btn live-home" href="/" aria-label="ファイル選択に戻る" title="ファイル選択に戻る"><Icon d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" size={20} /></a>;
  return (
    <LiveApi.Provider key={session.previewId} value={api}>
      {session.kind === "canvas" ? <CanvasApp home={home} input={session.input} feedback={session.mode === "feedback"} error={session.error} state={state as CanvasState | null} />
        : session.kind === "slides" ? <SlidesApp home={home} revision={session.revision} input={session.input} title={session.title} feedback={session.mode === "feedback"} state={state as SlidesState | null} />
          : <><SlideViewer input={session.input} class="live-docs" />{home}</>}
      {session.kind !== "canvas" && session.error && <pre class="live-build-error" role="alert">{session.error}</pre>}
    </LiveApi.Provider>
  );
}

const boot = document.getElementById("kumu-boot");
render(boot ? <PickApp {...(JSON.parse(boot.textContent!) as PickData)} /> : <Live />, document.getElementById("app")!);
