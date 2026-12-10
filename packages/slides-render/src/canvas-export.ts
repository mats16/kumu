// ブラウザーの PNG 出力は、表示位置に依存せず図全体と埋め込んだ素材を描く。
import type { CanvasScene } from "@kumu/core/canvas";
import { KumuError } from "@kumu/core/errors";
import { canvasResources } from "@kumu/core/canvas";
import { renderCanvasToSvg } from "./scene-svg.ts";
import { fontNeeds } from "./webfonts.ts";
import type { RendererOptions } from "./renderer.ts";

const dataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new KumuError("画像の素材を読み込めない")); reader.readAsDataURL(blob);
});

/** unicode-range がない、または描く字を 1 つでも含む。Web フォントは範囲ごとに分かれるので、要る分だけ画像に入れる。 */
function covers(range: string, chars: Set<number>): boolean {
  if (!range.trim()) return true;
  return range.split(",").some((part) => {
    const m = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part);
    if (!m) return true;
    const lo = parseInt(m[1]!.replace(/\?/g, "0"), 16), hi = parseInt(m[2] ?? m[1]!.replace(/\?/g, "f"), 16);
    for (const c of chars) if (c >= lo && c <= hi) return true;
    return false;
  });
}

export async function canvasPng(canvas: CanvasScene, options: RendererOptions): Promise<Blob> {
  await document.fonts.ready;
  const holder = document.createElement("div"); holder.innerHTML = renderCanvasToSvg(canvas, options);
  const svg = holder.firstElementChild as SVGSVGElement;
  const cache = new Map<string, Promise<string>>();
  const inline = (url: string): Promise<string> => {
    if (url.startsWith("data:")) return Promise.resolve(url);
    let found = cache.get(url);
    if (!found) {
      found = fetch(url).then(async (r) => { if (!r.ok) throw new KumuError(`画像出力の素材を取得できない: ${url}（HTTP ${r.status}）`); return dataUrl(await r.blob()); });
      cache.set(url, found);
    }
    return found;
  };
  for (const img of Array.from(svg.querySelectorAll("image"))) {
    const url = img.getAttribute("href"); if (url) img.setAttribute("href", await inline(url));
  }
  const styles: string[] = [], chars = new Set([...fontNeeds(canvasResources(canvas)).values()].flatMap((cs) => [...cs].map((c) => c.codePointAt(0)!)));
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) if (rule instanceof CSSFontFaceRule && covers(rule.style.getPropertyValue("unicode-range"), chars)) {
      let css = rule.cssText;
      for (const match of [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)]) css = css.replace(match[0], `url("${await inline(new URL(match[1]!, sheet.href ?? document.baseURI).href)}")`);
      styles.push(css);
    }
  }
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style"); style.textContent = styles.join("\n"); svg.prepend(style);
  const scale = Math.min(2, 8192 / Math.max(canvas.width, canvas.height), Math.sqrt(16_000_000 / (canvas.width * canvas.height)));
  const output = document.createElement("canvas"); output.width = Math.max(1, Math.floor(canvas.width * scale)); output.height = Math.max(1, Math.floor(canvas.height * scale));
  const context = output.getContext("2d"); if (!context) throw new KumuError("画像を作れない。別のブラウザーで開く");
  const image = new Image();
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new KumuError("画像を作れない。素材と書体の読み込みを確認する")); image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`; });
  context.drawImage(image, 0, 0, output.width, output.height);
  try { return await new Promise<Blob>((resolve, reject) => output.toBlob((blob) => blob ? resolve(blob) : reject(new KumuError("PNG を作れない。図を小さくして再試行する")), "image/png")); }
  finally { output.width = output.height = 1; }
}
