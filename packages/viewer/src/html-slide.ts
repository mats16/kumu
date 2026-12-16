import { isIconifyName, iconifySvg } from "@kumu/core/icons";
import type { HtmlPage, HtmlPart, ViewerInput } from "@kumu/render/viewer-input";
import type { Renderer } from "@kumu/render/renderer";
import { pageFontNeeds } from "@kumu/render/page-fonts";
import { loadWebFonts } from "@kumu/render/webfonts";
import { h } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export function htmlRenderer(input: ViewerInput): Renderer | undefined {
  const pages = input.htmlPages;
  if (!pages) return;
  return {
    pageCount: () => pages.length,
    ready: deck => loadWebFonts(pageFontNeeds(deck, "layout"), input.webFonts),
    renderPage: (deck, i) => ({ html: pages[i], svg: "", notes: deck.pages[i]!.notes, fonts: [], warnings: [] }),
  };
}

// SDK の入力でも生のマークアップやスタイルシートを挿入しない。
function build(p: HtmlPart): HTMLElement {
  if (
    !/^(section|article|header|footer|main|aside|div|p|span|h[1-6]|strong|em|i|b|u|s|a|br|small|code|pre|figure|figcaption|img|ul|ol|li|table|thead|tbody|tfoot|tr|td|th)$/.test(
      p.tag,
    )
  )
    throw Error("Unsupported slide element.");
  const e = document.createElement(p.tag);
  if (p.source) {
    e.dataset.kumuStart = String(p.source.range[0]);
    e.dataset.kumuLabel = p.source.id ? "#" + p.source.id : p.source.tag + " · L" + p.source.line;
  }
  for (const [key, value] of Object.entries(p.style)) {
    if (
      !/^(display|left|top|position|overflow|width|height|box-sizing|margin(-[a-z]+)?|padding(-[a-z]+)?|color|background|border(-radius|-spacing)?|font-family|font-size|font-weight|font-style|text-decoration|text-align|line-height|white-space|vertical-align|table-layout|list-style-type)$/.test(
        key,
      )
    )
      continue;
    if (!/^[a-zA-Z0-9#.,%() +_-]+$/.test(value) || /(?:url|image|var|attr|paint|element)\s*\(/i.test(value) || (key === "position" && !["relative", "absolute", "static"].includes(value))) continue;
    e.style.setProperty(key, key === "font-family" ? `"${value}"` : value);
  }
  if (p.tag === "a" && p.href && /^(#p\d+$|https?:\/\/|mailto:)/i.test(p.href)) {
    e.setAttribute("href", p.href);
    if (!p.href.startsWith("#")) {
      e.setAttribute("target", "_blank");
      e.setAttribute("rel", "noopener noreferrer");
    }
  }
  if (p.tag === "img") {
    if (p.icon && isIconifyName(p.icon.name) && /^[0-9a-f]{6}$/i.test(p.icon.color)) {
      e.setAttribute("referrerpolicy", "no-referrer");
      e.setAttribute("src", iconifySvg(p.icon.name, p.icon.color));
    } else if (p.src && /^data:image\/(png|jpeg|svg\+xml);base64,[a-z0-9+/=]+$/i.test(p.src)) {
      e.setAttribute("src", p.src);
    }
    e.style.objectFit = "contain";
    e.setAttribute("alt", p.alt ?? "");
  }
  for (const c of p.children) e.append(typeof c === "string" ? c : build(c));
  return e;
}

export function htmlSlide(page: HtmlPage) {
  const host = document.createElement("div");
  host.className = "kumu-html-page";
  Object.assign(host.style, { width: "100%", height: "100%", overflow: "hidden", contain: "strict", containerType: "inline-size" });
  const root = build(page.root);
  root.lang = page.lang;
  Object.assign(root.style, {
    transformOrigin: "0 0",
    transform: "scale(tan(atan2(100cqw, 1280px)))",
    textSpacingTrim: "space-all",
    // macOS の既定の描画では Google の画像より文字が太くなる。
    webkitFontSmoothing: "antialiased",
    direction: "ltr",
  });
  host.attachShadow({ mode: "open" }).append(root);
  return host;
}

export function HtmlSlide({ page, thumbnail }: { page: HtmlPage; thumbnail?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const child = htmlSlide(page);
    if (thumbnail) child.inert = true;
    ref.current!.replaceChildren(child);
  }, [page, thumbnail]);
  return h("div", { ref, style: { width: "100%", height: "100%" } });
}
