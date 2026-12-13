import type { CanvasScene } from "@kumu/core/canvas";
import type { RendererOptions } from "@kumu/render/svg";
import { canvasLayers } from "@kumu/render/canvas-svg";

/** 同じ ID の図形は、場所が変わるだけなら文字や画像を含む DOM をそのまま使う。 */
export function createCanvasLayers(world: SVGGElement) {
  const layers = new Map<string, { node: SVGGElement; content: string }>();
  const cssTransform = (value: string) => value.replace(/translate\(([-\d.]+) ([-\d.]+)\)/, "translate($1px, $2px)");
  return (next: CanvasScene, options: RendererOptions): string[] => {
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
    return warnings;
  };
}
