// kumu live をファイルなしで呼んだときの選択画面。
import { useContext, useEffect, useState } from "preact/hooks";
import { Icon, tr } from "@kumu/ui";
import { LanguagePicker, Settings } from "../settings.tsx";
import type { PickData } from "../../server/pick.ts";

const ICON = {
  slides: "M3 4h18v12H3zM12 16v4M8 20h8",
  canvas: "M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.3 7.2l7.3.4M7 8.4l1.4 7.2M16.5 10l-5.6 6.4",
  docs: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6",
};
const FOLDER = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";

export function PickApp({ pick: initial }: PickData) {
  const { saving } = useContext(Settings);
  const [pick, setPick] = useState(initial);
  const LABEL = { slides: tr("Slides", "スライド"), canvas: "Canvas", docs: tr("Document", "文書") };
  const reveal = pick.platform === "darwin" ? tr("Open in Finder", "Finder で開く") : pick.platform === "win32" ? tr("Open in File Explorer", "エクスプローラーで開く") : tr("Open folder", "フォルダを開く");
  document.title = tr("kumu live — Open a file", "kumu live — 開くファイルを選ぶ");
  const files = pick.candidates.filter((c) => !c.create), actions = pick.candidates.filter((c) => c.create);
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    window.addEventListener("pageshow", refresh);
    return () => window.removeEventListener("pageshow", refresh);
  }, []);
  async function open(id: string): Promise<void> {
    if (opening !== undefined) return;
    setOpening(id);
    try {
      const r = await fetch("/pick", { method: "POST", body: new URLSearchParams({ id, language: document.documentElement.lang }) });
      const data = await r.json();
      if (data.pick) setPick(data.pick);
      if (!r.ok) throw new Error(data.error);
      location.assign(data.path);
    } catch (e) { setError((e as Error).message); setOpening(undefined); }
  }
  function card(c: PickData["pick"]["candidates"][number]) {
    const title = c.create ? (c.kind === "canvas" ? tr("Create a canvas", "Canvas を作成") : tr("Create slides", "スライドを作成")) : c.title || c.file;
    const n = c.detail, detail = typeof n === "string" ? n : c.kind === "canvas"
      ? tr(`${n} node${n === 1 ? "" : "s"}`, `${n} ノード`) : tr(`${n} page${n === 1 ? "" : "s"}`, `${n} ページ`);
    const loading = opening === c.id;
    const badge = c.create ? <Icon d="M5 12h14M12 5v14" /> : LABEL[c.kind];
    return (
      <button key={c.id} type="button" class={`pick-card pick-${c.kind}${loading ? " pick-loading" : ""}`}
        disabled={!!c.incompatible || saving || opening !== undefined} aria-busy={loading || undefined} onClick={() => void open(c.id)}>
        <span class="pick-icon"><Icon d={ICON[c.kind]} size={c.create ? 21 : 24} /></span>
        <span class="pick-body">
          <span class="pick-title">{title}</span>
          <span class="pick-meta"><span class="pick-file">{c.file}</span>{detail && <span>{detail}</span>}</span>
          {c.incompatible && <span class="pick-reason">{c.incompatible.join(", ")} {tr("unavailable for this format", "はこの形式では使えません")}</span>}
        </span>
        <span class="pick-badge">{loading ? (c.create ? tr("Creating…", "作成中…") : tr("Opening…", "開いている…")) : c.incompatible ? tr("Unavailable", "選択不可") : badge}</span>
      </button>
    );
  }
  return (
    <main class={`kumu-light pick${opening !== undefined ? " pick-busy" : ""}`}>
      <LanguagePicker disabled={opening !== undefined} />
      <header>
        <div class="pick-brand">kumu live</div>
        <h1>{files.length ? tr("Open a file", "ファイルを開く") : tr("Create new", "新規作成")}</h1>
        <button type="button" class="pick-dir" title={reveal} onClick={() => void fetch("/reveal", { method: "POST" })}>
          <Icon d={FOLDER} size={15} /><span>{pick.dir}</span><span class="pick-sr">（{reveal}）</span>
        </button>
      </header>
      {error && <p class="pick-error" role="alert">{error}</p>}
      {!!files.length && <section class="pick-list" aria-label={tr("Open a file", "ファイルを開く")}>{files.map(card)}</section>}
      {!!actions.length && <section aria-label={tr("Create new", "新規作成")}>
        {!!files.length && <h2>{tr("Create new", "新規作成")}</h2>}
        <div class="pick-actions">{actions.map(card)}</div>
      </section>}
    </main>
  );
}
