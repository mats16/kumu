// 紙の大きさによらず、同じ画面のまま Canvas を更新する。
import { canvasResources, type CanvasScene } from "@kumu/core/canvas";
import { renderCanvasToSvg } from "./scene-svg.ts";
import type { RendererOptions } from "./renderer.ts";
import { fontNeeds, fontSignature, loadWebFonts } from "./webfonts.ts";
import { canvasPng } from "./canvas-export.ts";
export { renderCanvasToSvg } from "./scene-svg.ts";
export type { CanvasScene } from "@kumu/core/canvas";
/** 見せる Canvas のデータ。`kumu html canvas.json` の index.html が埋め込む JSON と、`kumu live` が送るものと同じ形 */
export type CanvasInput = {
  canvas: CanvasScene;
  /** 画像の参照 → data: URL か https: URL */
  images?: Record<string, string>;
  /** 組んだ図と画像の版（`kumu live` が指示に添えて、表示中の図を確かめる） */
  revision?: string;
};
export type CanvasViewer = {
  update(input: CanvasInput): string[];
  fit(): void;
  destroy(): void;
  readonly viewport: { x: number; y: number; scale: number };
  readonly ready: Promise<Record<string, string>>;
  readonly warnings: readonly string[];
};
/** options.resolveImage は input.images にない画像だけに使う */
export function mountCanvasViewer(el: HTMLElement, input: CanvasInput, rendererOptions: RendererOptions = {}): CanvasViewer {
  const initial = input.canvas;
  let images = input.images ?? {};
  const options: RendererOptions = { ...rendererOptions, resolveImage: (u) => images[u] ?? rendererOptions.resolveImage?.(u) ?? null };
  const root = document.createElement("div");
  Object.assign(root.style, { position: "relative", width: "100%", height: "100%", overflow: "hidden", touchAction: "none", userSelect: "none", webkitUserSelect: "none", backgroundColor: `#${initial.background.hex}`, backgroundImage: "radial-gradient(circle, #d3d8da 0.8px, transparent 0.8px)", fontFamily: "system-ui, sans-serif", color: "#263842" });
  root.tabIndex = 0; root.setAttribute("aria-label", initial.title);
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), world = document.createElementNS(NS, "g");
  svg.setAttribute("width", "100%"); svg.setAttribute("height", "100%"); svg.append(world); root.append(svg);
  Object.assign(svg.style, { display: "block", cursor: "grab" });
  const panel = { background: "rgba(255,255,255,.96)", border: "1px solid #e2e7eb", borderRadius: "14px", boxShadow: "0 4px 20px #20304008, 0 1px 3px #20304008" };
  const heading = document.createElement("div"), title = document.createElement("div"), brand = document.createElement("span");
  heading.setAttribute("aria-label", "ボード情報");
  Object.assign(heading.style, panel, { position: "absolute", top: "16px", left: "16px", height: "48px", boxSizing: "border-box", padding: "0 18px", maxWidth: "calc(100% - 184px)", minWidth: "min(240px, calc(100% - 184px))", display: "flex", alignItems: "center", gap: "16px", borderRadius: "10px", pointerEvents: "none" });
  brand.textContent = "kumu";
  Object.assign(brand.style, { fontSize: "20px", fontWeight: "750", letterSpacing: "-1px", paddingRight: "16px", borderRight: "1px solid #e2e7eb", lineHeight: "24px" });
  Object.assign(title.style, { fontSize: "14px", fontWeight: "650", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
  heading.append(brand, title);
  const toolbar = document.createElement("div");
  toolbar.setAttribute("role", "group"); toolbar.setAttribute("aria-label", "表示倍率");
  Object.assign(toolbar.style, panel, { position: "absolute", right: "24px", bottom: "24px", padding: "6px", display: "flex", alignItems: "center", gap: "4px" });
  const abort = new AbortController(), signal = abort.signal, pointers = new Map<number, { x: number; y: number }>();
  const highlight = (b: HTMLButtonElement) => {
    // 単一 HTML の CSP は動的な style 要素を許可しない。
    for (const type of ["pointerenter", "pointerleave", "focus", "blur"]) b.addEventListener(type, () => { b.style.backgroundColor = !b.disabled && (type === "pointerenter" || type === "focus") ? "#edf2f5" : "transparent"; }, { signal });
  };
  const button = (label: string, content: string) => {
    const b = document.createElement("button"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label); b.innerHTML = content;
    Object.assign(b.style, { width: "34px", height: "34px", display: "grid", placeItems: "center", border: "0", borderRadius: "9px", background: "transparent", color: "#435966", fontSize: "21px", cursor: "pointer" });
    highlight(b); return b;
  };
  const minusButton = button("縮小", "−"), plusButton = button("拡大", "+");
  const fitButton = button("全体を表示", '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4"/></svg>');
  const percentage = document.createElement("output");
  Object.assign(percentage.style, { fontSize: "12px", minWidth: "48px", textAlign: "center", fontVariantNumeric: "tabular-nums", color: "#607582" });
  toolbar.append(minusButton, percentage, plusButton, fitButton);
  root.append(heading, toolbar); el.replaceChildren(root);
  let canvas = initial, x = 0, y = 0, scale = 1, touched = false, destroyed = false;
  const menu = document.createElement("details"), summary = document.createElement("summary"), actions = document.createElement("div"), exportStatus = document.createElement("div");
  Object.assign(menu.style, { position: "absolute", top: "16px", right: "16px" });
  summary.textContent = "オプション ▾";
  Object.assign(summary.style, panel, { listStyle: "none", padding: "13px 18px", fontSize: "13px", fontWeight: "600", cursor: "pointer", borderRadius: "10px" });
  Object.assign(actions.style, panel, { position: "absolute", top: "calc(100% + 8px)", right: "0", minWidth: "220px", padding: "6px", display: "grid", gap: "4px", zIndex: "2" });
  const action = (label: string) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label;
    Object.assign(b.style, { border: "0", background: "transparent", padding: "12px", textAlign: "left", font: "13px system-ui, sans-serif", color: "#263842", borderRadius: "8px", cursor: "pointer" });
    highlight(b); actions.append(b); return b;
  };
  const downloadButton = action("画像をダウンロード"), copyButton = action("画像をコピー");
  const canCopy = !!navigator.clipboard?.write && typeof ClipboardItem !== "undefined";
  copyButton.disabled = !canCopy; if (!canCopy) { copyButton.style.opacity = "0.4"; copyButton.title = "画像のコピーに対応したブラウザーで開く"; }
  exportStatus.setAttribute("role", "status");
  Object.assign(exportStatus.style, panel, { position: "absolute", top: "76px", right: "16px", maxWidth: "min(320px, calc(100% - 64px))", padding: "10px 14px", fontSize: "12px", display: "none", zIndex: "1", overflowWrap: "anywhere" });
  menu.append(summary, actions); root.append(menu, exportStatus);
  let exporting = false;
  const exportImage = async (copy: boolean) => {
    if (exporting) return;
    exporting = true; downloadButton.disabled = copyButton.disabled = true; menu.open = false;
    exportStatus.textContent = "画像を作成中…"; exportStatus.style.display = "block";
    try {
      const snapshot = canvas, png = canvasPng(snapshot, options);
      if (copy) await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      else {
        const blob = await png;
        if (destroyed) return;
        const url = URL.createObjectURL(blob), link = document.createElement("a"); link.href = url; link.download = `${snapshot.title.replace(/[\\/:*?"<>|]/g, "_") || "canvas"}.png`;
        link.hidden = true; root.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (!destroyed) exportStatus.textContent = copy ? "画像をコピーしました" : "画像をダウンロードしました";
    } catch (error) {
      if (!destroyed) exportStatus.textContent = `${copy ? "コピー" : "ダウンロード"}できませんでした: ${error instanceof Error ? error.message : String(error)}`;
    } finally { exporting = false; downloadButton.disabled = false; copyButton.disabled = !canCopy; }
  };
  downloadButton.addEventListener("click", () => void exportImage(false), { signal }); copyButton.addEventListener("click", () => void exportImage(true), { signal });
  document.addEventListener("pointerdown", (e) => { if (!menu.contains(e.target as Node)) menu.open = false; }, { signal });
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { menu.open = false; summary.focus(); e.preventDefault(); } e.stopPropagation(); }, { signal });
  let gesture = false, lastWarnings: string[] = [];
  const apply = () => {
    world.setAttribute("transform", `translate(${x} ${y}) scale(${scale})`);
    percentage.value = `${Math.round(scale * 100)}%`;
    // 縮小時は一定数おきに間引き、平面上の等間隔とドットの見やすさを保つ。
    const pitch = 32 * scale * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / scale)));
    root.style.backgroundSize = `${pitch}px ${pitch}px`;
    root.style.backgroundPosition = `${x}px ${y}px`;
  };
  const fit = () => {
    const box = root.getBoundingClientRect();
    scale = Math.max(0.001, Math.min(1, Math.max(1, box.width - 96) / canvas.width, Math.max(1, box.height - 176) / canvas.height));
    x = (box.width - canvas.width * scale) / 2; y = (box.height - canvas.height * scale) / 2; apply();
  };
  const zoom = (factor: number, cx: number, cy: number) => {
    const next = Math.max(0.001, Math.min(20, scale * factor)), k = next / scale;
    x = cx - (cx - x) * k; y = cy - (cy - y) * k; scale = next; touched = true; apply();
  };
  const update = (next: CanvasScene): string[] => {
    const warnings: string[] = [], holder = document.createElement("div");
    holder.innerHTML = renderCanvasToSvg(next, { ...options, warnings });
    const newSvg = holder.firstElementChild!;
    // 背景は無限平面として画面全体に敷き、図の外周を見せない。
    newSvg.querySelector(":scope > rect")?.remove();
    // 箱の DOM を保つので、連続した更新でも id ごとの移動を追える。
    const old = new Map(Array.from(world.querySelectorAll<SVGGElement>("[data-canvas-item]")).map((n) => [n.dataset.canvasItem!, n]));
    const animate = !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    for (const node of Array.from(newSvg.querySelectorAll<SVGGElement>("[data-canvas-item]"))) {
      if (next.nodes.some((n) => n.id === node.dataset.canvasItem)) node.style.filter = "drop-shadow(0 2px 3px #2030400a)";
      const previous = old.get(node.dataset.canvasItem!);
      if (!previous) { if (animate) node.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220 }); continue; }
      old.delete(node.dataset.canvasItem!);
      const from = previous.getAttribute("transform"), to = node.getAttribute("transform");
      const cssTransform = (value: string | null) => value?.replace(/translate\(([-\d.]+) ([-\d.]+)\)/, "translate($1px, $2px)") ?? "none";
      previous.getAnimations?.().forEach((a) => a.cancel());
      previous.replaceChildren(...Array.from(node.childNodes)); previous.setAttribute("transform", to!); node.replaceWith(previous);
      if (animate && from !== to) previous.animate?.([{ transform: cssTransform(from) }, { transform: cssTransform(to) }], { duration: 240, easing: "ease-out" });
    }
    world.replaceChildren(...Array.from(newSvg.childNodes));
    for (const node of old.values()) {
      if (animate && node.animate) { world.append(node); const a = node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180 }); a.onfinish = () => node.remove(); }
    }
    // 字が増えるだけならブラウザーが unicode-range で取るので、書体か太さが変わったときだけ取り直す。
    const resources = canvasResources(next);
    if (fontSignature(resources) !== fontSignature(canvasResources(canvas))) void loadWebFonts(fontNeeds(resources), options.webFonts);
    canvas = next; root.setAttribute("aria-label", canvas.title); title.textContent = canvas.title; root.style.backgroundColor = `#${canvas.background.hex}`;
    if (!touched) fit();
    lastWarnings = warnings;
    return warnings;
  };
  fitButton.addEventListener("click", () => { touched = false; fit(); }, { signal });
  for (const [b, factor] of [[minusButton, 0.8], [plusButton, 1.25]] as const) b.addEventListener("click", () => { const r = svg.getBoundingClientRect(); zoom(factor, r.width / 2, r.height / 2); }, { signal });
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const b = svg.getBoundingClientRect(), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? b.height : 1;
    // トラックパッドのピンチはブラウザーから ctrlKey 付きの wheel として届く。
    if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * unit * 0.004), e.clientX - b.left, e.clientY - b.top);
    else { x -= e.deltaX * unit; y -= e.deltaY * unit; touched = true; apply(); }
  }, { passive: false, signal });
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); gesture = false;
    svg.style.cursor = "grabbing";
    if (!(e.target as Element).closest("a")) svg.setPointerCapture(e.pointerId);
  }, { signal });
  svg.addEventListener("pointermove", (e) => {
    const previous = pointers.get(e.pointerId); if (!previous) return;
    const before = [...pointers.values()]; pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const after = [...pointers.values()], distance = (ps: typeof before) => Math.hypot(ps[0]!.x - ps[1]!.x, ps[0]!.y - ps[1]!.y);
      const b = svg.getBoundingClientRect();
      const bx = (before[0]!.x + before[1]!.x) / 2, by = (before[0]!.y + before[1]!.y) / 2;
      zoom((distance(after) / Math.max(1, distance(before))) ** 2, bx - b.left, by - b.top);
      x += (after[0]!.x + after[1]!.x) / 2 - bx; y += (after[0]!.y + after[1]!.y) / 2 - by; apply();
    } else { x += e.clientX - previous.x; y += e.clientY - previous.y; apply(); }
    touched = gesture = true;
  }, { signal });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const) svg.addEventListener(event, (e) => { pointers.delete(e.pointerId); if (!pointers.size) svg.style.cursor = "grab"; }, { signal });
  svg.addEventListener("click", (e) => { const a = (e.target as Element).closest("a"); if (gesture) { e.preventDefault(); return; } if (a) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); if (!/^https?:\/\//i.test(a.getAttribute("href") ?? "")) e.preventDefault(); } }, { signal });
  root.addEventListener("keydown", (e) => {
    if ((e.target as Element).closest("button")) return;
    const b = root.getBoundingClientRect();
    if (["+", "=", "-"].includes(e.key)) zoom(e.key === "-" ? 0.8 : 1.25, b.width / 2, b.height / 2);
    else if (e.key === "0") { touched = false; fit(); }
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) { x += e.key === "ArrowLeft" ? 40 : e.key === "ArrowRight" ? -40 : 0; y += e.key === "ArrowUp" ? 40 : e.key === "ArrowDown" ? -40 : 0; touched = true; apply(); }
    else return;
    e.preventDefault();
  }, { signal });
  const resize = new ResizeObserver(() => { if (!touched) fit(); }); resize.observe(root);
  update(initial);
  const ready = loadWebFonts(fontNeeds(canvasResources(initial)), options.webFonts).then((reasons) => { if (!destroyed && !touched) fit(); return reasons; });
  return { update: (next) => { images = next.images ?? {}; return update(next.canvas); }, fit: () => { touched = false; fit(); }, get viewport() { return { x, y, scale }; }, ready, get warnings() { return lastWarnings; }, destroy() { destroyed = true; abort.abort(); resize.disconnect(); root.remove(); } };
}
