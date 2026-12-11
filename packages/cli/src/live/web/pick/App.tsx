// kumu live をファイルなしで呼んだときの選択画面。選ぶとサーバーが本来の live に替わるので、替わるまで待って読み直す。
import { useState } from "preact/hooks";
import { Icon } from "@kumu/ui";
import type { PickData } from "../../server/pick.ts";

const ICON = {
  slides: "M3 4h18v12H3zM12 16v4M8 20h8",
  canvas: "M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.3 7.2l7.3.4M7 8.4l1.4 7.2M16.5 10l-5.6 6.4",
  docs: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6",
};
const LABEL = { slides: "スライド", canvas: "Canvas", docs: "文書" };
const FOLDER = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";

export function PickApp({ pick }: PickData) {
  const [opening, setOpening] = useState<number>();
  async function open(i: number): Promise<void> {
    if (opening !== undefined) return;
    setOpening(i);
    try {
      const r = await fetch("/pick", { method: "POST", body: new URLSearchParams({ i: String(i) }) });
      if (!r.ok) throw new Error();
    } catch { setOpening(undefined); return; }
    // サーバーは組み終えてから本来の live に替わる。それまでは 503 で答える
    for (;;) {
      await new Promise((r) => setTimeout(r, 300));
      try { if ((await fetch("/", { cache: "no-store" })).status !== 503) { location.replace("/"); return; } } catch { /* つなぎ直す */ }
    }
  }
  return (
    <main class="kumu-light pick">
      <header>
        <div class="pick-brand">kumu live</div>
        <h1>開くファイルを選ぶ</h1>
        <button type="button" class="pick-dir" title={pick.reveal} onClick={() => void fetch("/reveal", { method: "POST" })}>
          <Icon d={FOLDER} size={15} /><span>{pick.dir}</span><span class="pick-sr">（{pick.reveal}）</span>
        </button>
      </header>
      {pick.error && <p class="pick-error" role="alert">開けませんでした。設定を確認するか、別のファイルを選んでください。{"\n"}{pick.error}</p>}
      <div class={`pick-list${opening !== undefined ? " pick-busy" : ""}`}>
        {pick.candidates.map((c, i) => (
          <button key={c.file} type="button" class={`pick-card pick-${c.kind}${opening === i ? " pick-loading" : ""}`} value={String(i)}
            disabled={!c.openable || opening !== undefined} aria-busy={opening === i ? "true" : undefined} onClick={() => void open(i)}>
            <span class="pick-icon"><Icon d={ICON[c.kind]} size={24} /></span>
            <span class="pick-body">
              <span class="pick-title">{c.title || c.file}</span>
              <span class="pick-meta"><span class="pick-file">{c.file}</span>{c.detail && <span>{c.detail}</span>}</span>
              {c.disabledReason && <span class="pick-reason">{c.disabledReason}</span>}
            </span>
            <span class="pick-badge">{opening === i ? "開いている…" : !c.openable ? (c.kind === "docs" ? "live 未対応" : "選択不可") : LABEL[c.kind]}</span>
          </button>
        ))}
      </div>
    </main>
  );
}
