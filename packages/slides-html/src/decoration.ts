import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { kumuHome, writeFileAtomic } from "@kumu/core/home";
import { svgToPng } from "@kumu/render/raster";
import { fail, hex, resolve, type Styles } from "./css.ts";

export async function asset(data: string, width: number, scale: number) {
  const svg = data.startsWith("<svg");
  const hash = createHash("sha256")
    .update(JSON.stringify([data, svg ? width * scale : 0]))
    .digest("hex");
  const path = join(kumuHome(), "cache", "html", hash + (data.startsWith("data:image/jpeg") ? ".jpg" : ".png"));
  if (!existsSync(path))
    writeFileAtomic(
      path,
      svg ? await svgToPng(data, [], Math.max(1, Math.round(width * scale))) : Buffer.from(data.split(",")[1]!, "base64"),
    );
  return path;
}

export function gradient(value: string, w: number, h: number, r: number) {
  const m = /^linear-gradient\(\s*(?:(0|90|180|270)deg,\s*)?([#\w]+)\s*,\s*([#\w]+)\s*\)$/.exec(value);
  if (!m) fail("Use a two-color linear-gradient at 0, 90, 180 or 270 degrees.");
  const d = Number(m[1] ?? 180);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="${+(d === 270)}" x2="${+(d === 90)}" y1="${+(d === 0)}" y2="${+(d === 180)}"><stop stop-color="#${hex(m[2]!)}"/><stop offset="1" stop-color="#${hex(m[3]!)}"/></linearGradient></defs><rect width="${w}" height="${h}" rx="${r}" fill="url(#g)"/></svg>`;
}

// SVG は許可した図形と属性から再構成し、外部参照を resvg に渡さない。
export function decoration(
  svg: Element,
  w: number,
  h: number,
  vars: Styles,
  style: (e: Element, v: Styles) => { vars: Styles; values: Styles },
  color: string,
) {
  function draw(e: Element, parent: Styles): string {
    const tag = e.localName;
    if (!/^(svg|g|rect|line|circle|ellipse|path|polygon|polyline)$/.test(tag) || e.textContent?.trim())
      fail("Use SVG for geometry only. Put editable text in HTML paragraphs.");
    const s = style(e, parent);
    const attrs: Styles = Object.create(null);
    for (const a of Array.from(e.attributes)) {
      const k = a.name;
      if (["class", "style", "id", "xmlns", "data-kumu-index", "alt"].includes(k)) continue;
      if (
        !/^(viewBox|viewbox|preserveAspectRatio|x[12]?|y[12]?|width|height|cx|cy|r[xy]?|d|points|fill|fill-opacity|stroke|stroke-width|stroke-opacity|stroke-dasharray|stroke-linecap|stroke-linejoin|opacity|transform|vector-effect)$/.test(
          k,
        )
      )
        fail("Unsupported SVG attribute " + k + ".");
      attrs[k === "viewbox" ? "viewBox" : k] = resolve(a.value, s.vars);
    }
    for (const [k, v] of Object.entries(s.values)) {
      if (/^(fill|stroke|stroke-width|stroke-dasharray|rx|ry)$/.test(k)) attrs[k] = v;
      else if (e !== svg) fail("Unsupported SVG style " + k + ".");
    }
    for (const v of Object.values(attrs))
      if (!/^[a-z0-9., #+%()\s-]+$/i.test(v) || /url\s*\(/i.test(v)) fail("Use simple SVG geometry without resource references.");
    if (e === svg) Object.assign(attrs, { color: "#" + color, xmlns: "http://www.w3.org/2000/svg", width: String(w), height: String(h) });
    return (
      "<" +
      tag +
      Object.entries(attrs)
        .map(([k, v]) => " " + k + '="' + v + '"')
        .join("") +
      ">" +
      Array.from(e.children, c => draw(c, s.vars)).join("") +
      "</" +
      tag +
      ">"
    );
  }
  return draw(svg, vars);
}
