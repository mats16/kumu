// kumu live のブラウザオーバーレイクライアント。
// 要素ピック（V）→ 階層パンくず → 複数バリアント比較（compare-ui 共有）→ ソース反映（Accept）＆元に戻す（Undo）と SSE 連携を担う。
import { btn, el, mountCompareUI, type CompareData, type CompareItem } from "./compare-ui.ts";
import { mountAnnotations } from "./live-annotations.ts";
import type { Annotations } from "./live-feedback.ts";

type Ancestor = { pointer: string; label: string };
type InspectResponse = {
  file: string;
  target: string;
  pointer: string;
  page: number;
  editable: boolean;
  reason?: string;
  baseHash: string;
  element: unknown;
  ancestors: Ancestor[];
};
type FontPayload = { family: string; weight: number; woff2: string };
type VariantsResponse = CompareData & { baseHash: string; fonts?: FontPayload[]; proposalId?: string };

const loadedFonts = new Set<string>();
async function loadDynamicFonts(fonts: FontPayload[] | undefined): Promise<void> {
  if (!fonts?.length || typeof FontFace === "undefined") return;
  await Promise.all(fonts.map(async (f) => {
    const key = `${f.family}:${f.weight}:${f.woff2}`;
    if (loadedFonts.has(key)) return;
    try {
      const face = new FontFace(f.family, `url(data:font/woff2;base64,${f.woff2}) format('woff2')`, { weight: String(f.weight) });
      const loaded = await face.load();
      (document.fonts as unknown as { add(face: FontFace): void }).add(loaded);
      loadedFonts.add(key);
    } catch { /* 書体追加失敗時は既存書体で継続 */ }
  }));
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

function currentSlideSvg(): SVGSVGElement | null {
  return document.querySelector<SVGSVGElement>("#kumu-root svg[data-kumu-id]");
}

function currentPageNumber(): number {
  const m = /^#p(\d+)$/.exec(location.hash);
  return m ? Number(m[1]) : 1;
}

function unionClientRect(svg: SVGSVGElement, pointer: string, file: string): DOMRect | null {
  const rootFile = svg.getAttribute("data-kumu-file") ?? "";
  const nodes = Array.from(svg.querySelectorAll<Element>("[data-kumu-path]")).filter((n) => {
    const p = n.getAttribute("data-kumu-path") ?? "";
    const f = n.getAttribute("data-kumu-file") ?? rootFile;
    if (file && f && f !== file) return false;
    return pointer === "" ? true : p === pointer || p.startsWith(`${pointer}/`);
  });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const r = n.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) continue;
    x0 = Math.min(x0, r.left);
    y0 = Math.min(y0, r.top);
    x1 = Math.max(x1, r.right);
    y1 = Math.max(y1, r.bottom);
  }
  return Number.isFinite(x0) ? new DOMRect(x0, y0, x1 - x0, y1 - y0) : null;
}

function boot(): void {
  let picking = false;
  let activeCompare: ReturnType<typeof mountCompareUI> | null = null;
  let activeAnnotations: { destroy(): void } | null = null;
  let feedbackStatus: HTMLElement | null = null;
  let feedbackId: string | undefined;
  const feedbackStates = new Map<string, string>();
  let activeBaseHash = "";
  let activeProposalId: string | undefined;
  let currentInspect: InspectResponse | null = null;

  // ホバー枠とツールチップ
  const hoverBox = el("div", {
    position: "fixed", pointerEvents: "none", display: "none", zIndex: "9990",
    border: "2px solid #3b82f6", background: "rgba(59,130,246,0.12)", borderRadius: "4px", boxSizing: "border-box",
  });
  const hoverTag = el("div", {
    position: "fixed", pointerEvents: "none", display: "none", zIndex: "9991",
    padding: "2px 8px", borderRadius: "4px", background: "#1e3a8a", color: "#fff",
    font: "600 11px system-ui, sans-serif", whiteSpace: "nowrap",
  });

  // 右下フローティング起動ボタン
  const dock = el("div", {
    position: "fixed", left: "50%", bottom: "20px", transform: "translateX(-50%)", zIndex: "9992",
    display: "flex", alignItems: "center", gap: "8px",
  });
  const pickBtn = el("button", {
    padding: "11px 18px", borderRadius: "14px", border: "1px solid #ffffff24",
    background: "#242629", color: "#f1efe5", font: "550 12px system-ui, sans-serif",
    cursor: "pointer", boxShadow: "0 8px 24px #0003",
  }, "要素を選ぶ (V)");
  pickBtn.type = "button";
  pickBtn.addEventListener("click", () => setPicking(!picking));
  dock.append(pickBtn);

  // 比較オーバーレイ容器
  const modal = el("div", {
    position: "fixed", inset: "0", zIndex: "9995", display: "none",
  });

  // トースト（エラー・反映完了・Undo）
  const toast = el("div", {
    position: "fixed", left: "50%", bottom: "20px", transform: "translateX(-50%)", zIndex: "9999",
    display: "none", alignItems: "center", gap: "10px", padding: "10px 14px", borderRadius: "8px",
    background: "#1f2937", border: "1px solid #374151", color: "#f9fafb",
    font: "12px system-ui, sans-serif", boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
  });

  document.body.append(hoverBox, hoverTag, dock, modal, toast);

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function showToast(message: string, action?: { label: string; onClick: () => void }, isError = false): void {
    if (toastTimer) clearTimeout(toastTimer);
    toast.replaceChildren(el("span", { color: isError ? "#fca5a5" : "#f9fafb" }, message));
    toast.style.borderColor = isError ? "#991b1b" : "#374151";
    if (action) {
      const b = el("button", {
        padding: "4px 10px", borderRadius: "5px", border: "1px solid #60a5fa", background: "#2563eb",
        color: "#fff", font: "600 11px system-ui, sans-serif", cursor: "pointer",
      }, action.label);
      b.type = "button";
      b.addEventListener("click", action.onClick);
      toast.append(b);
    }
    const close = el("button", {
      padding: "2px 6px", border: "0", background: "transparent", color: "#9ca3af", cursor: "pointer", fontSize: "13px",
    }, "×");
    close.type = "button";
    close.addEventListener("click", () => { toast.style.display = "none"; });
    toast.append(close);
    toast.style.display = "flex";
    toastTimer = setTimeout(() => { toast.style.display = "none"; }, action ? 15_000 : 5_000);
  }

  function setPicking(on: boolean): void {
    picking = on;
    pickBtn.textContent = picking ? "選択を終了 (Esc)" : "要素を選ぶ (V)";
    pickBtn.style.background = picking ? "#36352c" : "#242629";
    pickBtn.style.borderColor = picking ? "#dfc47e" : "#ffffff24";
    document.body.style.cursor = picking ? "crosshair" : "";
    if (!picking) { hoverBox.style.display = "none"; hoverTag.style.display = "none"; }
  }

  function closeModal(): void {
    activeAnnotations?.destroy();
    activeAnnotations = null;
    activeCompare?.destroy();
    activeCompare = null;
    activeProposalId = undefined;
    modal.style.display = "none";
    modal.replaceChildren();
    feedbackStatus = null;
  }

  function showFeedbackStatus(id: string, status: string): void {
    const rank = ["queued", "received", "completed"];
    const previous = feedbackStates.get(id);
    if (previous && rank.indexOf(previous) > rank.indexOf(status)) status = previous;
    feedbackStates.set(id, status);
    if (id !== feedbackId) return;
    const message = status === "received" ? "Agent が受信しました" : status === "completed" ? "Agent が処理を完了しました" : "Agent の受信待ち";
    if (feedbackStatus) {
      feedbackStatus.textContent = message;
      feedbackStatus.title = status === "queued" ? "チャットで Live Mode の指示を受信するよう伝えてください" : message;
    }
  }

  function hitTarget(target: EventTarget | null): { file: string; pointer: string; svg: SVGSVGElement } | null {
    if (!(target instanceof Element)) return null;
    const svg = currentSlideSvg();
    if (!svg || !svg.contains(target)) return null;
    const node = target.closest("[data-kumu-path]");
    if (!node) return null;
    const file = node.getAttribute("data-kumu-file") || svg.getAttribute("data-kumu-file") || "";
    const pointer = node.getAttribute("data-kumu-path") ?? "";
    return file ? { file, pointer, svg } : null;
  }

  async function openTarget(file: string, pointer: string, page: number, prompt?: string): Promise<void> {
    setPicking(false);
    try {
      const info = await api<InspectResponse>(`/api/live/inspect?file=${encodeURIComponent(file)}&pointer=${encodeURIComponent(pointer)}&page=${page}`);
      currentInspect = info;
      await api("/api/live/selection", { method: "POST", body: JSON.stringify({ file: info.file, pointer: info.pointer, page: info.page, prompt: prompt ?? "" }) });
      if (!info.editable) {
        showToast(info.reason ?? "この要素は編集できない", undefined, true);
        return;
      }
      const res = await api<VariantsResponse>("/api/live/variants", { method: "POST", body: JSON.stringify({ file: info.file, pointer: info.pointer, page: info.page }) });
      await openCompare(res, info);
    } catch (e) {
      showToast((e as Error).message, undefined, true);
    }
  }

  async function openCompare(res: VariantsResponse, inspect?: InspectResponse): Promise<void> {
    await loadDynamicFonts(res.fonts);
    closeModal();
    activeBaseHash = res.baseHash;
    activeProposalId = res.proposalId;

    const extra = el("div", { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", borderTop: "1px solid #ffffff0d", marginTop: "10px", paddingTop: "10px" });
    if (inspect?.ancestors.length) {
      const scope = el("details", { position: "relative", color: "#a3a69f", fontSize: "11px" });
      const summary = el("summary", { cursor: "pointer", padding: "8px" }, "選択範囲");
      const menu = el("div", { position: "absolute", bottom: "36px", left: "0", display: "flex", flexDirection: "column", gap: "4px", padding: "8px", background: "#25272a", border: "1px solid #ffffff1a", borderRadius: "12px", boxShadow: "0 12px 32px #0003", zIndex: "2", minWidth: "180px" });
      inspect.ancestors.forEach((a) => {
        menu.append(btn(a.label, () => void openTarget(inspect.file, a.pointer, inspect.page)));
      });
      scope.append(summary, menu);
      extra.append(scope);
    }
    const note = el("input", {
      padding: "9px 12px", borderRadius: "9px", border: "1px solid #ffffff12", background: "#151719",
      color: "#edeee7", font: "12px system-ui, sans-serif", flex: "1 1 200px", minWidth: "100px", outlineOffset: "3px",
    });
    note.placeholder = "この案への指示を入力…";
    note.setAttribute("aria-label", "Agent への指示");
    note.maxLength = 8000;
    const sendNote = btn("指示を送信 ↗", () => {}, true);
    sendNote.setAttribute("aria-label", "Agent に送信");
    const sendFeedback = async (item: CompareItem, annotations: Annotations, prompt: string): Promise<void> => {
      const result = await api<{ id: string; status: string }>("/api/live/feedback", {
        method: "POST", body: JSON.stringify({ proposalId: res.proposalId, variantId: item.id, prompt, ...annotations }),
      });
      feedbackId = result.id;
      showFeedbackStatus(result.id, result.status);
      // 送信応答より先に届いた受信イベントも取りこぼさない。
      const latest = await api<{ status: string }>(`/api/live/feedback/${result.id}`).catch(() => null);
      if (latest) showFeedbackStatus(result.id, latest.status);
    };
    note.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); sendNote.click(); } });
    sendNote.addEventListener("click", async () => {
      if (!activeCompare || sendNote.disabled) return;
      sendNote.disabled = true;
      try {
        await sendFeedback(activeCompare.current(), { comments: [], strokes: [] }, note.value);
        note.value = "";
      } catch (e) {
        showToast((e as Error).message, undefined, true);
      } finally { sendNote.disabled = false; }
    });
    feedbackStatus = el("span", { fontSize: "11px", color: "#d9bd82", padding: "0 4px" });
    feedbackStatus.setAttribute("role", "status");
    extra.append(note, sendNote, feedbackStatus);

    modal.style.display = "block";
    activeCompare = mountCompareUI(modal, res, {
      mode: "single",
      overlay: true,
      headerExtra: extra,
      onAnnotate: (item) => {
        activeAnnotations = mountAnnotations(item, note.value, (annotations, prompt) => sendFeedback(item, annotations, prompt), () => {
          activeAnnotations?.destroy();
          activeAnnotations = null;
        });
      },
      onCopyTarget: () => {
        void navigator.clipboard?.writeText(res.target).then(() => showToast(`コピー: ${res.target}`), () => showToast(res.target));
      },
      onDiscard: () => {
        if (activeProposalId) void api(`/api/live/proposals/${encodeURIComponent(activeProposalId)}`, { method: "DELETE" }).catch(() => {});
        closeModal();
      },
      onAccept: async (item: CompareItem) => {
        try {
          const applied = await api<{ ok: boolean; file: string; undoId: string }>("/api/live/apply", {
            method: "POST",
            body: JSON.stringify({
              file: res.file, pointer: res.pointer, value: item.value, baseHash: activeBaseHash,
              ...(activeProposalId ? { proposalId: activeProposalId } : {}), variantId: item.id,
            }),
          });
          closeModal();
          showToast(`反映しました (${item.label})`, { label: "元に戻す (Undo)", onClick: () => void runUndo(applied.undoId) });
        } catch (e) {
          showToast((e as Error).message, undefined, true);
        }
      },
    });
  }

  async function runUndo(undoId?: string): Promise<void> {
    try {
      await api("/api/live/undo", { method: "POST", body: JSON.stringify(undoId ? { undoId } : {}) });
      showToast("直前の変更を元に戻しました");
    } catch (e) {
      showToast((e as Error).message, undefined, true);
    }
  }

  // ホバー追従とクリック確定（キャプチャフェーズで viewer.ts のページ送りを止める）
  document.addEventListener("pointermove", (e) => {
    if (!picking) return;
    const hit = hitTarget(e.target);
    if (!hit) { hoverBox.style.display = "none"; hoverTag.style.display = "none"; return; }
    const rect = unionClientRect(hit.svg, hit.pointer, hit.file);
    if (!rect) return;
    Object.assign(hoverBox.style, { display: "block", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    const shortFile = hit.file.split(/[\\/]/).pop() ?? hit.file;
    hoverTag.textContent = `${shortFile}${hit.pointer ? `#${hit.pointer}` : ""}`;
    Object.assign(hoverTag.style, { display: "block", left: `${Math.max(8, rect.left)}px`, top: `${Math.max(8, rect.top - 24)}px` });
  }, true);

  document.addEventListener("pointerdown", (e) => {
    if (!picking || dock.contains(e.target as Node)) return;
    const hit = hitTarget(e.target);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    void openTarget(hit.file, hit.pointer, currentPageNumber());
  }, true);

  document.addEventListener("click", (e) => {
    if (!picking || dock.contains(e.target as Node)) return;
    if (hitTarget(e.target)) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  modal.addEventListener("keydown", (e) => e.stopPropagation());

  window.addEventListener("keydown", (e) => {
    if (activeAnnotations) {
      e.stopImmediatePropagation();
      if (e.key === "Escape") { activeAnnotations.destroy(); activeAnnotations = null; e.preventDefault(); }
      return;
    }
    if (activeCompare) {
      if (!modal.contains(e.target as Node)) e.stopPropagation();
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "v" || e.key === "V") { setPicking(!picking); e.preventDefault(); }
    else if (e.key === "Escape" && picking) { setPicking(false); e.preventDefault(); }
  }, true);

  // SSE 購読: エージェントからの提案自動オープンと反映後リロード
  const es = new EventSource("/events");
  es.addEventListener("feedback", (ev) => {
    const payload = JSON.parse((ev as MessageEvent<string>).data) as { id: string; status: string };
    showFeedbackStatus(payload.id, payload.status);
  });
  es.addEventListener("proposal", async (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent<string>).data) as { id: string };
      const res = await api<VariantsResponse>(`/api/live/proposals/${encodeURIComponent(payload.id)}?detail=1`);
      const info = await api<InspectResponse>(`/api/live/inspect?file=${encodeURIComponent(res.file)}&pointer=${encodeURIComponent(res.pointer)}&page=${res.page}`).catch(() => undefined);
      await openCompare(res, info);
    } catch (e) {
      showToast((e as Error).message, undefined, true);
    }
  });

  // リロード後に直近 Undo 可否を復元表示
  void api<{ canUndo: boolean; undoId?: string; undoFile?: string; proposalId?: string; feedback?: { id: string; status: string }[] }>("/api/live/state").then(async (st) => {
    if (st.canUndo && st.undoId) {
      const short = st.undoFile?.split(/[\\/]/).pop() ?? "";
      showToast(`${short} に反映しました`, { label: "元に戻す (Undo)", onClick: () => void runUndo(st.undoId) });
    }
    if (st.proposalId) {
      const res = await api<VariantsResponse>(`/api/live/proposals/${encodeURIComponent(st.proposalId)}?detail=1`).catch(() => null);
      if (res) await openCompare(res, currentInspect ?? undefined);
    }
    const latest = st.feedback?.at(-1);
    if (latest) { feedbackId = latest.id; showFeedbackStatus(latest.id, latest.status); }
  }).catch(() => {});
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
