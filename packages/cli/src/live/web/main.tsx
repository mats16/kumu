// kumu live・kumu-docs live の画面の入口。選択画面は殻に埋め込んだ候補で、それ以外は SSE の session で描く。
import { render } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { clients, LiveApi } from "./api.ts";
import { Icon, SERVICE_ICON, Spinner, tr } from "@kumu/ui";
import type { PickData } from "../server/pick.ts";
import { CanvasApp } from "./canvas/App.tsx";
import { repairLabel } from "./chat/Chat.tsx";
import { Metadata } from "./Metadata.tsx";
import { DocsApp } from "./docs/App.tsx";
import { useLive } from "./events.ts";
import { WorkflowButton, Workflows } from "./Workflows.tsx";
import { PickApp } from "./pick/App.tsx";
import { SlidesApp } from "./slides/App.tsx";
import { Settings, SettingsButton, SettingsDialog } from "./settings.tsx";
import type { UiSettings } from "../../config.ts";

function Live({ onHome }: { onHome(e: MouseEvent): void }) {
  const session = useLive();
  const [editing, setEditing] = useState("");
  const api = useMemo(() => clients(session?.previewId ?? "", session?.mode === "channel"), [session?.previewId, session?.mode]);
  if (!session) return <div class="live-wait"><Spinner>{tr("Loading…", "読み込み中…")}</Spinner></div>;
  document.title = session.title || "kumu live";
  // 最初の組み立てに失敗したときは、直して保存するまで理由だけを見せる（組めたら同じタブで描く）
  if (!session.input) return <><SettingsButton /><WorkflowButton /><pre class="live-failed" role="alert">{session.error}</pre></>;
  const edit = () => setEditing(session.previewId);
  const title = session.metadata ? <button type="button" class="live-title" aria-haspopup="dialog" title={tr("Edit file details", "ファイル情報を編集")} onClick={edit}>{session.title || tr("Untitled", "無題")}</button>
    : <strong class="live-title">{session.title}</strong>;
  const home = session.pickerUrl && <a class="kumu-icon-btn live-home" href={session.pickerUrl} onClick={onHome} aria-label={tr("Back to files", "ファイル選択に戻る")} title={tr("Back to files", "ファイル選択に戻る")}><Icon class={`${session.kind}-mark`} d={SERVICE_ICON[session.kind]} size={23} /></a>;
  return (
    <LiveApi.Provider key={session.previewId} value={api}>
      {session.kind === "canvas" ? <CanvasApp onEdit={edit} home={home} input={session.input} feedback={session.mode === "feedback"} error={session.error} state={session.state} />
        : session.kind === "slides" ? <SlidesApp key={session.mode} previewOnly={session.mode === "preview"} home={home} canPublish={!!session.metadata || /\.html$/i.test(session.file)} error={session.error} revision={session.revision} input={session.input} title={title} feedback={session.mode === "feedback"} state={session.mode === "preview" ? null : session.state} />
          : <DocsApp home={home} input={session.input} title={title} revision={session.revision} error={session.error} />}
      {editing === session.previewId && session.metadata && <Metadata session={session} close={() => setEditing("")} />}
      {/* チャットを開くと詳細の表示先が変わるので、読み上げ先は固定する。 */}
      {(session.mode === "claude" || session.mode === "channel") && <div class="live-preview-alert" role="alert">
        {session.error && <span key={session.error}>{repairLabel()}</span>}
      </div>}
      {session.error && <pre class={session.kind === "canvas" ? "live-canvas-error" : "live-build-error"}
        role={(session.mode === "claude" || session.mode === "channel") ? undefined : "alert"}>{session.error}</pre>}
    </LiveApi.Provider>
  );
}

const boot: { ui: UiSettings; workflows?: boolean } & Partial<PickData> = JSON.parse(document.getElementById("kumu-boot")!.textContent!);

function App() {
  const [ui, setUi] = useState(boot.ui);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef<Promise<boolean> | null>(null);
  // 原稿の切り替えをまたいで選択順に保存し、ファイル選択へ戻るときは最後の応答まで待つ。
  function save(change: UiSettings, write: () => Promise<unknown>) {
    const apply = () => setUi((prev) => ({ ...prev, ...change }));
    if (!change.language) apply();
    setSaving(true);
    const job = (pending.current ?? Promise.resolve()).then(write).then(() => {
      if (change.language) {
        document.documentElement.lang = change.language;
        apply();
      }
      setError("");
      return true;
    }, (e) => {
      setError(e.message);
      return false;
    }).finally(() => {
      if (pending.current === job) { pending.current = null; setSaving(false); }
    });
    pending.current = job;
    return job;
  }
  async function onHome(e: MouseEvent) {
    if (!pending.current || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const href = (e.currentTarget as HTMLAnchorElement).href;
    while (pending.current) {
      const ok = await pending.current;
      if (!pending.current && ok) location.assign(href);
    }
  }
  if (boot.workflows) return <Workflows />;
  return <Settings.Provider value={{ ui, save, saving, open: () => { setError(""); setOpened(true); } }}>
    {boot.pick ? <PickApp pick={boot.pick} /> : <Live onHome={onHome} />}
    {opened ? <SettingsDialog error={error} close={() => { setOpened(false); setError(""); }} /> : error && <div class="live-build-error" role="alert">{tr("Could not save preferences", "設定を保存できません")} · {error}</div>}
  </Settings.Provider>;
}

render(<App />, document.getElementById("app")!);
