import { tr } from "@kumu/ui";
// 紙の大きさによらず、同じ画面のまま Canvas を更新する。
import type { CanvasScene } from "@kumu/core/canvas";
import { canvasLayers } from "./canvas-svg.ts";
import type { RendererOptions } from "./svg.ts";
import { canvasFontNeeds } from "./canvas-graphics.ts";
import { loadWebFonts } from "./webfonts.ts";
import { canvasPng } from "./canvas-export.ts";
import { createRef } from "preact";
import { drawCanvas, type CanvasRefs } from "./viewer-ui.tsx";
export { renderCanvasToSvg } from "./canvas-svg.ts";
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
export function mountCanvasViewer(el: HTMLElement, input: CanvasInput, rendererOptions: RendererOptions & { onTitleClick?: () => void } = {}): CanvasViewer {
  const initial = input.canvas;
  let images = input.images ?? {};
  const options: RendererOptions = { ...rendererOptions, resolveImage: (u) => images[u] ?? rendererOptions.resolveImage?.(u) ?? null };
  const refs: CanvasRefs = { root: createRef(), svg: createRef(), world: createRef(), menu: createRef(), summary: createRef() };
  let canvas = initial, x = 0, y = 0, scale = 1, touched = false, destroyed = false, exporting = false, status = "";
  const canCopy = !!navigator.clipboard?.write && typeof ClipboardItem !== "undefined";
  // 見た目は viewer.css の class で付ける。倍率の欄は apply のたびに描き直す
  const draw = (): void => drawCanvas(el, {
    refs, title: canvas.title, onTitleClick: rendererOptions.onTitleClick, scale, exporting, canCopy, status,
    zoom: (factor) => { const r = svg.getBoundingClientRect(); zoom(factor, r.width / 2, r.height / 2); },
    fit: () => { touched = false; fit(); }, exportImage: (copy) => void exportImage(copy),
  });
  draw();
  const root = refs.root.current!, svg = refs.svg.current!, world = refs.world.current!, menu = refs.menu.current!;
  const abort = new AbortController(), signal = abort.signal, pointers = new Map<number, { x: number; y: number }>();
  const exportImage = async (copy: boolean) => {
    if (exporting) return;
    exporting = true; menu.open = false; status = tr("Creating image…", "画像を作成中…"); draw();
    try {
      const snapshot = canvas, png = canvasPng(snapshot, options);
      if (copy) await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      else {
        const blob = await png;
        if (destroyed) return;
        const url = URL.createObjectURL(blob), link = document.createElement("a"); link.href = url; link.download = `${snapshot.title.replace(/[\\/:*?"<>|]/g, "_") || "canvas"}.png`;
        link.hidden = true; root.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (!destroyed) status = copy ? tr("Image copied", "画像をコピーしました") : tr("Image downloaded", "画像をダウンロードしました");
    } catch (error) {
      if (!destroyed) status = `${copy ? tr("Copy failed", "コピーできませんでした") : tr("Download failed", "ダウンロードできませんでした")}: ${error instanceof Error ? error.message : String(error)}`;
    } finally { exporting = false; if (!destroyed) draw(); }
  };
  document.addEventListener("pointerdown", (e) => { if (!menu.contains(e.target as Node)) menu.open = false; }, { signal });
  let gesture = false, lastWarnings: string[] = [];
  const apply = () => {
    world.setAttribute("transform", `translate(${x} ${y}) scale(${scale})`);
    draw();
    // 縮小時は一定数おきに間引き、平面上の等間隔とドットの見やすさを保つ。
    const pitch = 32 * scale * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / scale)));
    root.style.backgroundSize = `${pitch}px ${pitch}px`;
    root.style.backgroundPosition = `${x}px ${y}px`;
  };
  const fit = () => {
    // live は操作パネルを避けて SVG の表示領域を狭める。
    const box = svg.getBoundingClientRect();
    scale = Math.max(0.001, Math.min(1, Math.max(1, box.width - 96) / canvas.width, Math.max(1, box.height - 176) / canvas.height));
    x = (box.width - canvas.width * scale) / 2; y = (box.height - canvas.height * scale) / 2; apply();
  };
  const zoom = (factor: number, cx: number, cy: number) => {
    const next = Math.max(0.001, Math.min(20, scale * factor)), k = next / scale;
    x = cx - (cx - x) * k; y = cy - (cy - y) * k; scale = next; touched = true; apply();
  };
  const layers = new Map<string, { node: SVGGElement; content: string }>();
  let fonts = canvasFontNeeds(initial);
  const cssTransform = (value: string) => value.replace(/translate\(([-\d.]+) ([-\d.]+)\)/, "translate($1px, $2px)");
  const update = (next: CanvasScene, required = canvasFontNeeds(next)): string[] => {
    const warnings: string[] = [];
    const animate = !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const removed = new Set(layers.keys());
    let cursor = world.firstElementChild;
    for (const { id, kind, transform, content } of canvasLayers(next, { ...options, warnings })) {
      const key = kind + ":" + id, previous = layers.get(key);
      removed.delete(key);
      const node = previous?.node ?? document.createElementNS("http://www.w3.org/2000/svg", "g");
      if (!previous) {
        node.setAttribute(kind === "edge" ? "data-canvas-edge" : "data-canvas-item", id);
        if (kind === "node") node.style.filter = "drop-shadow(0 2px 3px #2030400a)";
      }
      if (previous?.content !== content) {
        node.innerHTML = content;
        layers.set(key, { node, content });
      }
      if (cursor === node) cursor = node.nextElementSibling;
      else world.insertBefore(node, cursor);
      const from = node.getAttribute("transform");
      if (transform && transform !== from) {
        node.setAttribute("transform", transform);
        if (animate && from) {
          node.getAnimations?.().forEach((a) => a.cancel());
          node.animate?.([{ transform: cssTransform(from) }, { transform: cssTransform(transform) }], { duration: 240, easing: "ease-out" });
        }
      }
      if (animate && !previous && transform) node.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
    }
    for (const key of removed) {
      const { node } = layers.get(key)!;
      layers.delete(key);
      if (animate && node.animate && node.hasAttribute("data-canvas-item")) {
        node.removeAttribute("data-canvas-item");
        node.style.pointerEvents = "none";
        node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180 }).onfinish = () => node.remove();
      } else node.remove();
    }
    // 追加された文字はブラウザーが unicode-range で取る。
    if ([...required.keys()].some((key) => !fonts.has(key))) void loadWebFonts(required, options.webFonts);
    fonts = required;
    canvas = next; root.style.backgroundColor = `#${canvas.background.hex}`;
    if (touched) draw(); else fit();
    lastWarnings = warnings;
    return warnings;
  };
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
    const b = svg.getBoundingClientRect();
    if (["+", "=", "-"].includes(e.key)) zoom(e.key === "-" ? 0.8 : 1.25, b.width / 2, b.height / 2);
    else if (e.key === "0") { touched = false; fit(); }
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) { x += e.key === "ArrowLeft" ? 40 : e.key === "ArrowRight" ? -40 : 0; y += e.key === "ArrowUp" ? 40 : e.key === "ArrowDown" ? -40 : 0; touched = true; apply(); }
    else return;
    e.preventDefault();
  }, { signal });
  const resize = new ResizeObserver(() => { if (!touched) fit(); }); resize.observe(svg);
  update(initial, fonts);
  const ready = loadWebFonts(fonts, options.webFonts).then((reasons) => { if (!destroyed && !touched) fit(); return reasons; });
  return { update: (next) => { images = next.images ?? {}; return update(next.canvas); }, fit: () => { touched = false; fit(); }, get viewport() { return { x, y, scale }; }, ready, get warnings() { return lastWarnings; }, destroy() { destroyed = true; abort.abort(); resize.disconnect(); drawCanvas(el, null); } };
}
