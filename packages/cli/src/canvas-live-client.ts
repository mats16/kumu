// kumu live canvas.json のブラウザー側。箱をクリックで選び、チャット欄の指示を Agent へ送る。
import type { CanvasScene } from "@kumu/core/canvas";
export {};
type Summary = { id: string; status: "queued" | "received" | "completed" };

const root = document.getElementById("kumu-root")!;
const selected = new Set<string>();
let present = new Set(Array.from(root.querySelectorAll<SVGGElement>("[data-canvas-item]"), (n) => n.dataset.canvasItem!));
let feedbackId: string | undefined;
let canvasRevision = (JSON.parse(document.getElementById("kumu-data")!.textContent!) as { canvasRevision?: string }).canvasRevision;
const feedbackStatus = new Map<string, Summary>();

const api = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json() as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
};
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css: Partial<CSSStyleDeclaration> = {}, text = ""): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  Object.assign(node.style, css);
  node.textContent = text;
  return node;
};

const panel = el("form", {
  position: "fixed", margin: "0 auto", maxWidth: "520px",
  boxSizing: "border-box", padding: "10px", display: "grid", gap: "8px", background: "rgba(255,255,255,.97)", border: "1px solid #e2e7eb",
  borderRadius: "14px", boxShadow: "0 4px 20px #20304014, 0 1px 3px #20304010", font: "13px system-ui, sans-serif", color: "#263842", zIndex: "3",
});
panel.setAttribute("aria-label", "Agent への指示");
const chips = el("div", { display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" });
const row = el("div", { display: "flex", gap: "8px", alignItems: "flex-end" });
const input = el("textarea", { flex: "1", minWidth: "0", resize: "none", overflow: "hidden", whiteSpace: "nowrap", minHeight: "38px", maxHeight: "160px", boxSizing: "border-box", padding: "9px 10px", border: "1px solid #d5dce1", borderRadius: "9px", font: "inherit", color: "inherit" });
input.rows = 1;
const HINT = "Agent への指示（箱をクリックで対象を選ぶ・Enter で送信・Shift+Enter で改行）";
input.setAttribute("aria-label", "Agent への指示");
const send = el("button", { width: "38px", height: "38px", flex: "none", display: "grid", placeItems: "center", padding: "0", border: "0", borderRadius: "9px", background: "#263842", color: "#fff", cursor: "pointer" });
send.type = "submit";
send.title = "Agent に送信";
send.setAttribute("aria-label", "Agent に送信");
send.innerHTML = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 16V4M5 9l5-5 5 5"/></svg>';
const status = el("div", { fontSize: "12px", color: "#607582", display: "none" });
status.setAttribute("role", "status");
row.append(input, send);
panel.append(chips, row, status);
document.body.append(panel);
// 右下の倍率ボタン（幅 176px・下から 72px まで）に重ならない。狭い画面では、その上に全幅で出す。
// textarea の案内文は text-overflow で省略されないので、入る幅まで縮めて「…」を付ける。
const measure = document.createElement("canvas").getContext("2d")!;
const hint = () => {
  const cs = getComputedStyle(input), room = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
  measure.font = cs.font;
  let text = HINT;
  while (text && measure.measureText(text + (text === HINT ? "" : "…")).width > room) text = text.slice(0, -1);
  input.placeholder = text === HINT ? HINT : text.trimEnd() + "…";
};
const place = () => {
  const wide = innerWidth >= 216 * 2 + 280;
  Object.assign(panel.style, { left: wide ? "216px" : "16px", right: wide ? "216px" : "16px", bottom: wide ? "24px" : "84px" });
  hint();
};
place();
window.addEventListener("resize", place);
const say = (text: string) => { status.textContent = text; status.style.display = text ? "block" : "none"; };
let sending = false;
// 書いていないあいだと送っている間は、送信ボタンを押せなくする。
const ready = () => {
  send.disabled = sending || !input.value.trim();
  Object.assign(send.style, { opacity: send.disabled ? "0.35" : "1", cursor: send.disabled ? "default" : "pointer" });
};
// 空のあいだは案内文を 1 行で切り、書き始めたら折り返して高さを合わせる。
const fit = () => {
  ready();
  input.style.whiteSpace = input.value ? "pre-wrap" : "nowrap";
  input.style.overflow = input.value ? "auto" : "hidden";
  input.style.height = "auto";
  if (input.value) input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
};

const showStatus = (s: Summary) => {
  if (s.id !== feedbackId && !sending) return;
  const previous = feedbackStatus.get(s.id), order = { queued: 0, received: 1, completed: 2 };
  if (previous && order[previous.status] > order[s.status]) s = previous;
  feedbackStatus.set(s.id, s);
  if (s.id !== feedbackId) return;
  say(s.status === "received" ? "Agent が受信しました" : s.status === "completed" ? "Agent が処理を完了しました" : "Agent の受信待ち");
  status.title = s.status === "queued" ? "チャットで Live Mode の指示を受信するよう Agent に伝えてください" : "";
};

/** 選んだ箱に印を付け直す。更新で消えた箱は選択から外す。 */
const mark = () => {
  for (const id of selected) if (!present.has(id)) selected.delete(id);
  for (const node of Array.from(root.querySelectorAll<SVGGElement>("[data-canvas-item]"))) {
    node.style.filter = selected.has(node.dataset.canvasItem!) ? "drop-shadow(0 0 2px #d08a00) drop-shadow(0 0 4px #d08a00)" : "";
  }
  chips.replaceChildren();
  chips.style.display = selected.size ? "flex" : "none";
  for (const id of selected) {
    const chip = el("button", { border: "1px solid #ead18c", background: "#fff7df", borderRadius: "999px", padding: "3px 10px", font: "12px system-ui, sans-serif", color: "#5a4a1c", cursor: "pointer" }, `${id} ×`);
    chip.type = "button";
    chip.setAttribute("aria-label", `${id} の選択を外す`);
    chip.addEventListener("click", () => { selected.delete(id); mark(); });
    chips.append(chip);
  }
};

// ビューアーはドラッグで動かすためポインターを捕まえるので、click ではなく押した位置と離した位置で判定する。
let press: { id: string | undefined; x: number; y: number; pointer: number } | undefined;
document.addEventListener("pointerdown", (e) => {
  const target = e.target as Element;
  press = e.button === 0 && root.contains(target) ? { id: target.closest<SVGGElement>("[data-canvas-item]")?.dataset.canvasItem, x: e.clientX, y: e.clientY, pointer: e.pointerId } : undefined;
}, true);
document.addEventListener("pointerup", (e) => {
  const p = press;
  press = undefined;
  if (!p?.id || p.pointer !== e.pointerId || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
  if (selected.has(p.id)) selected.delete(p.id); else selected.add(p.id);
  mark();
}, true);
// ビューアーが先に描き替えるので、その後で印を付け直す。
window.addEventListener("kumu-canvas", (event) => {
  const detail = (event as CustomEvent<{ canvas?: CanvasScene; canvasRevision?: string }>).detail;
  if (detail.canvas) {
    present = new Set([...detail.canvas.nodes, ...detail.canvas.groups].map((n) => n.id));
    canvasRevision = detail.canvasRevision;
  }
  mark();
});

input.addEventListener("keydown", (e) => {
  // Enter で送り、Shift+Enter で改行する。変換を確定する Enter は送らない（Safari は isComposing を外して keyCode 229 を返す）。
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); panel.requestSubmit(); }
});
input.addEventListener("input", fit);
panel.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (send.disabled) return;
  const prompt = input.value;
  sending = true;
  ready();
  try {
    const result = await api<Summary>("/api/live/feedback", { prompt, ids: [...selected], canvasRevision });
    feedbackId = result.id;
    if (input.value === prompt) input.value = "";
    fit();
    showStatus(result);
    for (const id of feedbackStatus.keys()) if (id !== feedbackId) feedbackStatus.delete(id);
  } catch (error) {
    say((error as Error).message);
  } finally {
    sending = false;
    ready();
  }
});

new EventSource("/events").addEventListener("feedback", (e) => showStatus(JSON.parse((e as MessageEvent).data) as Summary));
void api<{ feedback: Summary[] }>("/api/live/state").then((s) => {
  const last = s.feedback.at(-1);
  if (last && feedbackId === undefined && !sending) { feedbackId = last.id; showStatus(last); }
}).catch(() => {});
mark();
ready();
