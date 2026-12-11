// kumu live・kumu-docs serve の画面の入口。選択画面は殻に埋め込んだ候補で、それ以外は SSE の session で描く。
import { render } from "preact";
import { Spinner } from "@kumu/ui";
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
  if (!session) return <div class="live-wait"><Spinner>読み込み中…</Spinner></div>;
  document.title = session.title || "kumu live";
  // 最初の組み立てに失敗したときは、直して保存するまで理由だけを見せる（組めたら同じタブで描く）
  if (!session.input) return <pre class="live-failed" role="alert">{session.error}</pre>;
  if (session.kind === "canvas") return <CanvasApp input={session.input} feedback={session.feedback} error={session.error} state={state as CanvasState | null} />;
  return (
    <>
      {session.kind === "slides" ? <SlidesApp input={session.input} title={session.title} feedback={session.feedback} state={state as SlidesState | null} /> : <SlideViewer input={session.input} class="live-docs" />}
      {session.error && <pre class="live-build-error" role="alert">{session.error}</pre>}
    </>
  );
}

const boot = document.getElementById("kumu-boot");
render(boot ? <PickApp {...(JSON.parse(boot.textContent!) as PickData)} /> : <Live />, document.getElementById("app")!);
