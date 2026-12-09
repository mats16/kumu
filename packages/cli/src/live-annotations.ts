import { btn, el, parseSvg, type CompareItem } from "./compare-ui.ts";
import type { Annotations, Point } from "./live-feedback.ts";

/** 比較中の案を固定し、ページ座標のコメントと線をまとめて送る。 */
export function mountAnnotations(item: CompareItem, prompt: string, send: (annotations: Annotations, prompt: string) => Promise<void>, close: () => void): { destroy(): void } {
  const annotations: Annotations = { comments: [], strokes: [] };
  const root = el("div", { position: "fixed", inset: "0", zIndex: "9996", background: "#e8e9e5", color: "#f8fafc", display: "flex", flexDirection: "column", font: "13px system-ui, sans-serif" });
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "コメント・手書きで指示");
  root.setAttribute("aria-modal", "true");
  const controls = el("div", { display: "flex", gap: "12px", padding: "12px 16px", margin: "16px 20px 0", borderRadius: "14px", background: "#202225", flexWrap: "wrap", alignItems: "center" });
  const undo = btn("最後の線を消す", () => { annotations.strokes.pop(); draw(); });
  const status = el("span", { color: "#fbbf24" });
  status.setAttribute("role", "status");
  const cancel = btn("比較に戻る (Esc)", close);
  const submit = btn("Agent に送信", () => {
    const blank = annotations.comments.findIndex((c) => !c.text.trim());
    if (blank >= 0) {
      status.textContent = `コメント ${blank + 1} に指示を入力するか、削除してください`;
      comments.querySelector<HTMLTextAreaElement>(`textarea[aria-label="コメント ${blank + 1}"]`)?.focus();
      return;
    }
    submit.disabled = true;
    status.textContent = "送信中…";
    const payload = { comments: annotations.comments, strokes: annotations.strokes };
    void send(payload, note.value).then(close).catch((e) => { status.textContent = (e as Error).message; submit.disabled = false; });
  }, true);
  controls.append(el("span", { fontSize: "10px", letterSpacing: "1.6px", color: "#d9bd82", fontWeight: "700" }, "KUMU / ANNOTATE"), el("strong", { fontSize: "13px", fontWeight: "500", flex: "1" }, item.label), cancel);
  const body = el("div", { display: "flex", alignItems: "center", justifyContent: "center", flex: "1", gap: "24px", flexWrap: "wrap", padding: "24px clamp(16px, 3vw, 48px)", overflow: "auto", minHeight: "0" });
  const frame = el("div", { position: "relative", flex: "1 1 500px", maxWidth: "min(1200px, calc((100dvh - 220px) * 16 / 9))", background: "white", touchAction: "none", cursor: "crosshair", borderRadius: "3px", boxShadow: "0 18px 48px #2025201a, 0 1px 4px #2025201a" });
  frame.dataset.liveAnnotation = "";
  const svg = parseSvg(item.svg);
  const vb = svg.viewBox.baseVal;
  const w = vb.width || 960, h = vb.height || 540;
  frame.style.aspectRatio = `${w} / ${h}`;
  frame.append(svg);
  const ns = "http://www.w3.org/2000/svg";
  const overlay = document.createElementNS(ns, "svg");
  overlay.setAttribute("viewBox", `0 0 ${w} ${h}`);
  Object.assign(overlay.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });
  frame.append(overlay);
  const side = el("div", { flex: "0 1 260px", display: "flex", flexDirection: "column", gap: "12px", minWidth: "220px", padding: "18px", background: "#202225", borderRadius: "14px", boxShadow: "0 8px 24px #20252015", maxHeight: "min(65dvh, 600px)", overflowY: "auto" });
  const note = el("textarea", { minHeight: "46px", maxHeight: "120px", resize: "vertical", padding: "10px 12px", font: "13px system-ui", color: "#edeee7", background: "#151719", border: "1px solid #ffffff12", borderRadius: "9px", flex: "1", minWidth: "180px", boxSizing: "border-box" });
  note.placeholder = "全体への指示（任意）";
  note.setAttribute("aria-label", "全体への指示");
  note.value = prompt;
  note.maxLength = 8000;
  const comments = el("div", { display: "flex", flexDirection: "column", gap: "10px" });
  const empty = el("div", { color: "#8d938c", fontSize: "12px", lineHeight: "1.8", padding: "6px 0" }, "伝えたい場所をクリックして、コメントを追加。ドラッグすると線を描けます。");
  side.append(el("strong", { fontSize: "12px", fontWeight: "500" }, "コメント"), empty, comments);
  body.append(frame, side);
  const footer = el("div", { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", margin: "0 20px 18px", padding: "12px", background: "#202225", borderRadius: "16px", boxShadow: "0 12px 32px #1b1c1f22" });
  footer.append(undo, note, submit, status);
  root.append(controls, body, footer);
  document.body.append(root);
  cancel.focus();

  function draw(): void {
    overlay.replaceChildren();
    for (const line of annotations.strokes) {
      const poly = document.createElementNS(ns, "polyline");
      poly.setAttribute("points", line.map((p) => `${p.x * w},${p.y * h}`).join(" "));
      for (const [key, value] of Object.entries({ fill: "none", stroke: "#e11d48", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round" })) poly.setAttribute(key, value);
      overlay.append(poly);
    }
    annotations.comments.forEach((p, i) => {
      const circle = document.createElementNS(ns, "circle");
      for (const [k, v] of Object.entries({ cx: String(p.x * w), cy: String(p.y * h), r: "10", fill: "#facc15", stroke: "#111827" })) circle.setAttribute(k, v);
      const text = document.createElementNS(ns, "text");
      for (const [k, v] of Object.entries({ x: String(p.x * w), y: String(p.y * h + 4), "text-anchor": "middle", "font-size": "12", fill: "#111827" })) text.setAttribute(k, v);
      text.textContent = String(i + 1);
      overlay.append(circle, text);
    });
  }
  function renderComments(): void {
    comments.replaceChildren();
    empty.style.display = annotations.comments.length ? "none" : "block";
    annotations.comments.forEach((comment, i) => {
      const row = el("div", { display: "flex", gap: "8px", alignItems: "flex-start" });
      const input = el("textarea", { width: "100%", minWidth: "0", boxSizing: "border-box", minHeight: "70px", padding: "10px", border: "1px solid #ffffff12", borderRadius: "8px", resize: "vertical", color: "#eceee6", background: "#17191b", font: "12px/1.6 system-ui" });
      input.placeholder = `${i + 1}: この場所への指示`;
      input.setAttribute("aria-label", `コメント ${i + 1}`);
      input.maxLength = 4000;
      input.value = comment.text;
      input.oninput = () => { comment.text = input.value; };
      const remove = btn("×", () => { annotations.comments.splice(i, 1); renderComments(); draw(); });
      remove.setAttribute("aria-label", `コメント ${i + 1} を削除`);
      Object.assign(remove.style, { padding: "2px 5px", border: "0", background: "transparent", color: "#8d938c" });
      row.append(el("span", { background: "#e5c879", color: "#29271e", borderRadius: "50%", minWidth: "19px", height: "19px", textAlign: "center", lineHeight: "19px", fontSize: "10px", marginTop: "8px" }, String(i + 1)), input, remove);
      comments.append(row);
    });
  }
  let gesture: { id: number; startX: number; startY: number; points: Point[]; drawing: boolean } | null = null;
  const point = (e: PointerEvent): Point => {
    const rect = frame.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) };
  };
  frame.onpointerdown = (e) => {
    if (e.button !== 0 || gesture || submit.disabled) return;
    e.preventDefault();
    frame.setPointerCapture(e.pointerId);
    gesture = { id: e.pointerId, startX: e.clientX, startY: e.clientY, points: [point(e)], drawing: false };
  };
  frame.onpointermove = (e) => {
    if (!gesture || e.pointerId !== gesture.id) return;
    if (!gesture.drawing && Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) > 4) {
      if (annotations.strokes.length >= 100) { status.textContent = "手書きは 100 本までです"; return; }
      gesture.drawing = true;
      annotations.strokes.push(gesture.points);
    }
    if (gesture.drawing && gesture.points.length < 2000) { gesture.points.push(point(e)); draw(); }
  };
  frame.onpointerup = (e) => {
    if (!gesture || gesture.id !== e.pointerId) return;
    if (!gesture.drawing && annotations.comments.length < 50) {
      annotations.comments.push({ ...point(e), text: "" });
      renderComments();
      comments.querySelector<HTMLTextAreaElement>("div:last-child textarea")?.focus();
      draw();
    }
    gesture = null;
  };
  frame.onpointercancel = () => { if (gesture?.drawing) annotations.strokes.pop(); gesture = null; draw(); };
  frame.onclick = (e) => { e.preventDefault(); e.stopPropagation(); };
  return { destroy() { root.remove(); } };
}
