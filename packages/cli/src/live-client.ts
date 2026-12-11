// kumu live のブラウザークライアント。スライドの編集画面（左にページの一覧、中央に選んだページ、右に要素の案・指示・点検）を作る。
// 埋め込まれた index.html のビューアー（#kumu-root）は隠し、スライドショーのときだけ全画面で見せる。
// 要素を選ぶと案を出し、中央のページで見比べてソースに反映（Accept）・元に戻す（Undo）・Agent への指示ができる。
import type { SceneDeck, SceneDiagnostic } from "@kumu/core/scene";
import { createRenderer } from "@kumu/slides-render/renderer";
import { loadWebFonts } from "@kumu/slides-render/webfonts";
import { addTargetHighlight, btn, el, lintBadge, parseSvg, type CompareData, type CompareItem } from "./compare-ui.ts";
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
  elements: string[];
};
type VariantsResponse = CompareData & { baseHash: string; proposalId?: string };
type LiveState = { canUndo: boolean; undoId?: string; undoFile?: string; proposalId?: string; feedback?: { id: string; status: string }[] };

/** 案の書体も、ページと同じく Google Fonts から読む（案で初めて使う書体・字もそろえてから見せる） */
async function loadVariantFonts(svgs: string[]): Promise<void> {
  const need = new Map<string, Set<string>>();
  for (const svg of svgs) {
    for (const span of Array.from(new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("tspan[font-family]"))) {
      const key = `${span.getAttribute("font-family")!.replace(/^["']|["']$/g, "")}:${span.getAttribute("font-weight") ?? "400"}`;
      const chars = need.get(key) ?? new Set<string>();
      for (const c of span.textContent ?? "") chars.add(c);
      need.set(key, chars);
    }
  }
  await loadWebFonts(need).catch(() => {}); // 取れない書体はブラウザーの代わりの書体で描く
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

function hashPage(): number {
  const m = /^#p(\d+)$/.exec(location.hash);
  return m ? Number(m[1]) - 1 : 0;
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

const diagnosticLine = (d: { severity: string; rule: string; message: string; where?: string }): string =>
  `${d.severity === "error" ? "要修正" : "要確認"} [${d.rule}] ${d.message}${d.where ? `（${d.where}）` : ""}`;

function boot(): void {
  const viewerRoot = document.getElementById("kumu-root"), dataNode = document.getElementById("kumu-data");
  if (!viewerRoot || !dataNode) return;
  const data = JSON.parse(dataNode.textContent!) as { deck: SceneDeck; images: Record<string, string>; diagnostics: SceneDiagnostic[] };
  const deck = data.deck, count = deck.pages.length, ratio = `${deck.pageSize.w} / ${deck.pageSize.h}`;
  // ビューアーと同じく、書体は Google Fonts から読む（live の index.html は書体を埋め込まない）
  const renderer = createRenderer({ resolveImage: (u) => data.images[u] ?? null });
  viewerRoot.style.display = "none";

  let page = Math.max(0, Math.min(count - 1, hashPage()));
  let inspect: InspectResponse | null = null;
  let proposal: VariantsResponse | null = null;
  let pendingProposal: { proposalId?: string } | null = null;
  let selectionUpdates = Promise.resolve();
  let active = 0;
  let loading = false;
  // 案を待つ間も、選んだ要素の枠と名前を見せる
  let picked: { file: string; pointer: string; page: number } | null = null;
  let highlight = true;
  let detailsOpen = false;
  let showing = false;
  let ticket = 0;
  let annotations: { destroy(): void } | null = null;
  let feedbackId: string | undefined;
  const feedbackStates = new Map<string, string>();
  const onPage = <T extends { page: number }>(target: T | null): T | null => target?.page === page + 1 ? target : null;
  const currentProposal = (): VariantsResponse | null => onPage(proposal);
  const items = (): CompareItem[] => {
    const selected = currentProposal();
    return selected ? [selected.original, ...selected.variants] : [];
  };

  // ---- 骨組み: 上の帯、左のページ一覧、中央のページ、右の欄 ----
  const app = el("div", {
    position: "fixed", inset: "0", display: "grid", gridTemplateColumns: "196px minmax(0, 1fr) 340px", gridTemplateRows: "52px minmax(0, 1fr)",
    background: "#e8e9e5", color: "#e5e7eb", font: "13px/1.45 system-ui, -apple-system, sans-serif",
  });
  const top = el("header", { gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: "12px", padding: "0 12px 0 18px", background: "#202225", borderBottom: "1px solid #ffffff0d", minWidth: "0" });
  const undoBtn = btn("元に戻す (Undo)", () => void runUndo(undoId));
  undoBtn.style.display = "none";
  let undoId: string | undefined;
  // Google スライドと同じく、ボタンの右の ▾ に開始の仕方を並べる。既定はウィンドウの中、全画面はメニューから
  const showBtn = btn("▶ スライドショー", () => startShow(false), true);
  showBtn.title = "ウィンドウの中でスライドショーを開始（⌘/Ctrl + Enter）。Esc で編集画面に戻る";
  const showMore = btn("▾", () => setShowMenu(showMenu.style.display === "none"), true);
  showMore.setAttribute("aria-label", "スライドショーの開始の仕方");
  showMore.setAttribute("aria-haspopup", "menu");
  Object.assign(showBtn.style, { borderRadius: "9px 0 0 9px" });
  Object.assign(showMore.style, { borderRadius: "0 9px 9px 0", borderLeft: "1px solid #b89a52", padding: "9px 10px" });
  const showMenu = el("div", { display: "none", position: "absolute", right: "0", top: "calc(100% + 6px)", zIndex: "20", minWidth: "340px", padding: "6px 0", background: "#2a2c30", border: "1px solid #ffffff14", borderRadius: "10px", boxShadow: "0 12px 32px #0006" });
  showMenu.setAttribute("role", "menu");
  const showItem = (title: string, detail: string, key: string, full: boolean): HTMLButtonElement => {
    const b = el("button", { display: "flex", alignItems: "flex-start", gap: "12px", width: "100%", padding: "10px 16px", border: "0", background: "transparent", color: "#f1f1ec", font: "inherit", textAlign: "left", cursor: "pointer" });
    b.type = "button";
    b.setAttribute("role", "menuitem");
    const text = el("div", { flex: "1" });
    text.append(el("div", { fontSize: "13px" }, title), el("div", { fontSize: "11px", color: "#a3a69f", marginTop: "2px" }, detail));
    b.append(text, el("span", { fontSize: "11px", color: "#a3a69f", whiteSpace: "nowrap", paddingTop: "2px" }, key));
    b.addEventListener("click", () => { setShowMenu(false); startShow(full); });
    b.addEventListener("pointerenter", () => { b.style.background = "#ffffff10"; });
    b.addEventListener("pointerleave", () => { b.style.background = "transparent"; });
    return b;
  };
  showMenu.append(
    showItem("ウィンドウの中で開始", "編集画面の代わりにスライドを表示する", "⌘/Ctrl+Enter", false),
    showItem("全画面で開始", "画面全体にスライドを表示する（Esc で戻る）", "", true),
  );
  function setShowMenu(open: boolean): void {
    showMenu.style.display = open ? "block" : "none";
    showMore.setAttribute("aria-expanded", String(open));
  }
  document.addEventListener("pointerdown", (e) => { if (!showGroup.contains(e.target as Node)) setShowMenu(false); });
  const showGroup = el("div", { position: "relative", display: "flex" });
  showGroup.append(showBtn, showMore, showMenu);
  top.append(
    el("span", { fontSize: "10px", color: "#d9bd82", letterSpacing: "1.6px", fontWeight: "700", whiteSpace: "nowrap" }, "KUMU / LIVE"),
    el("strong", { fontSize: "13px", color: "#f1f1ec", fontWeight: "500", flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, deck.title),
    undoBtn, showGroup,
  );

  const rail = el("nav", { overflowY: "auto", padding: "14px 12px 14px 6px", background: "#1b1c1f", display: "flex", flexDirection: "column", gap: "12px" });
  rail.setAttribute("aria-label", "ページの一覧");
  const thumbs = deck.pages.map((_, i) => {
    const b = el("button", { display: "flex", gap: "6px", alignItems: "flex-start", padding: "0", border: "0", background: "transparent", color: "#8d918c", cursor: "pointer", font: "inherit", textAlign: "left", flex: "none" });
    b.type = "button";
    b.setAttribute("aria-label", `ページ ${i + 1}`);
    const frame = el("div", { position: "relative", flex: "1", aspectRatio: ratio, background: "#fff", borderRadius: "3px", overflow: "hidden", outline: "2px solid transparent", outlineOffset: "2px" });
    const ds = data.diagnostics.filter((d) => d.page === i + 1);
    if (ds.length) {
      const errors = ds.filter((d) => d.severity === "error").length;
      const dot = el("span", { position: "absolute", right: "3px", top: "3px", minWidth: "14px", height: "14px", padding: "0 3px", boxSizing: "border-box", borderRadius: "7px", background: errors ? "#b91c1c" : "#a16207", color: "#fff", font: "700 9px/14px system-ui, sans-serif", textAlign: "center" }, String(ds.length));
      dot.title = errors ? `要修正 ${errors}・要確認 ${ds.length - errors}` : `要確認 ${ds.length}`;
      frame.append(dot);
    }
    b.append(el("span", { width: "18px", textAlign: "right", fontSize: "11px", flex: "none" }, String(i + 1)), frame);
    b.addEventListener("click", () => go(i));
    rail.append(b);
    return { b, frame };
  });

  const stage = el("main", { position: "relative", display: "flex", flexDirection: "column", minWidth: "0", minHeight: "0", padding: "16px 24px", gap: "10px" });
  // 重ねて出す（案を切り替えてもページが動かない）
  const banner = el("div", { position: "absolute", top: "12px", left: "50%", transform: "translateX(-50%)", zIndex: "1", display: "none", alignItems: "center", gap: "10px", padding: "7px 12px", borderRadius: "9px", background: "#36352ce6", color: "#f0d58c", fontSize: "12px", whiteSpace: "nowrap" });
  banner.setAttribute("role", "status");
  const area = el("div", { flex: "1", minHeight: "0", display: "flex", alignItems: "center", justifyContent: "center", containerType: "size" });
  const canvas = el("div", { position: "relative", width: `min(100cqw, calc(100cqh * ${deck.pageSize.w} / ${deck.pageSize.h}))`, aspectRatio: ratio, background: "#fff", boxShadow: "0 18px 48px #2025201a, 0 1px 4px #2025201a", cursor: "pointer" });
  const hoverBox = el("div", { position: "absolute", pointerEvents: "none", display: "none", border: "2px solid #3b82f6", background: "rgba(59,130,246,0.08)", borderRadius: "3px", boxSizing: "border-box" });
  const hoverTag = el("div", { position: "absolute", left: "-2px", bottom: "100%", marginBottom: "3px", padding: "1px 7px", borderRadius: "4px", background: "#1e3a8a", color: "#fff", font: "600 11px system-ui, sans-serif", whiteSpace: "nowrap" });
  hoverBox.append(hoverTag);
  canvas.append(hoverBox);
  area.append(canvas);
  const notes = el("div", { flex: "none", maxHeight: "20%", overflow: "auto", padding: "8px 14px", background: "#fff", color: "#3c4043", borderRadius: "8px", whiteSpace: "pre-wrap", fontSize: "12px" });
  notes.setAttribute("aria-label", "ノート");
  stage.append(area, notes, banner);

  const side = el("aside", { overflowY: "auto", background: "#202225", borderLeft: "1px solid #ffffff0d", padding: "16px", display: "flex", flexDirection: "column", gap: "14px", minHeight: "0" });

  const toast = el("div", {
    position: "fixed", left: "50%", bottom: "20px", transform: "translateX(-50%)", zIndex: "9999",
    display: "none", alignItems: "center", gap: "10px", padding: "10px 14px", borderRadius: "8px",
    background: "#1f2937", border: "1px solid #374151", color: "#f9fafb",
    font: "12px system-ui, sans-serif", boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
  });
  // 編集画面のリンクは要素やページを選ぶために使い、移動はスライドショーだけで行う
  app.addEventListener("click", (e) => {
    if (e.target instanceof Element && e.target.closest("a")) e.preventDefault();
  }, true);
  app.append(top, rail, stage, side);
  document.body.append(app, toast);

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function showToast(message: string, action?: { label: string; onClick: () => void }, isError = false): void {
    if (toastTimer) clearTimeout(toastTimer);
    toast.replaceChildren(el("span", { color: isError ? "#fca5a5" : "#f9fafb" }, message));
    toast.style.borderColor = isError ? "#991b1b" : "#374151";
    if (action) toast.append(btn(action.label, action.onClick, true));
    const close = el("button", { padding: "2px 6px", border: "0", background: "transparent", color: "#9ca3af", cursor: "pointer", fontSize: "13px" }, "×");
    close.type = "button";
    close.addEventListener("click", () => { toast.style.display = "none"; });
    toast.append(close);
    toast.style.display = "flex";
    toastTimer = setTimeout(() => { toast.style.display = "none"; }, action ? 15_000 : 5_000);
  }

  // ---- 中央のページ ----
  let slide: SVGSVGElement | null = null;
  /** 案を出したページでは、比べる案どうしを同じ描き方（サーバーの SVG）で見せる */
  const shownItem = (): CompareItem | undefined => items()[active];
  function renderStage(): void {
    const item = shownItem(), rendered = renderer.renderPage(deck, page);
    const svg = parseSvg(item ? item.svg : rendered.svg);
    slide?.remove();
    canvas.prepend(svg);
    slide = svg;
    boxes = null;
    loadElements();
    const target = onPage(proposal) ?? onPage(inspect) ?? onPage(picked);
    if (highlight && target) addTargetHighlight(svg, target.pointer, target.file);
    hoverBox.style.display = "none";
    canvas.style.cursor = item && active > 0 ? "default" : "pointer";
    banner.replaceChildren();
    banner.style.display = item && active > 0 ? "flex" : "none";
    if (item && active > 0) banner.append(el("span", {}, `案 ${active}「${item.label}」を表示中（採用するまでソースは変わらない）`), btn("元の状態 (0)", () => select(0)));
    notes.textContent = rendered.notes;
    notes.style.display = rendered.notes ? "block" : "none";
    thumbs.forEach((t, i) => {
      t.frame.style.outlineColor = i === page ? "#d8bd78" : "transparent";
      t.b.style.color = i === page ? "#f0d58c" : "#8d918c";
      t.b.setAttribute("aria-current", String(i === page));
    });
  }
  function go(i: number): void {
    if (!count) return;
    page = Math.max(0, Math.min(count - 1, i));
    history.replaceState(null, "", `#p${page + 1}`);
    renderStage();
    thumbs[page]!.b.scrollIntoView({ block: "nearest" });
    // 一覧にフォーカスがあれば表示中のページへ移す（前のページに枠が残らない）
    if (thumbs.some((t) => t.b === document.activeElement)) thumbs[page]!.b.focus({ preventScroll: true });
    renderSide();
  }

  function hitTarget(target: EventTarget | null): { file: string; pointer: string; root: boolean } | null {
    if (!(target instanceof Element) || !slide || !slide.contains(target)) return null;
    const node = target.closest("[data-kumu-path]");
    if (!node) return null;
    const file = node.getAttribute("data-kumu-file") || slide.getAttribute("data-kumu-file") || "";
    return file ? { file, pointer: node.getAttribute("data-kumu-path") ?? "", root: node === slide } : null;
  }
  // グラフの棒などのデータの行にも場所が付くので、ファイルの要素（type を持つオブジェクト）の場所を聞いておき、指した所をいちばん近い要素に上げる
  const elementsOf = new Map<string, Set<string> | undefined>();
  type Box = { file: string; pointer: string; x0: number; y0: number; x1: number; y1: number };
  let boxes: Box[] | null = null;
  function loadElements(): void {
    if (!slide) return;
    const files = new Set([slide.getAttribute("data-kumu-file") ?? "", ...Array.from(slide.querySelectorAll("[data-kumu-file]"), (n) => n.getAttribute("data-kumu-file") ?? "")]);
    for (const file of files) {
      if (!file || elementsOf.has(file)) continue;
      elementsOf.set(file, undefined);
      void api<InspectResponse>(`/api/live/inspect?file=${encodeURIComponent(file)}&pointer=&page=${page + 1}`)
        .then((r) => { elementsOf.set(file, new Set(r.elements)); boxes = null; }, () => { if (!elementsOf.get(file)) elementsOf.delete(file); });
    }
  }
  function snap(file: string, pointer: string): string {
    const set = elementsOf.get(file);
    if (!set) return pointer;
    for (let p = pointer; ; p = p.slice(0, p.lastIndexOf("/"))) {
      if (set.has(p) || !p) return p;
    }
  }
  /** 要素ごとの枠（ページの幅・高さに対する割合。窓の大きさが変わっても使える） */
  function elementBoxes(): Box[] {
    if (boxes || !slide) return boxes ?? [];
    const c = canvas.getBoundingClientRect(), root = slide.getAttribute("data-kumu-file") ?? "", seen = new Set<string>();
    boxes = [];
    for (const n of Array.from(slide.querySelectorAll("[data-kumu-path]"))) {
      const file = n.getAttribute("data-kumu-file") || root, set = elementsOf.get(file);
      if (!set) continue;
      // row のように自分の図形を持たない要素も、すき間で選べるよう候補に入れる
      for (let pointer = snap(file, n.getAttribute("data-kumu-path") ?? ""); ; pointer = pointer.slice(0, pointer.lastIndexOf("/"))) {
        if (set.has(pointer) && !seen.has(`${file}#${pointer}`)) {
          seen.add(`${file}#${pointer}`);
          const r = unionClientRect(slide, pointer, file);
          if (r) boxes.push({ file, pointer, x0: (r.left - c.left) / c.width, y0: (r.top - c.top) / c.height, x1: (r.right - c.left) / c.width, y1: (r.bottom - c.top) / c.height });
        }
        if (!pointer) break;
      }
    }
    return boxes;
  }
  // 案を見ている間は、その案の中の要素を選ばせない（選んだ所がソースにない）
  const pickable = (): boolean => !(shownItem() && active > 0);
  /** 図形の上なら、その図形のいちばん近い要素。図形のないすき間なら、その点を含むいちばん小さい要素。どちらもなければページ */
  function pick(e: MouseEvent): { file: string; pointer: string; root: boolean } | null {
    if (!pickable()) return null;
    const hit = hitTarget(e.target);
    if (hit && !hit.root) return { ...hit, pointer: snap(hit.file, hit.pointer) };
    const c = canvas.getBoundingClientRect(), x = (e.clientX - c.left) / c.width, y = (e.clientY - c.top) / c.height;
    const area = (b: Box): number => (b.x1 - b.x0) * (b.y1 - b.y0);
    let best: Box | undefined;
    for (const b of elementBoxes()) if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && (!best || area(b) < area(best))) best = b;
    return best ? { file: best.file, pointer: best.pointer, root: false } : hit;
  }
  canvas.addEventListener("pointermove", (e) => {
    const hit = pick(e);
    const rect = hit && elementsOf.get(hit.file) && !hit.root && slide ? unionClientRect(slide, hit.pointer, hit.file) : null;
    if (!hit || !rect) { hoverBox.style.display = "none"; return; }
    const c = canvas.getBoundingClientRect();
    Object.assign(hoverBox.style, { display: "block", left: `${rect.left - c.left}px`, top: `${rect.top - c.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    hoverTag.textContent = `${hit.file.split(/[\\/]/).pop() ?? hit.file}#${hit.pointer}`;
  });
  canvas.addEventListener("pointerleave", () => { hoverBox.style.display = "none"; });
  canvas.addEventListener("click", (e) => {
    const hit = pick(e);
    if (hit) void openTarget(hit.file, hit.pointer, page + 1);
  });

  // ---- 右の欄 ----
  const note = el("textarea", {
    minHeight: "64px", resize: "vertical", padding: "9px 12px", borderRadius: "9px", border: "1px solid #ffffff12", background: "#151719",
    color: "#edeee7", font: "12px/1.5 system-ui, sans-serif", width: "100%", boxSizing: "border-box",
  });
  note.placeholder = "表示中の案への指示（Enter で送信、Shift+Enter で改行）";
  note.setAttribute("aria-label", "Agent への指示");
  note.maxLength = 8000;
  const sendNote = btn("指示を送信 ↗", () => void sendText(), true);
  sendNote.setAttribute("aria-label", "Agent に送信");
  const feedbackStatus = el("span", { fontSize: "11px", color: "#d9bd82" });
  feedbackStatus.setAttribute("role", "status");
  note.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void sendText(); } });
  let cards: HTMLButtonElement[] = [];
  const actions = el("div", { display: "flex", flexDirection: "column", gap: "8px" });

  const icon = (d: string, size: number): SVGSVGElement => {
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    Object.assign(svg.style, { width: `${size}px`, height: `${size}px`, flex: "none" });
    for (const [k, v] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
    svg.append(path);
    return svg;
  };
  // Google スライドの右の欄と同じく、アイコン・名前・閉じるボタンを 1 行に並べ、下を線で区切る
  const panelHead = (d: string, title: string, onClose?: () => void): HTMLElement => {
    const head = el("div", { display: "flex", alignItems: "center", gap: "10px", margin: "-16px -16px 0", padding: "12px 10px 12px 16px", borderBottom: "1px solid #ffffff14", minHeight: "36px" });
    const mark = icon(d, 22);
    mark.style.color = "#e8b84a";
    head.append(mark, el("div", { flex: "1", minWidth: "0", fontSize: "16px", fontWeight: "500", color: "#f1f1ec", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, title));
    if (onClose) {
      const x = el("button", { display: "flex", alignItems: "center", justifyContent: "center", width: "36px", height: "36px", padding: "0", border: "0", borderRadius: "18px", background: "transparent", color: "#c9ccc6", cursor: "pointer" });
      x.type = "button";
      x.title = "閉じる (Esc)";
      x.setAttribute("aria-label", "閉じる (Esc)");
      x.append(icon("M6 6l12 12M18 6L6 18", 20));
      x.addEventListener("click", onClose);
      x.addEventListener("pointerenter", () => { x.style.background = "#ffffff12"; });
      x.addEventListener("pointerleave", () => { x.style.background = "transparent"; });
      head.append(x);
    }
    return head;
  };
  const section = (text: string, hint?: string): HTMLElement => {
    const h = el("div", { display: "flex", alignItems: "baseline", gap: "8px", flexWrap: "wrap", marginTop: "4px" });
    h.append(el("div", { fontSize: "13px", fontWeight: "500", color: "#e5e7eb" }, text));
    if (hint) h.append(el("span", { fontSize: "11px", color: "#8d918c" }, hint));
    return h;
  };
  function spinner(text: string): HTMLElement {
    const box = el("div", { display: "flex", alignItems: "center", justifyContent: "center", gap: "10px", minHeight: "120px", borderRadius: "9px", border: "1px dashed #ffffff1f", color: "#a3a69f", fontSize: "12px" });
    box.setAttribute("role", "status");
    const ring = el("span", { width: "16px", height: "16px", borderRadius: "50%", border: "2px solid #ffffff26", borderTopColor: "#e8b84a", boxSizing: "border-box", flex: "none" });
    // CSP で @keyframes を書けないので、Web Animations で回す
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) ring.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: 800, iterations: Infinity });
    box.append(ring, el("span", {}, text));
    return box;
  }
  /** 点検の結果を案の画像の右上に重ねる（案の名前に行を空ける）。指摘がなければチェックの印だけ */
  function lintMark(item: CompareItem, isOriginal: boolean): HTMLElement {
    const badge = lintBadge(item, isOriginal);
    const corner = { position: "absolute", top: "4px", right: "4px", boxShadow: "0 1px 3px #0006" };
    if (item.errors || item.warnings) {
      Object.assign(badge.style, corner, { fontSize: "10px", padding: "1px 6px", borderRadius: "5px" });
      return badge;
    }
    const ok = el("span", { ...corner, display: "flex", alignItems: "center", justifyContent: "center", width: "18px", height: "18px", borderRadius: "50%", background: "#188038", color: "#fff" });
    ok.title = badge.textContent ?? "";
    ok.setAttribute("aria-label", ok.title);
    const check = icon("M5 12l4 4 10-10", 12);
    check.querySelector("path")!.setAttribute("stroke-width", "3");
    ok.append(check);
    return ok;
  }
  const PAGE_ICON = "M7 3h7l5 5v13H7zM14 3v5h5", ELEMENT_ICON = "M4 4l7 17 2.5-7.5L21 11z";
  function renderSide(): void {
    side.replaceChildren();
    cards = [];
    const selected = loading ? null : currentProposal();
    const info = onPage(inspect), pending = loading ? onPage(picked) : null;
    const shown = selected ?? info;
    // 案を待つ間も、名前・コピー・パンくずは同じ形で先に出し、案の場所だけを読み込み中にする
    const name = shown?.target ?? (pending && `${pending.file.split(/[\\/]/).pop()}#${pending.pointer}`);
    if (!name) {
      const ds = data.diagnostics.filter((d) => d.page === page + 1 || d.page === 0);
      side.append(
        panelHead(PAGE_ICON, `ページ ${page + 1} / ${count}`),
        el("div", { color: "#a3a69f", fontSize: "12px" }, "ページの要素をクリックすると選べます。選んだ要素の案を見比べ、反映したり、Agent に指示を送ったりできます。"),
        section(`点検 ${ds.length}`),
        el("pre", { margin: "0", fontSize: "11px", color: "#cbd5e1", whiteSpace: "pre-wrap" }, ds.map(diagnosticLine).join("\n") || "指摘なし"),
      );
      return;
    }
    const head = el("div", { display: "flex", alignItems: "center", gap: "8px" });
    const code = el("code", { flex: "1", minWidth: "0", color: "#d4d6d0", fontSize: "11px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, name);
    code.title = name;
    const copy = btn("コピー", () => void navigator.clipboard?.writeText(name).then(() => showToast(`コピー: ${name}`), () => showToast(name)));
    head.append(code, copy);
    side.append(panelHead(ELEMENT_ICON, selected?.title ?? "選択中の要素", closeSelection), head);
    if (info?.ancestors.length) {
      const scope = el("div", { display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" });
      info.ancestors.forEach((a, i) => {
        if (i) scope.append(el("span", { color: "#5f635f" }, "›"));
        const b = btn(a.label, () => { if (onPage(inspect) === info) void openTarget(info.file, a.pointer, info.page); });
        Object.assign(b.style, { padding: "4px 8px", fontSize: "11px" });
        if (a.pointer === info.pointer) b.style.borderColor = "#d8bd78";
        scope.append(b);
      });
      side.append(scope);
    }
    if (loading) {
      side.append(section("案"), spinner("代替案を用意しています…"));
      return;
    }
    if (!selected) {
      side.append(section("案"), el("div", { color: "#fca5a5", fontSize: "12px" }, info?.reason ?? "この要素は編集できない"));
      return;
    }
    const grid = el("div", { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" });
    cards = items().map((item, idx) => {
      const card = el("button", { display: "flex", flexDirection: "column", gap: "6px", padding: "6px", borderRadius: "9px", border: "2px solid #2e333c", background: "#1d2026", color: "#e5e7eb", cursor: "pointer", textAlign: "left", font: "inherit", minWidth: "0" });
      card.type = "button";
      card.title = item.description || item.label;
      const thumb = el("div", { position: "relative", width: "100%", aspectRatio: ratio, background: "#fff", borderRadius: "3px", overflow: "hidden" });
      thumb.append(parseSvg(item.svg), lintMark(item, idx === 0));
      card.append(thumb, el("span", { fontSize: "11px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, `${idx} ${idx === 0 ? "元の状態" : item.label}`));
      card.addEventListener("click", () => select(idx));
      grid.append(card);
      return card;
    });
    side.append(section(`案 ${selected.variants.length}`, "0〜9・[ ] で切り替え、H で選択範囲"), grid);
    if (selected.rejected?.length) {
      const box = el("div", { padding: "8px 10px", borderRadius: "8px", background: "#2a1b1b", border: "1px solid #7f1d1d", fontSize: "11px", color: "#fecaca" });
      box.append(el("div", { fontWeight: "600", color: "#fca5a5" }, `組めないため除いた案 ${selected.rejected.length}`));
      for (const r of selected.rejected) box.append(el("div", {}, `• ${r.id} (${r.label}): ${r.error}`));
      side.append(box);
    }
    const send = el("div", { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" });
    send.append(sendNote, feedbackStatus);
    side.append(actions, section("Agent への指示"), note, send);
    renderActions();
  }
  function renderActions(): void {
    cards.forEach((c, i) => { c.style.borderColor = i === active ? "#d8bd78" : "#2e333c"; c.setAttribute("aria-pressed", String(i === active)); });
    if (cards.some((c) => c === document.activeElement)) cards[active]?.focus({ preventScroll: true });
    actions.replaceChildren();
    const item = items()[active];
    if (!item) return;
    const row = el("div", { display: "flex", gap: "6px", flexWrap: "wrap" });
    if (active > 0) row.append(btn("この案を採用", () => void adopt(item), true));
    row.append(btn("コメント・手書き", () => annotate(item)), btn(detailsOpen ? "詳細を閉じる" : "詳細", () => { detailsOpen = !detailsOpen; renderActions(); }));
    actions.append(el("div", { fontSize: "12px", color: "#c9ccc6" }, item.description || (active === 0 ? "現在のソース" : item.label)), row);
    if (detailsOpen) {
      const pre = (text: string, color: string) => el("pre", { margin: "0", fontSize: "11px", color, whiteSpace: "pre-wrap", maxHeight: "200px", overflow: "auto", background: "#17191b", borderRadius: "6px", padding: "8px" }, text);
      actions.append(
        section(`この案の lint ${item.diagnostics.length}`), pre(item.diagnostics.map(diagnosticLine).join("\n") || "指摘なし", "#cbd5e1"),
        section(active === 0 ? "現在の JSON" : `置き換え後の JSON（${item.id}）`), pre(JSON.stringify(item.value, null, 2), "#93c5fd"),
      );
    }
  }
  function select(idx: number): void {
    if (idx < 0 || idx >= items().length) return;
    active = idx;
    renderActions();
    renderStage();
  }

  // ---- 選択・案・反映・指示 ----
  function discardProposal(res: { proposalId?: string } | null): void {
    if (res?.proposalId) void api(`/api/live/proposals/${encodeURIComponent(res.proposalId)}`, { method: "DELETE" }).catch(() => {});
  }
  // 選択の保存・案の作成・選択解除は、応答の速さでサーバーの状態が逆転しないよう直列にする
  function updateSelection<T>(update: () => Promise<T>): Promise<T> {
    const result = selectionUpdates.then(update);
    selectionUpdates = result.then(() => {}, () => {});
    return result;
  }
  function clearProposal(): void {
    discardProposal(proposal);
    discardProposal(pendingProposal);
    inspect = proposal = pendingProposal = picked = null;
    note.value = "";
  }
  function closeSelection(): void {
    ticket++;
    clearProposal();
    loading = false;
    void updateSelection(() => api("/api/live/selection", { method: "DELETE" })).catch(() => {});
    renderSide();
    renderStage();
  }
  async function setProposal(res: VariantsResponse, info: InspectResponse | null, start: number, mine: number): Promise<void> {
    if (mine !== ticket) return;
    if (pendingProposal?.proposalId !== res.proposalId) discardProposal(pendingProposal);
    pendingProposal = res;
    await loadVariantFonts([res.original, ...res.variants].map((v) => v.svg));
    if (mine !== ticket) return;
    pendingProposal = null;
    if (!proposal || proposal.proposalId !== res.proposalId) note.value = "";
    proposal = res;
    inspect = info;
    active = Math.min(start, res.variants.length);
    detailsOpen = false;
    if (res.page !== page + 1) go(res.page - 1);
  }
  async function openTarget(file: string, pointer: string, pageNo: number): Promise<void> {
    const mine = ++ticket;
    clearProposal();
    loading = true;
    picked = { file, pointer: elementsOf.get(file) ? snap(file, pointer) : "", page: pageNo };
    renderSide();
    renderStage();
    try {
      let info = await api<InspectResponse>(`/api/live/inspect?file=${encodeURIComponent(file)}&pointer=${encodeURIComponent(pointer)}&page=${pageNo}`);
      if (mine !== ticket) return;
      // 初回の一覧取得より先にクリックしても、保存・案の作成は type を持つ要素にそろえる
      elementsOf.set(file, new Set(info.elements));
      elementsOf.set(info.file, new Set(info.elements));
      const normalized = snap(info.file, info.pointer);
      if (info.editable && normalized !== info.pointer) {
        info = await api<InspectResponse>(`/api/live/inspect?file=${encodeURIComponent(info.file)}&pointer=${encodeURIComponent(normalized)}&page=${info.page}`);
        if (mine !== ticket) return;
      }
      inspect = info;
      picked = { file: info.file, pointer: info.pointer, page: info.page };
      renderSide();
      renderStage();
      const res = await updateSelection(async () => {
        if (mine !== ticket) return null;
        await api("/api/live/selection", { method: "POST", body: JSON.stringify({ file: info.file, pointer: info.pointer, page: info.page }) });
        if (mine !== ticket || !info.editable) return null;
        const result = await api<VariantsResponse>("/api/live/variants", { method: "POST", body: JSON.stringify({ file: info.file, pointer: info.pointer, page: info.page }) });
        if (mine !== ticket) { discardProposal(result); return null; }
        return result;
      });
      if (mine !== ticket) return;
      if (res) await setProposal(res, info, 0, mine);
      else inspect = info;
    } catch (e) {
      if (mine === ticket) { inspect = null; showToast((e as Error).message, undefined, true); }
    } finally {
      if (mine === ticket) { loading = false; picked = null; renderSide(); renderStage(); }
    }
  }
  async function showProposal(id: string, start: number): Promise<void> {
    const mine = ++ticket;
    // 応答前でも閉じられるよう、取得を始める時点でサーバーの提案 ID を所有する
    if (pendingProposal?.proposalId !== id) discardProposal(pendingProposal);
    pendingProposal = { proposalId: id };
    loading = true;
    renderSide();
    try {
      const res = await api<VariantsResponse>(`/api/live/proposals/${encodeURIComponent(id)}?detail=1`);
      if (mine !== ticket) return;
      const info = await api<InspectResponse>(`/api/live/inspect?file=${encodeURIComponent(res.file)}&pointer=${encodeURIComponent(res.pointer)}&page=${res.page}`).catch(() => null);
      if (mine !== ticket) return;
      await setProposal(res, info, start, mine);
    } catch (e) {
      if (mine === ticket) showToast((e as Error).message, undefined, true);
    } finally {
      if (mine === ticket) { loading = false; renderSide(); renderStage(); }
    }
  }

  async function adopt(item: CompareItem): Promise<void> {
    const selected = currentProposal();
    if (!selected || !items().includes(item)) return;
    try {
      const applied = await api<{ undoId: string }>("/api/live/apply", {
        method: "POST",
        body: JSON.stringify({
          file: selected.file, pointer: selected.pointer, value: item.value, baseHash: selected.baseHash,
          ...(selected.proposalId ? { proposalId: selected.proposalId } : {}), variantId: item.id,
        }),
      });
      if (proposal === selected) {
        ticket++;
        inspect = proposal = null;
        renderSide();
        renderStage();
      }
      setUndo(applied.undoId);
      showToast(`反映しました (${item.label})`, { label: "元に戻す (Undo)", onClick: () => void runUndo(applied.undoId) });
    } catch (e) {
      showToast((e as Error).message, undefined, true);
    }
  }
  function setUndo(id: string | undefined): void {
    undoId = id;
    undoBtn.style.display = id ? "" : "none";
  }
  async function runUndo(id?: string): Promise<void> {
    try {
      await api("/api/live/undo", { method: "POST", body: JSON.stringify(id ? { undoId: id } : {}) });
      setUndo(undefined);
      showToast("直前の変更を元に戻しました");
    } catch (e) {
      showToast((e as Error).message, undefined, true);
    }
  }

  function showFeedbackStatus(id: string, status: string): void {
    const rank = ["queued", "received", "completed"];
    const previous = feedbackStates.get(id);
    if (previous && rank.indexOf(previous) > rank.indexOf(status)) status = previous;
    feedbackStates.set(id, status);
    if (id !== feedbackId) return;
    feedbackStatus.textContent = status === "received" ? "Agent が受信しました" : status === "completed" ? "Agent が処理を完了しました" : "Agent の受信待ち";
    feedbackStatus.title = status === "queued" ? "チャットで Live Mode の指示を受信するよう伝えてください" : feedbackStatus.textContent;
  }
  async function sendFeedback(proposalId: string | undefined, item: CompareItem, marks: Annotations, prompt: string): Promise<void> {
    const result = await api<{ id: string; status: string }>("/api/live/feedback", {
      method: "POST", body: JSON.stringify({ proposalId, variantId: item.id, prompt, ...marks }),
    });
    feedbackId = result.id;
    showFeedbackStatus(result.id, result.status);
    // 送信応答より先に届いた受信イベントも取りこぼさない。
    const latest = await api<{ status: string }>(`/api/live/feedback/${result.id}`).catch(() => null);
    if (latest) showFeedbackStatus(result.id, latest.status);
  }
  async function sendText(): Promise<void> {
    const item = items()[active];
    if (!item || sendNote.disabled) return;
    const selected = currentProposal(), prompt = note.value;
    sendNote.disabled = true;
    try {
      await sendFeedback(selected?.proposalId, item, { comments: [], strokes: [] }, prompt);
      if (proposal === selected && note.value === prompt) note.value = "";
    } catch (e) {
      showToast((e as Error).message, undefined, true);
    } finally { sendNote.disabled = false; }
  }
  function annotate(item: CompareItem): void {
    const selected = currentProposal();
    if (!selected || !items().includes(item)) return;
    const proposalId = selected.proposalId;
    const done = (): void => { annotations?.destroy(); annotations = null; };
    annotations = mountAnnotations(item, note.value, (marks, prompt) => sendFeedback(proposalId, item, marks, prompt), done);
  }

  // ---- スライドショー（serve で見せていた index.html のビューアー） ----
  let showFull = false;
  function startShow(full: boolean): void {
    if (showing || !count) return;
    showing = true;
    showFull = full;
    history.replaceState(null, "", `#p${page + 1}`);
    window.dispatchEvent(new HashChangeEvent("hashchange")); // ビューアーは #pN でページを替える
    Object.assign(viewerRoot!.style, { display: "flex", position: "fixed", inset: "0", zIndex: "10000" });
    viewerRoot!.focus();
    if (full && document.fullscreenEnabled) void viewerRoot!.requestFullscreen?.().catch(() => {});
  }
  function endShow(): void {
    if (!showing) return;
    showing = false;
    viewerRoot!.style.display = "none";
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    go(hashPage());
  }
  // 全画面で始めたときは Esc をブラウザーが取るので、全画面が解けたら編集画面に戻る。ウィンドウの中で始めて F で全画面にしたときは、解けてもスライドショーを続ける
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && showFull) endShow(); });

  window.addEventListener("keydown", (e) => {
    if (annotations) {
      e.stopImmediatePropagation();
      if (e.key === "Escape") { annotations.destroy(); annotations = null; e.preventDefault(); }
      return;
    }
    if (showing) return;
    if (e.key === "Escape" && showMenu.style.display !== "none") { setShowMenu(false); e.preventDefault(); return; }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { startShow(false); e.preventDefault(); return; }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    const n = items().length;
    if (["ArrowDown", "ArrowRight", "PageDown"].includes(e.key)) go(page + 1);
    else if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) go(page - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(count - 1);
    else if (e.key >= "0" && e.key <= "9" && Number(e.key) < n) select(Number(e.key));
    else if (e.key === "[" && n) select((active - 1 + n) % n);
    else if (e.key === "]" && n) select((active + 1) % n);
    else if (e.key === "h" || e.key === "H") { highlight = !highlight; renderStage(); }
    else if (e.key === "Escape" && (inspect || proposal || loading)) closeSelection();
    else return;
    e.preventDefault();
  }, true);
  // ビューアーが Esc で閉じたメニュー・ペンは preventDefault が付く。何も閉じなかった Esc で編集画面に戻る
  window.addEventListener("keydown", (e) => { if (showing && e.key === "Escape" && !e.defaultPrevented) { endShow(); e.preventDefault(); } });

  // SSE: Agent の提案を開き、指示の受信状態を見せる（保存後の読み直しは /reload.js）
  const es = new EventSource("/events");
  es.addEventListener("feedback", (ev) => {
    const payload = JSON.parse((ev as MessageEvent<string>).data) as { id: string; status: string };
    showFeedbackStatus(payload.id, payload.status);
  });
  es.addEventListener("proposal", (ev) => {
    const payload = JSON.parse((ev as MessageEvent<string>).data) as { id: string };
    void showProposal(payload.id, 1);
  });

  renderSide();
  // 行は書体の字幅で決めるので、書体をそろえてから描く
  void renderer.ready(deck).catch(() => ({})).then(() => {
    renderStage();
    deck.pages.forEach((_, i) => thumbs[i]!.frame.prepend(parseSvg(renderer.renderPage(deck, i).svg)));
  });

  // 読み直したあとも、元に戻せる変更・開いていた案・指示の状態を戻す
  const restoreTicket = ticket;
  void api<LiveState>("/api/live/state").then(async (st) => {
    if (st.canUndo && st.undoId) {
      setUndo(st.undoId);
      showToast(`${st.undoFile?.split(/[\\/]/).pop() ?? ""} に反映しました`, { label: "元に戻す (Undo)", onClick: () => void runUndo(st.undoId) });
    }
    if (st.proposalId && ticket === restoreTicket) await showProposal(st.proposalId, 0);
    const latest = st.feedback?.at(-1);
    if (latest) { feedbackId = latest.id; showFeedbackStatus(latest.id, latest.status); }
  }).catch(() => {});
}

// #kumu-root と #kumu-data はこのスクリプトより前にある。すぐに組み、ビューアーを一瞬も見せない
boot();
