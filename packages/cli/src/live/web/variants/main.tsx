// kumu variants が出す単一の比較 HTML（サーバーなし。file:// とチャットの HTML プレビューで動く）。
// 並べて比べる・1 つずつ見る（G）、0〜9・[ ] で切り替え、H で選んだ範囲の枠。
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, DiagnosticList, LintBadge, SvgView } from "@kumu/ui";
import type { CompareData } from "../../../variants/evaluate.ts";

function Compare({ data }: { data: CompareData }) {
  const all = [data.original, ...data.variants];
  const [grid, setGrid] = useState(true);
  const [active, setActive] = useState(all.length > 1 ? 1 : 0);
  const [highlight, setHighlight] = useState(false);
  const [details, setDetails] = useState(false);
  const mark = highlight && data.pointer ? { file: data.file, pointer: data.pointer } : null;
  const open = (i: number) => { setActive(i); setGrid(false); };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key >= "0" && e.key <= "9" && Number(e.key) < all.length) open(Number(e.key));
    else if (e.key === "[") open((active - 1 + all.length) % all.length);
    else if (e.key === "]") open((active + 1) % all.length);
    else if (e.key === "g" || e.key === "G") setGrid(!grid);
    else if ((e.key === "h" || e.key === "H") && data.pointer) setHighlight(!highlight);
    else return;
    e.preventDefault();
  };
  useEffect(() => { const on = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", on, true); return () => window.removeEventListener("keydown", on, true); }, []);
  const item = all[active] ?? all[0]!, original = active === 0;
  return (
    <div class="compare">
      <header class="compare-head">
        <div class="compare-left">
          <span class="live-brand">KUMU / COMPARE</span>
          <strong>{data.title ?? `ページ ${data.page} · レイアウト比較`}</strong>
          <code>{data.target}</code>
        </div>
        <div class="compare-right">
          <Button onClick={() => setGrid(!grid)}>{grid ? "一枚ずつ (G)" : "並べて比較 (G)"}</Button>
          {data.pointer && <Button onClick={() => setHighlight(!highlight)}>{highlight ? "選択範囲を隠す (H)" : "選択範囲 (H)"}</Button>}
        </div>
      </header>
      <main class="compare-main">
        {grid ? (
          <div class="compare-grid">
            {all.map((it, i) => (
              <section key={it.id} class={`compare-card${i === active ? " compare-on" : ""}`}>
                <div class="compare-card-head">
                  <div><div class="compare-name">{i === 0 ? "0: Original（現在）" : `${i}: ${it.label}`}</div>{it.description && <div class="live-sub">{it.description}</div>}</div>
                  <LintBadge item={it} original={i === 0} />
                </div>
                <div class="live-page compare-frame" onClick={() => open(i)}><SvgView svg={it.svg} highlight={mark} /></div>
                <div class="compare-card-foot"><span class="live-sub">ID: {it.id}</span><Button onClick={() => open(i)}>拡大比較</Button></div>
              </section>
            ))}
          </div>
        ) : (
          <div class="compare-single">
            <div class="live-page compare-big"><SvgView svg={item.svg} highlight={mark} /></div>
            {details && (
              <div class="compare-details">
                <div><strong>このページの lint ({item.diagnostics.length} 件)</strong><DiagnosticList items={item.diagnostics} class="live-pre" /></div>
                <div><strong>{original ? "現在の JSON" : `置換後の JSON (${item.id})`}</strong><pre class="live-pre live-json">{JSON.stringify(item.value, null, 2)}</pre></div>
              </div>
            )}
          </div>
        )}
        {data.rejected?.length ? (
          <div class="live-rejected">
            <strong>コンパイル不可のため除外された案 ({data.rejected.length})</strong>
            {data.rejected.map((r) => <div key={r.id}>• {r.id} ({r.label}): {r.error}</div>)}
          </div>
        ) : null}
      </main>
      {!grid && (
        <footer class="compare-foot">
          <div class="compare-tabs">
            {all.map((it, i) => (
              <button key={it.id} type="button" class="compare-tab" aria-pressed={i === active} title={it.label} onClick={() => setActive(i)}>
                <span class="compare-tab-no">{i}</span><span>{i === 0 ? "元の状態" : it.label}</span>
              </button>
            ))}
            <Button onClick={() => setDetails(!details)}>{details ? "詳細を閉じる" : "詳細"}</Button>
            <LintBadge item={item} original={original} />
          </div>
          <div class="live-sub">{item.description || (original ? "現在のソース" : item.label)}</div>
        </footer>
      )}
    </div>
  );
}

render(<Compare data={JSON.parse(document.getElementById("kumu-boot")!.textContent!) as CompareData} />, document.getElementById("app")!);
