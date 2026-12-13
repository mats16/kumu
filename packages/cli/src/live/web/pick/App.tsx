// kumu live をファイルなしで呼んだときの選択画面。
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@kumu/ui";
import type { PickData } from "../../server/pick.ts";

const ICON = {
  slides: "M3 4h18v12H3zM12 16v4M8 20h8",
  canvas: "M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.3 7.2l7.3.4M7 8.4l1.4 7.2M16.5 10l-5.6 6.4",
  docs: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6",
};
const LABEL = { slides: "スライド", canvas: "Canvas", docs: "文書" };
const FOLDER = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";

export function PickApp({ pick: initial }: PickData) {
  const [pick, setPick] = useState(initial);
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
      const r = await fetch("/pick", { method: "POST", body: new URLSearchParams({ id }) });
      const data = await r.json();
      if (data.pick) setPick(data.pick);
      if (!r.ok) throw new Error(data.error);
      location.assign(data.path);
    } catch (e) { setError((e as Error).message); setOpening(undefined); }
  }
  function card(c: PickData["pick"]["candidates"][number]) {
    const loading = opening === c.id;
    const badge = c.create ? <Icon d="M5 12h14M12 5v14" /> : LABEL[c.kind];
    return (
      <button key={c.id} type="button" class={`pick-card pick-${c.kind}${loading ? " pick-loading" : ""}`}
        disabled={!!c.disabledReason || opening !== undefined} aria-busy={loading || undefined} onClick={() => void open(c.id)}>
        <span class="pick-icon"><Icon d={ICON[c.kind]} size={c.create ? 21 : 24} /></span>
        <span class="pick-body">
          <span class="pick-title">{c.title || c.file}</span>
          <span class="pick-meta"><span class="pick-file">{c.file}</span>{c.detail && <span>{c.detail}</span>}</span>
          {c.disabledReason && <span class="pick-reason">{c.disabledReason}</span>}
        </span>
        <span class="pick-badge">{loading ? (c.create ? "作成中…" : "開いている…") : c.disabledReason ? "選択不可" : badge}</span>
      </button>
    );
  }
  return (
    <main class={`kumu-light pick${opening !== undefined ? " pick-busy" : ""}`}>
      <header>
        <div class="pick-brand">kumu live</div>
        <h1>{files.length ? "ファイルを開く" : "新規作成"}</h1>
        <button type="button" class="pick-dir" title={pick.reveal} onClick={() => void fetch("/reveal", { method: "POST" })}>
          <Icon d={FOLDER} size={15} /><span>{pick.dir}</span><span class="pick-sr">（{pick.reveal}）</span>
        </button>
      </header>
      {error && <p class="pick-error" role="alert">{error}</p>}
      {!!files.length && <section class="pick-list" aria-label="ファイルを開く">{files.map(card)}</section>}
      {!!actions.length && <section aria-label="新規作成">
        {!!files.length && <h2>新規作成</h2>}
        <div class="pick-actions">{actions.map(card)}</div>
      </section>}
    </main>
  );
}
